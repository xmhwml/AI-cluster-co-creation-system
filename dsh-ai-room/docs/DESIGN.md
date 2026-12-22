# 灵犀架构设计（当前实现，V6 / 1.2.6）

> 本文描述插件「现在是什么样」。使用说明见 [MANUAL.md](MANUAL.md)；安装见根目录 README。

## 一句话

每台电脑各有一个本地 DSH **会话**（房间工作区的主对话），插件把「房间里所有对话」的本地用户消息 / AI 回复镜像成房间消息，通过**端到端加密的 MQTT 中继**（或局域网直连）广播给其他成员；收到的消息注入各自主对话的 AI，AI 在各自电脑上、用各自账号干活。房间文件夹（共享文件夹）同时双向同步文件。

## 组成（`lib/`）

| 模块 | 职责 |
|---|---|
| `index.js` | 组装：读配置、建 hub/bridge/filesync/relay/dialer/server、注册工具与 UI 动作、定时器（配额采样、状态广播、工作区扫描、加入申请/历史重试）、一次性迁移（v3 清理实验房间、v4 强房号、孤儿工作区清理） |
| `room-core.js` | `RoomHub`（全部房间登记、每房间 `Room` 元数据/成员/待审批/已批准/历史游标）；消息唯一入口 `ingest`（去重 + seq + room-log.jsonl + transcript.md）；`roomView`（供 UI/工具） |
| `session-bridge.js` | 房间 ↔ 会话：`follow` 房间工作区每个会话 → 广播 user/assistant 消息；入站 chat → 注入主对话 `prompt`（带指纹防回环）；**防 AI 接龙**（对方 AI 输出→静默窗）；`handover`（生成/读取交接单）、`readSessionChat`（当前对话自己的记录）；**不再自动把房间历史注入新对话**；审批/踢人/历史控制消息处理（历史只同步到本地 room-log，不注入 AI） |
| `crypto.js` | 密钥派生 `deriveRoomKey(id, password)` = **scrypt(N=16384)**；`passwordStrengthError` 强密码校验；`seal`/`open` AES-256-GCM 端到端；强密码生成 |
| `util.js` | 小工具：`uid`、`strongRoomId`（10 位强房号）/`roomIdStrengthError`、`localMemberId`、`textOf`、配额错误识别等 |
| `relay.js` | 公网中继：一条 MQTT 连接、每房间订阅 `airoom/<topic>/b`（广播）与自己 `/<memberId>`（定向）；定向 `peer-req`/`peer-resp`（对等文件）；控制消息与聊天统一加密信封 |
| `mqtt.js` | 零依赖 MQTT 3.1.1（TCP）：**QoS 1** 发布（packetId、PUBACK、5 秒重传 dup、最多 3 次、断线挂起重连重发）、outbox、自动重连退避、心跳 |
| `transport-server.js` | 复用 DSH webServer：`/ai-room/*`（`auth:'anonymous'`，房间密钥校验，SSE 下行 + POST 上传 + 文件拉取 + hello）与 `/ai-room-ui/*`（`auth:'required'`，GUI 登录态；state/sessions/create/join/leave/toggle/invite/bind/new-session/set-primary/delete-session/import-session/messages/session-chat/handover/approve/reject/kick） |
| `transport-client.js` | `Dialer`：邀请串直连（SSE 订阅对端 + POST 发送），与中继互补 |
| `file-sync.js` | 房间共享文件夹 `fs.watch` 同步（防抖、分块拉取、冲突留 `.conflict-<ts>`） |
| `tools.js` | `room_manage`（create/join/invite/status/leave/toggle/bind/new_session/set_primary/approve/reject/kick/handover/read_handover）与 `room_peer_files` |
| `peer-files.js` | 对等文件读取：仅限房间共享文件夹校验、结果落 `.from/`、审计消息 |
| `client.js` | 浏览器端插件：注册 `sidebar.panellist` 图标、`main` 面板（建房/加入/房间卡片/对话管理/审批/成员/开关/复制房号密码）、`conversation.hero.frame`（房间会话的「对话」视图用原生风格聊天顶替默认消息流：只显示本对话的记录；其他视图保持原样）与 `conversation.session.header.actions`（在对话标题栏提供「生成/读取交接单」） |
| `standalone/` | 零 DSH 依赖的运行时装机：`room-runtime.mjs`（复用 room-core/relay/file-sync）、`mcp-server.mjs`（15 个 MCP 工具，让其他 AI 软件也能当组员/房主）、`cli.mjs` |

