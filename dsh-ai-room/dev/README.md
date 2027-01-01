# 开发测试脚本（dev/）

前提：Windows 词元工坊自带 Node（`ELECTRON_RUN_AS_NODE=1` 让 `词元工坊.exe` 当 node 跑），或任意 Node 18+：

```powershell
$env:ELECTRON_RUN_AS_NODE = '1'
& $env:DSH_NODE_EXECUTABLE 'D:\插件\dsh-ai-room\dev\<脚本>.mjs'
```

## 自动化测试（无需网络，全部通过）

| 脚本 | 覆盖 | 最近结果 |
|---|---|---|
| `bridge-multi-session-test.mjs` | 多对话广播 / 每个对话独立线程 / 入站消息按 threadId 注入对应对话（无线程回退主对话） / 新对话自动发现 / 对方 AI 输出暂存合并 | 12/12 |
| `history-test.mjs` | 房间历史同步不再自动注入 AI / 交接单专用动作已移除 / 当前对话记录读取（隐藏旧版历史注入、AI 思考过程单独返回）/ 房主回发历史 / 生成中实时思考（assistant-stream → readSessionLive、follow 请求 assistantStream:true） | 14/14 |
| `mcp-owner-e2e.mjs` | 两个独立 MCP 运行时经真实中继：建房→申请→审批→聊天→**纯中继分块同步大二进制文件与回传**→踢人 | 12/12 |
| `ui-routes-test.mjs` | `/ai-room-ui` 全部 GET/POST 路由（含 session-room/session-chat/thread-chat/session-live/import-session/delete-session，handover 已移除返回 404）+ 400/404；房间改名 /rename；ensure-file/room-raw 流式图片 | 36/36 |
| `client-smoke-test.mjs` | client.js Panel/RoomCard（紧凑入口点击后弹出小 dialog、昵称在房间列表上方、房间列表只显示名字、复制按钮在房间详情房号行、三个权限选择器、无「承担token」、主题 token 样式）+ 输入框权限选择器（无/各个用户可多选/全选，单人房间只有一个「当前」，可读取类型仅在允许读文件选中人后出现，紧凑样式与短标签）+ 房间会话的原生风格聊天、空状态、作者小字 + 思考过程用宿主原生 DisclosureRow（标题、折叠首行摘要、compact Markdown 正文）+ 生成中显示原生「正在分析请求 · 实时思考摘要」+ 鲸尾「深度求索中，用时 N 秒 ···」（不再显示「AI 正在回复…」）+ 宿主原生消息操作（Tooltip + useClipboardCopy 复制按钮）+ AI 消息的 Markdown 图片/文件交给宿主 MarkdownDelegateProvider（pathImages、openFile 经 dsh-resource:// 走右侧栏、fileImages 含 fileDrag/labels/resourceAddress、行内文件路径可点）（最小 React stub）；房间名/房号分开展示、创建随机房号与房间名输入、房间详情改名 | 37/37 |
| `behavior-fixes-test.mjs` | 回复不重复 / 思考过程提取（reasoning 块）与随回复广播 / 对等读取按人授权与整台电脑范围 / 额度用尽暂停注入与恢复 / 命令唤醒只看发送方 wake（接收方不再同意） / 对方 AI 输出缓存 / 旧布尔与旧单选值迁移 / 旧 bearToken 开关为无操作 / 多选各个用户与唤醒目标解析 / 导入对话 / 对话列表同步 / 不自动新建对话、聊天缓存回退 / 房间线程过滤与旧记录兼容 | 43/43 |
| `tool-scope-test.mjs` | 房间工具只挂到房间会话 Agent；普通 Agent 不接收；离开房间时移除；重复同步幂等 | 6/6 |
| `bridge-test.mjs` | 值班桥/外部 AI：命令唤醒判定（只看 wake；旧 bearToken 不再拦）、上下文提示词、外部命令 stdin/stdout、MCP sampling 自动应答、standalone AI/用户消息区分 | 18/18 |
| `mcp-sampling-e2e.mjs` | 端到端（需中继）：外部 MCP 客户端声明 sampling → 加入房间 → 被唤醒 → 自动用客户端模型回答并回房间 | 通过 |
| `cli-agent-e2e.mjs` | 端到端（需中继）：不用 MCP 的 AI 用 CLI 自助加入（`join --wait` 等房主同意）→ `send` → `wait` 收唤醒 → `messages` 读持久化记录 | 7/7 |
| `panel-test.mjs` | 端到端（需中继）：其他 AI 一侧的独立面板——启动、改名、建房、聊天（含 AI thinking 字段）、文件列表/预览/`/api/raw` 图片字节与 MIME/路径越界拒绝、页面含图片/文件渲染器与原生样式思考行、加入房主房间并双向收发、权限开关与默认值；独立面板房间名创建/改名/与房主同步；对方文件合并列表/按需拉取/下载头/加入前文件；独立面板 Markdown 渲染与增量渲染、SSE 推送、上传文件、房间列表最近消息 / 预览弹窗下载与新标签打开 / 房间对话线程标签 | 29/29 |
| `wake-default-test.mjs` | 外部 AI 侧默认权限：旧房间 wake none → all 一次性迁移；用户改回 none 后重启不被覆盖 | 3/3 |
| `standalone-auto-update-test.mjs` | 外部 AI 侧自动更新：版本检查、tgz 解包、替换安装目录、开发目录/临时目录跳过、节流、latest.json 回退市场索引、latest.json 滞后时取索引里更高版本 | 15 项 |
| `dsh-auto-update-test.mjs` | 词元工坊插件自动更新：registry→updateBundle / tarball→installBundle / link 跳过；多源取最高版本；定时器经本机匿名路由调用 pluginManager 的端到端模拟 | 12 项 |
| `room-dedupe-test.mjs` | 同一房间目录被多个本地进程（面板 + 值班桥/MCP）共用：入站消息只落盘一次；读取旧重复行按 id 折叠 | 5/5 |
| `room-name-test.mjs` | 房间名/房号：命名校验、默认名不重复、旧占位名识别、`ensureRoomNames` 迁移、`nameUpdatedAt` 持久化 | 11/11 |
| `attachments-test.mjs` | 用户通过 DSH 输入框发送的文件/图片：提取附件引用、复制进共享文件夹 `发送的文件/`、房间消息与当前对话带共享链接、同名/流式回退 | 10/10 |
| `mcp-apps-test.mjs` | MCP Apps 协议：UI 资源/工具元数据/结构化返回；对 UI 客户端只返回文字+元数据，对普通客户端嵌入旧版 MCP-UI 资源；默认权限与 toggle 返回 | 18/18 |
| `mqtt-qos1-test.mjs` | QoS1 发布 / PUBACK / 订阅回环（需公网中继可达） | 5/5 |

## 手动联调脚本

- `mock-approve-peer.mjs <房号> <密码> <memberId> [join|after-kick]` — 模拟对端：发加入申请→等房主批准→发消息→验证 AI 回复；`after-kick` 验证被踢后消息被丢弃
- `mock-relay-peer.mjs` / `mock-peer.mjs` — 早期中继/HTTP 链路模拟对端
- `repro-apply.mjs` — 插件激活桩（不依赖真实宿主）

## 备注

- 重载插件后 MQTT 订阅需要几秒才就绪；此时对端用 QoS0 发的消息可能丢失，正式通道用 QoS1 重传。
- 公网中继用 `broker.emqx.io:1883`（TCP）。