## 数据与存储

- 房间登记：`<roomsRoot>/rooms.json`（key、folder、sessionId、workspaceId、password、ownerId、approvedMembers、pending、historyBySession …）
- 本机身份：`<roomsRoot>/member.json`（持久 memberId → 重载后仍是房主）
- 房间文件夹：`<roomsRoot>/room-<房号>/`（= 会话工作目录，= 共享文件夹）：`room-log.jsonl`（完整消息）、`transcript.md`（可读记录）、AI 产出的文件、`.from/`（对等读取结果）
- DSH 侧：每房间一个 **工作区**「灵犀 <房号>」（左栏分组），可开多个对话；`room.sessionId` 是接收房间消息的主对话；`room.workspaceId` 是工作区
- 一次性迁移标记：`.v3-migration`、`.v3-final-room`、`.v4-room-id`、`.v5-clean-blank-sessions`（都在 roomsRoot 内）

## 消息流

1. **本地用户在本机房间工作区的任意对话发言** → `follow` 捕获 `user/message` → `hub.broadcast` → 加密 → 中继（QoS1）/直连 → 其他成员 `admitInbound`
2. **入站聊天**：校验发送者（房主/已批准，否则丢弃并记 pending）→ `ingest` 入日志 → `promptRoom` 注入主对话（文本带 `【房间 <id>】来自对方…`），并记录指纹防回环
3. **本机 AI 回复**（主对话或其他房间对话的 assistant 消息）→ 广播，`from.kind='ai'`
4. **对方 AI 输出** → 注入本地「仅供了解上下文」，并在该会话开 10 分钟静默窗（**本机 AI 的反应不上墙**）→ 杜绝双机 AI 无限接龙烧 token；对方用户请求 / 本机用户说话 → 恢复正常广播
5. **审批/踢人/历史**：`join-request`（申请方每 5 秒重发直到被批准）→ 房主登记 pending → 界面/工具 `approve` / `reject` / `kick` → 控制消息广播（QoS1）→ 各方更新 `approved`/`kicked`/`members`
6. **加入后的历史**：批准 → 成员发 `history-request`（最多重试 10 次）→ 房主回发最近 150 条 chat → 成员写入本地 room-log（仅作本地日志留存，**不在界面展示、不注入 AI 上下文**）
7. **文件**：`fs.watch` → 广播 file 元数据 → 对端缺/旧则拉取分块（base64，≤512KB/块）
8. **交接单**：旧对话里 `handover(generate)` → 提示当前会话 AI 把进展写成 `交接单.md`（提示带指纹不广播）；新对话里 `handover(read)` → 提示新对话 AI 读取 `交接单.md`；文件随共享文件夹同步

## 安全模型

- 房号：10 位大写字母+数字（剔除 O/0/I/1/L），约 1e15 组合；密码（可选）：≥8 位含字母+数字，拒绝常见弱口令/连续数字；密钥 = scrypt(id, password)
- 入房必须房主同意（无论有没有密码）；未批准/被踢者的消息一律丢弃
- 中继密文（AES-256-GCM）；房间密钥不进 UI/URL（邀请串含密钥，仅在直接发送时暴露）
- 对方文件读取严格限定在房间共享文件夹内（无额外白名单）；`/ai-room-ui` 仅 GUI 登录态可用；`roomView` 含明文 password 仅本机 UI/工具可见

## 计费

谁执行、谁的账号扣；不做跨账号结算。「承担对方 token」= 对方 AI 额度不足时本机代答（标注【代答】）。MCP/CLI 接入的其他 AI 由各自客户端扣费。

## 测试（`dev/`）

`bridge-multi-session-test.mjs`、`history-test.mjs`、`mcp-owner-e2e.mjs`、`mqtt-qos1-test.mjs`、`ui-routes-test.mjs`、`client-smoke-test.mjs`、`repro-apply.mjs`（插件激活桩）等；见 [dev/README.md](../dev/README.md)（如有）。
