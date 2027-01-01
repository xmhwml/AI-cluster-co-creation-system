# 灵犀（ai-room · Lingxi）

多台电脑共用一个房间：输入相同房间号，双方的 AI 在同一个房间里同步工作。每台电脑上的 AI 控制的是**它自己这台电脑**，token 也由**各自账号各自支付**。默认不会因为收到对方消息就自动唤醒本机 AI（输入框下方三个权限选择默认全为「无」；v1.10.0 起被唤醒只看发送方的「唤醒对方AI」，不再有接收方「承担token」开关）。进入房间会创建/加入一个专属**工作区**（共享文件夹），房间里可以开**多个对话**，对话记录和 AI 产出的文件自动双向同步，每台电脑上都有一份完整副本。

## 房间 = 工作区（可开多个对话）

- 每个房间在左侧对话区对应一个工作区「**灵犀 <房间号>**」（目录即房间共享文件夹）
- 你可以在该工作区里**开多个对话**（在左侧「灵犀 <房号>」工作区里新建对话即可）
- **每个对话是一条独立的房间聊天线程**（像 DSH 左侧对话列表一样）：对话里 AI 说的话、你说的话会广播到房间中**该对话自己的线程**，不会再混成一条记录；每个线程只显示/发送自己的消息
- 房间收到的对方消息按 `threadId` 注入**对应对话**（找不到时回退主对话）；独立面板**左侧对话侧栏**按对话线程切换（对话标题 +「房间」大厅）；MCP 可用 `room_chats`/`room_send` 的可选 `thread_id`
- **对话管理在左侧工作区**：新建、打开、归档/删除对话都在左侧「灵犀 <房号>」工作区完成，面板不再重复列出对话
- **不会自动新建对话**：房间刚创建/刚加入时不会自动建对话；到左侧「灵犀 <房号>」工作区里新建对话后开始即可（**不会**自动载入房间此前的记录）
- **每个对话只保留自己的记录**：新开的对话不会自动载入旧记录（也不会复制别的对话的内容）；对话区只显示当前对话自己的记录，所以每个对话都是独立可用的
- **交接单（延续进展的推荐方式）**：直接对旧对话的 AI 说「把当前进展整理成交接单文件，写入共享文件夹里的 `交接单.md`」；到新对话里让它的 AI 读取该文件后继续。也可以直接把交接单文件放进共享文件夹让新对话的 AI 读。和原生 DSH 一样由 AI 用文件工具完成，插件不再提供「生成交接单 / 读取交接单」按钮或工具

## 界面面板

左侧栏点击 **「灵犀」图标**（房门形状）打开面板（面板可上下滚动）：

- **创建房间**：显示随机生成的 **10 位强房号**（大写字母+数字，剔除 O/0/I/1/L 等易混字符，约 1 千万亿种组合；可点「换一个」重生成），密码可选（点「生成强密码」一键生成 14 位强密码）；创建后自动新建房间工作区（不自动建对话，到左侧工作区新建对话开始）
- **加入房间**：输入房间号和密码，发送加入申请，**等待房主同意**
- **左侧对话区的房间聊天**：打开房间工作区里的任意对话，原本的 DSH 对话消息流会被灵犀的房间聊天顶替（输入框照常使用），视觉沿用 DSH 原生聊天——用户消息靠右浅色气泡；AI 消息左侧原生 Markdown（无气泡）；只在自己的发言之外用成员色小圆点/作者小字区分；日期分隔、系统备注、加载更早、回到最新、正在回复都沿用原生样式；房间里有其他成员（含离线成员的历史消息）时显示作者名。单成员房间保持原生的一人一 AI 简洁样式；非房间会话和「轨迹」等其他视图完全保持原样。聊天区只加载**当前对话自己的线程**（`threadId` = 会话短 id），对方的用户消息/AI 回复也回到这条线程
- **长对话**：聊天默认载入最近 120 条，顶部可点「加载更早的消息」；消息完整显示，不再强制折叠；向上滚动离开底部时会出现原生圆形「回到最新」按钮；DSH 会在上下文吃紧时自动压缩，也可在输入框输入 `/compact` 手动压缩
- **房间列表与详情**：面板只在「我的房间」列表里显示房间名；点房间会弹出和 DSH 设置弹窗同风格的小面板，房号行放「复制房间信息 / 复制邀请串」，下面显示共享文件夹、房号+密码、成员列表（各自 AI 名称 + token 余量）、加入申请审批区、退出按钮（权限选择只在输入框下方，面板不再重复）。加入/创建/昵称同样是点击后弹小面板，不再在页面里展开。
- **额度用尽时**：本机额度用尽会自动暂停把房间消息注入 AI（不再反复弹红色额度报错），消息仍留在会话与日志里；恢复额度后在本对话发一条消息即可自动补注入
- 面板数据 5 秒自动刷新

在**房间工作区里的对话**中，也可以直接对 AI 说：「建房」「加入房间 777777 密码 xxx」「在房间 666666 开个新对话」「房间状态」「同意 xxx 加入」「把 xxx 移出房间」。普通对话默认不挂房间工具以省 token；如果希望普通对话里也能直接建房/进房，在插件配置里设 `exposeRoomToolsEverywhere: true`。

## 安全模型（V3）

- **房号强度**：新房间房号默认 10 位字母+数字混合；自定义房号必须 ≥ 8 位且含字母和数字（老的 6 位数字房号仍可加入，但不允许新建）
- **密码强度**：创建房间时设置密码必须 ≥ 8 位，且同时包含字母和数字（建议再加符号）；不接受常见弱口令/纯重复/连续数字。密码用 **scrypt 慢哈希**参与房间密钥派生（防暴力猜测）
- **房主审批（无论房间有没有密码）**：任何人加入房间都要经过**房主同意**——加入方在面板里看到「等待房主同意」，房主在房间卡片的「加入申请（待审批）」列表里点「同意」或「拒绝」
- **房主可随时移除成员**：房主在成员列表里点「移除」，被移除成员的后续消息一律被忽略，其面板显示「已被房主移出」
- **房主身份持久**：本机身份 id 持久化在 `ai-rooms/member.json`，插件重载/重启后仍是房主
- 所有控制消息（批准/拒绝/移除）都走端到端加密中继；未获批准的发送者，其任何消息（聊天/文件读取请求等）都会被丢弃

## 跨网连接（无需 Tailscale/局域网）

- **公网中继（默认）**：房号+密码加入走公共 MQTT 中继，消息经房间密钥 **AES-256-GCM 端到端加密**，中继服务器只看到密文——不同网络、不同城市都能用
- **直连（可选）**：同一局域网/Tailscale 内可用邀请串（`airoom://房号@地址|密钥`）直连，绕过中继更快
- 两条链路可同时工作，消息按 id 自动去重

## 三个权限选择（只在输入框下方；面板不再重复）

每个选择器的选项都是：**无 / 各个用户（可多选）/ 全选**（「各个用户」会列出房间里的全部其他成员，勾选谁就对谁生效，可多选）。

| 选择器 | 作用 |
|---|---|
| **唤醒对方AI** | 发送我的消息时叫醒哪些对方 AI。选中谁，谁那边的 AI 就会处理并回答（由被叫醒方承担 token）；选「无」只同步显示、不叫醒。默认「无」。唤醒是**消息级命令**，不是自动回复 |
| **允许读文件** | 允许哪些对方 AI 读取本机文件。默认「无」 |
| **可读取类型** | 在「允许读文件」选中至少一个用户后才出现；对方读取文件的范围：**共享工作区**（仅房间共享文件夹，默认）/ **整台电脑**（本机全部文件） |

输入框下方的芯片使用短标签（唤醒AI / 读文件 / 读取范围）并缩小了尺寸，给发送键留出位置；点开弹窗的标题仍是完整名称（唤醒对方AI / 允许读文件 / 可读取类型）。

v1.10.0 起不再有接收方「承担token」开关：发送方「唤醒对方AI」选中谁，谁的 AI 就会自动处理；被叫醒后执行的 token 由被叫醒方承担（谁执行谁扣费）。

读取结果落到本机房间文件夹 `.from/对方名/` 下，每次请求/拒绝都会在房间里留系统消息审计。

## 共享文件夹

- 默认 `C:\Users\<你>\ai-rooms\room-<房间号>\`（配置 `roomsRoot` 可改）
- 房间会话的工作目录就是它：AI 在房间会话里产出的文件直接同步给所有人
- `transcript.md`：可读对话记录；`room-log.jsonl`：完整消息日志
- 冲突保护：同时改一个文件时后到覆盖先到，被覆盖方留 `.conflict-<时间戳>` 副本
- **跨网中继也能同步文件（v1.11.1 起）**：没有直连地址、只连公网中继时，接收方会向文件发布者分块拉取（`room-file` 拉取请求，每块 96KB，单文件上限沿用 `maxFileMB`）；独立面板一侧此前只收到文件公告不拉取内容的问题已修复。面板聊天里点开本机还没有的图片/文件时，会按需向对方拉取后再显示（`GET /api/raw?roomId=&path=`），不会一次性把整个共享文件夹拉过来。

## 聊天里的图片和文件（v1.11.1 起）

- 词元工坊的房间聊天使用 DSH 原生 Markdown：AI 回复里的 `![说明](<路径>)` 直接显示图片（经 DSH 认证文件路由 `/api/file?path=` 读取，和原生聊天一致）；`[文件](<路径>)` 以及行内的本地文件路径会变成可点击的链接/文件按钮，点击在新标签页打开或下载（图片、文本、PDF 可直接查看）。
- 独立/内嵌面板（`ui-app.html`）的 AI 消息会把 Markdown 图片显示为内嵌图片，文件链接和行内路径通过 `GET /api/raw?roomId=...&path=...` 打开/下载；`/api/raw` 只允许读取该房间共享文件夹内的文件，拒绝 `../` 越界路径。HTML 文件按纯文本返回，避免在面板源里执行脚本。
- 面板的普通文本仍然按纯文本显示，不引入完整 Markdown 渲染器；用户消息不会被当作 Markdown 解析。
- **v1.11.5 修复**：原生 `MarkdownText` 的 `MarkdownDelegateProvider.openFile` 实际按 `openFile(path, options)` 传入**字符串路径**；房间聊天代理之前按 `{path}` 对象读取，导致点击文件链接无反应（图片不受影响）。现在同时兼容字符串和对象，文件/文件按钮/行内路径点击都能在原生右侧栏打开。
- **v1.11.3 起与词元工坊原生交互对齐**：RoomFrame 注入宿主的 `sidebarRight` 与 `fileDrag` 服务——文件/文件按钮/行内路径点击后调用 `sidebarRight.openResource(dsh-resource://file/session/<sessionId>/<path>)`，在 DSH 原生右侧栏打开（和服务不可用时退回 `/api/file` 新标签页）；图片通过完整 `fileImages`（`fileDrag` + `labels` + `resourceAddress`）获得原生灯箱预览、拖拽和失败提示；消息底部用原生 `Tooltip` + 复制图标 + `useClipboardCopy` 提供悬停复制的操作行（AI 与用户消息都有）。独立面板的聊天文件链接在页内弹窗预览图片（大图）和文本，其他文件新标签打开/下载。

## token 余量

成员列表显示各机余量：本机登录 DeepSeek 账号时显示**钱包余额**（如 `¥12.34 CNY`），未登录显示「未知」。每小时自动刷新。MCP/CLI 接入的其他 AI 显示「自有账号」。

## token 计费与代付（谁扣谁的）

**总原则：谁执行、谁的账号扣。灵犀不在不同账号之间做任何结算/抵扣/转账**（不同厂商也没有互转接口）。

- **面板/聊天刷新不花 token**：`/ai-room-ui/state`、房间聊天记录、SSE 广播、每 5 秒同步工作区都是本机插件内部 HTTP/文件操作，不调用模型。
- **固定开销已处理**：`room_manage` / `room_peer_files` 只在房间工作区里的会话才挂给该 AI（普通对话不发送这两份 schema）；房间系统提示已精简。插件配置 `exposeRoomToolsEverywhere: true` 可恢复“普通对话也能用房间工具”，但会重新增加每轮固定开销。
- **可变开销**：本机权限默认「无」，所以对方消息只会同步显示，不会自动触发本机 AI。只有发送方在他的「唤醒对方AI」里选中你时，消息才会注入并唤醒本机 AI，可能多花本机 token；对方 AI 输出最多缓存 6 条 × 400 字符，随下一条被唤醒的对方用户消息带入。
- 消息流到哪台电脑，就由那台电脑的 AI 执行、扣那台电脑的账号：对方用户在房间里请你帮忙 → 请求注入你这边的会话 → 你的 AI 在你的电脑上干活 → 扣**你的**额度；反之你请对方帮忙 → 扣对方的
- 各类 AI 的扣费来源：**词元工坊 AI** 扣本机登录的 DeepSeek 钱包；**MCP/CLI 接入的其他 AI**（Claude Desktop、Cursor、Cherry Studio…）用它们各自的订阅/API Key 在自己的客户端里扣费，灵犀只传消息、不碰它们的计费
- **v1.10.0 起没有接收方同意开关**：旧版「承担token」已移除，被对方「唤醒对方AI」选中就会触发你的 AI、由你承担这次调用的 token；要避免被某人叫醒，让对方把「唤醒对方AI」改成「无」或把对方移出房间
- **防接龙保护**：对方 AI 的输出只缓存为上下文（最多 6 条 × 400 字符），不单独唤醒本机 AI；即使被注入会话，你的 AI 对它的反应**只在本地、不向房间广播**（10 分钟静默窗，期间任何一方用户说话立即恢复）——两台真机器的 AI 不会互相接龙烧 token

## 在任意 AI 中使用（MCP / CLI）

不装词元工坊也能加入房间：插件自带零依赖 **MCP 服务器**，任何支持 MCP 的 AI 客户端（Claude Desktop、Cursor、Cline、Cherry Studio 等）都可以像词元工坊一样进房协作。

### MCP 配置

把下面这段加进你客户端的 MCP 配置（如 Claude Desktop 的 `claude_desktop_config.json`）：

```json
{
  "mcpServers": {
    "ai-room": {
      "command": "node",
      "args": ["D:\\插件\\dsh-ai-room\\standalone\\mcp-server.mjs"]
    }
  }
}
```

可选环境变量：`AI_ROOM_ROOT`（房间文件夹存放位置，默认 `~/ai-rooms-mcp`）、`AI_ROOM_NAME`（本端显示名，默认机器名）、`AI_ROOM_RELAY_HOST` / `AI_ROOM_RELAY_PORT`（中继服务器，默认 `broker.emqx.io:1883`）。

**一句话安装（Windows）**：在 PowerShell 里运行

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -Command "irm https://cdn.jsdelivr.net/gh/xmhwml/AI-cluster-co-creation-system@main/install-lingxi-mcp.ps1 | iex"
```

（或双击仓库根 `install-lingxi-mcp.cmd`。）脚本把 standalone 下载到 `%USERPROFILE%\.lingxi`，自动识别 Claude Desktop / Cursor / Cline 并写入 MCP 配置，没识别到就打印配置片段并保存到 `%USERPROFILE%\.lingxi\mcp-config.json`。运行环境优先用系统的 Node 18+；没装 Node 时会自动用词元工坊自带的运行环境（Electron 以 Node 模式运行）。

**让对方的 AI 自己装（一句话）**：把下面这句发给对方（填好房号/密码），能执行命令的 AI 会自己下载、配置并加入：

```text
请照这个说明自己安装「灵犀（Lingxi）」并加入房间：
https://cdn.jsdelivr.net/gh/xmhwml/AI-cluster-co-creation-system@main/install-lingxi-ai.md
房号：<房号>　密码：<密码，没有就写"无">　昵称：<你的昵称，可不填>
安装、加入都自己完成，遇到问题再问我。
```

（说明文件也随安装包分发：`install-lingxi-ai.md`。纯聊天网页 AI 不能自己执行安装。）

配置好后，AI 会获得 19 个工具——**组员与房主能力齐全**（其他 AI 软件也能建房、审批、踢人）：

| 工具 | 作用 |
|---|---|
| `room_create` | 创建房间（可设密码），返回房号与共享文件夹 |
| `room_join` | 用「房号 + 密码」申请加入房间（跨网经加密中继，需房主同意） |
| `room_status` | 查看房间、成员与开关状态 |
| `room_send` | 向房间发消息（词元工坊一侧的 AI 会像收到普通请求一样处理并回复） |
| `room_messages` | 拉取新消息（按 `since_seq` 增量，轮询间隔建议 5–15 秒） |
| `room_files_list` / `room_files_read` | 读房间共享文件夹（本机副本） |
| `room_peer_list` / `room_peer_read` | 读对方电脑允许范围内的文件（对方须在「允许读文件」里选中你；范围由「可读取类型」决定） |
| `room_toggle` | 设置本机权限选择（`wake` / `allowPeerRead` / `readScope`；值为 `none` / `all` / `members:<成员id,成员id>`，`readScope` 为 `workspace` / `computer`；旧 `bearToken` 兼容但不再生效） |
| `room_approve` / `room_reject` / `room_kick` | （房主）同意 / 拒绝加入申请 / 移除成员 |
| `room_invite` / `room_leave` | 生成直连邀请串 / 退出房间 |
| `room_chats` | 读房间聊天记录（持久化，最多 200 条） |
| `room_open_folder` | 在本机文件管理器打开房间共享文件夹 |
| `room_panel` | 打开可视化面板；支持 MCP Apps 的客户端会把面板直接内嵌在对话里 |

**内嵌到其他 AI 界面**：调用 `room_panel`。客户端声明支持 MCP Apps（`capabilities.extensions["io.modelcontextprotocol/ui"]`）时，宿主通过 `resources/read` 读取 `ui://lingxi/room-panel.html` 并在对话里渲染（加入/创建房间、聊天、成员、共享文件夹、审批）；旧版 MCP-UI 宿主在工具结果里拿到内嵌资源按兼容模式渲染；不支持的客户端仍用独立面板。已知 MCP Apps 宿主包括 Claude、VS Code、Goose、Postman、MCPJam、LibreChat、Smithery 等（版本支持各异）。

**外部 AI 被「唤醒对方AI」叫醒**：外部 AI 用 `room_join` 加入后默认「唤醒AI=全选」。房主在消息里把「唤醒对方AI」选中它时，它就会自动回答：
- 客户端支持 **MCP sampling**：MCP 服务器自动向客户端请求生成回答并发回房间（`AI_ROOM_SAMPLING=0` 可关闭）；
- 任何命令行 AI：用**值班桥** `standalone/bridge.mjs` 常驻值班，被唤醒时把请求从 stdin 交给外部命令、把输出发回房间（AI 身份），工作目录是共享文件夹：

```bash
node "D:\插件\dsh-ai-room\standalone\bridge.mjs" --room <房号> --password <密码> --name "Claude" --cmd "claude -p"
```

常用参数：`--cmd`（外部 AI 命令，prompt 走 stdin）、`--allow-read`（允许读文件，默认 none）、`--read-scope workspace|computer`、`--timeout`（秒，默认 180）、`--poll`（毫秒）。示例命令：`claude -p`、`codex exec -`、`ollama run llama3`。运行后在词元工坊灵犀面板同意它加入即可。

**其他 AI 一侧的可视化面板**：`standalone/panel.mjs` 是零依赖本地网页（仅 127.0.0.1），与 MCP/CLI 共用房间数据，可看房间聊天、成员、共享文件夹（可一键用系统文件管理器打开）、加入/创建房间、审批加入申请。运行 `node ".../standalone/panel.mjs" --open`，浏览器打开 `http://127.0.0.1:47820/`；Windows 安装脚本会生成 `%USERPROFILE%\.lingxi\打开灵犀面板.cmd`。共享文件夹默认在 `~/ai-rooms-mcp/room-<房号>`；若 MCP/CLI 设过 `AI_ROOM_ROOT`，面板启动时也要传同样的 `--root` 或环境变量。

**面板里的本机权限**：独立/内嵌面板的房间详情（聊天输入框上方）有三个选择器「唤醒AI / 读文件 / 读取范围」，选项 无 / 各个用户（可多选）/ 全选（范围：共享工作区/整台电脑），与词元工坊输入框下方一致。外部 AI 首次加入默认 唤醒AI=全选；旧外部房间在升级后首次启动时一次性把唤醒AI 迁移为全选（写 `.wake-all-v180` 标记，之后用户改回「无」不会被覆盖）。谁会被叫醒只看发送方：发送方「唤醒AI」选中接收方即可；接收方不再需要设置同意开关（v1.10.0 移除「承担token」）。

**自动更新（v1.9.0 起）**：词元工坊插件在加载后约 15 秒、之后每 6 小时检查一次 `releases/latest.json`；有新版时通过 DSH 的 `pluginManager` 更新（`update == 'registry'` 用 `updateBundle`，tarball URL 安装用 `installBundle` 安装版本化 tgz）。`link:` 开发安装自动跳过。因为插件 `apply()` 运行在 HMR 事务上下文里，更新操作放在一个带随机密钥的匿名本机路由 `/ai-room-auto-update` 里执行（由 webServer 根上下文调用 pluginManager），定时器只做检查并自请求该路由。配置 `autoUpdate: false` 可关闭，`autoUpdateIntervalHours` 调整间隔，状态写 `~/ai-rooms/.auto-update.json`。外部 AI 侧（panel / MCP / bridge）在 `standalone/auto-update.mjs` 里实现：启动检查、下载版本化 tgz、校验解包、替换安装目录（含 `.git` 的开发目录与 `lingxi-dist` 跳过），节流 6 小时并写 `~/.lingxi/.auto-update.json`；`LINGXI_AUTO_UPDATE=0` 关闭；当前进程仍运行旧代码，下次启动生效。

**AI 思考行（v1.11.0 起；v1.11.2 起与词元工坊原生样式一致；v1.11.18 起标题与原生一致为「思考」）**：房间聊天的 AI 回复会从 DSH 会话事件的 `reasoning` 内容块里提取思考文本，单独放在消息的 `thinking` 字段（不混进正文）。词元工坊的 RoomFrame 用 DSH 原生组件 `DisclosureRow` + `IconThinkOutlineRegular` + `TextShimmer` 渲染：折叠时是一行过程行（think-outline 图标 +「思考」+ 分隔点 + 首行摘要，悬停出箭头），展开后用原生 compact Markdown 缩进显示完整思考；独立/内嵌面板用同样的 think-outline 图标、过程行布局与首行摘要（24px 行高、展开正文缩进 22px），展开正文缩进、无卡片底色。本地 AI 回复随房间广播同步 `thinking`，其他成员的面板聊天也能展开查看；`room-log.jsonl` 会保存该字段，`transcript.md` 不写思考。思考只用于显示与同步，不会注入对方 AI 的提示词，不额外消耗 token；升级前的旧消息没有该字段。

**生成中的原生「深度思考」状态（v1.11.4 起）**：`SessionBridge.followStream` 跟随会话时请求 `assistantStream: true`，把 DSH 的实时 `assistant-stream` 帧（`reasoning-delta` / `text-delta`）折进内存 live 状态（不落盘、不广播），并通过 `GET /ai-room-ui/session-live?roomId=&sessionId=` 给 RoomFrame 每 500ms 轮询。生成中显示和原生一样的：
- 上行过程行「正在分析请求」+ 分隔点 + 实时思考摘要（取最近完成段落的首行，边生成边更新，点开可看当前完整思考，compact Markdown）；
- 下行鲸尾图标 +「深度求索中，用时 N 秒 ···」（和原生 `RunningStatus` 布局/字号/蓝色 shimmer 一致，时间从 `turn/start` 起算）。
AI 回复完成（`assistant/message`）后实时思考清空，回到可展开的最终「思考」行；`turn/end` 后隐藏运行状态。如果只靠会话运行状态（实时帧还未到）也能显示「深度求索中」，并在 live 状态从运行变为停止时立即刷新一次会话消息，避免等待下一次 2.5s 轮询。

### 命令行 CLI（可选）

```bash
node "D:\插件\dsh-ai-room\standalone\cli.mjs" create [密码]
node "D:\插件\dsh-ai-room\standalone\cli.mjs" join <房号> [密码] [显示名]
node "D:\插件\dsh-ai-room\standalone\cli.mjs" send <房号> "你好，帮我看看共享文件夹里的文件"
node "D:\插件\dsh-ai-room\standalone\cli.mjs" messages <房号> [sinceSeq]
node "D:\插件\dsh-ai-room\standalone\cli.mjs" wait <房号> [--since N] [--timeout 60] [--all]
node "D:\插件\dsh-ai-room\standalone\cli.mjs" approve|reject|kick <房号> <成员id>
node "D:\插件\dsh-ai-room\standalone\cli.mjs" invite|leave <房号>
```

CLI 每次都新建一条连接发完即退（适合脚本化/快速测试）。给 AI 用：`join ... --wait` 会等到房主同意；`wait ...` 保持在线等新消息（默认只输出命令唤醒本机的消息，`--all` 输出所有聊天）；需要持续在线/自动唤醒请用 MCP 服务器、值班桥或词元工坊插件。

## 配置（cordis.patch.yml 的 ai-room 行）

| 字段 | 默认 | 说明 |
|---|---|---|
| `roomsRoot` | `~/ai-rooms` | 共享文件夹根目录 |
| `wakeForPeer` | `none` | 新房间的「唤醒对方AI」默认值（`none` / `all` / `members:<成员id,成员id>`） |
| `allowPeerReadForPeer` | `none` | 新房间的「允许读文件」默认值 |
| `peerReadScope` | `workspace` | 新房间的「可读取类型」默认值（`workspace` / `computer`） |
| `maxFileMB` | `64` | 房间文件夹同步的单文件上限 |
| `chunkKB` | `512` | 同步分块大小 |
| `relayHost` / `relayPort` | `broker.emqx.io` / `1883` | 公网中继服务器（TCP MQTT） |
| `relayDisabled` | `false` | 设为 true 关闭中继（纯直连模式） |

## 已知限制

- 公网中继用的是 EMQX 公共 broker（免费无 SLA），断线自动重连；要求更高可靠性可自建 MQTT 并配置 `relayHost/relayPort`
- 对等读取单文件上限 8MB；更大文件请放进共享文件夹
- 房间端点挂在本机词元工坊 GUI 端口（免登录但需房间密钥）；请只把房号/密码发给信任的人
- 未验证 >64MB 文件、>500 个文件的目录同步（不参与同步）
- token 余量需要 DeepSeek 账号登录（词元工坊 设置 → 账号）

## 房间名与房号（v1.11.6 起）

- **房号（`roomId`）**：系统随机生成的 10 位大写字母+数字，是加入/邀请/审批/退出的唯一凭证；与展示名无关，创建后不变。
- **房间名（`name`）**：可读名称，最多 60 个字符；创建时可填，留空自动命名「灵犀房间」「灵犀房间 2」…；之后可在房间详情里改名。旧版本留下的「灵犀 <房号>」「房间 <房号>」「room-<房号>」占位名会自动迁移成可读名。
- **与工作区同步**：DSH 侧的房间名和房间专属工作区标题双向同步：面板里改房间名 → `workspace.setTitle()` 立即改工作区；用户在 DSH 左侧直接改工作区标题 → 1.5 秒轮询把新标题回写成房间名，并跟随改名默认对话标题（「<房间名> · 对话N」格式才改，用户自定义会话标题不动）。`renameRoom` 写工作区失败时保留上次标题记录，轮询会重试，不用旧标题覆盖房间名。
- **跨端同步**：状态消息携带 `roomName` + `roomNameTs`（最近改名时间）；只接受比本机更新的改名，所以任一端的改名都会同步到其他成员端，周期状态不会互相覆盖。加入时若未填本机房间名，时间戳为 0，等房主状态广播后自动采用房主的房间名。
- **独立面板**：房间列表主标题显示房间名、下方显示「房号 …」；创建时可填房间名（房号仍随机生成）；详情页「改名」调用 `POST /api/rename`；`POST /api/create` 接受 `name`，`POST /api/join` 不再把成员昵称误当房间名。
- **AI / MCP / 工具**：DSH 的 `room_manage` 新增 `action: "rename"`（`name` 必填）；独立 MCP 新增 `room_rename` 工具，`room_create`/`room_join` 支持 `name` 房间名；加入用的仍是 `room_id` 房号。

## 对方查看/下载共享文件与用户发送的附件（v1.11.7 起）

- **远程文件列表**：新增对等请求 `kind: 'room-files'`（`answerRoomFilesRequest` / `listRoomFiles`），返回房间共享文件夹的完整文件清单（路径、大小、mtime，跳过 `room-log.jsonl`、`transcript.md`、`.from/`，最多 1000 个）。只对已批准成员开放（沿用现有中继鉴权）。独立面板 `GET /api/files` 会合并「本机已有 + 对方清单」（目录优先，对方独有项带 `remote: true`）；MCP `room_files_list`、CLI `files` 同样合并。
- **按需拉取/下载**：面板 `GET /api/raw?...&download=1` 增加 `Content-Disposition: attachment`；`/api/raw` 和 `/api/read` 在本机没有文件时调用 `pullFile` 经中继向房主/成员分块拉取；DSH 侧新增 `GET /ai-room-ui/ensure-file?roomId=&path=`，RoomFrame 点击文件链接前先确保本地有文件（含加入前/对方生成的文件），再用原生右侧栏打开；MCP `room_files_read` / CLI `read` 走 `readFileWithRemote`。远程清单缓存 2.5 秒、失败后 12 秒内不重复等待超时。
- **加入前已有文件**：不再依赖文件变更公告；新成员打开面板文件列表或调用 MCP/CLI 列表即可看到房主共享文件夹里的旧文件并下载，无需房主重新发送。
- **用户发送的附件**：`followStream` 用 `attachmentsOf()` 从 DSH `user/message` 的 `file`/`image` 内容块提取附件引用；`saveUserAttachments` 通过宿主 `attachments` 服务（`fileHostPath` / `readFileStream` / `readImage`）复制到 `<共享文件夹>/发送的文件/<文件名>`（同名不同内容自动带附件 id 短哈希），并追加 `[文件名](<相对路径>)` 或 `![图片](<相对路径>)` 到房间消息文本；`readSessionChat` 读取本地对话时也补上同样链接。用户发的文件因此进入共享文件夹、随文件同步广播，对方可在聊天里点开/显示图片，也能在文件列表下载。
- **限制**：单文件下载受 `maxFileMB`（默认 64MB）限制；远程列表最多 1000 个文件；附件复制失败只记日志，不阻塞房间消息与 AI 回复。

## 独立面板原生化与流畅度（v1.11.8 起）

- **Markdown 原生渲染**：独立面板新增轻量无依赖 Markdown 渲染器（`mdBlocks` / `mdInline` / `mdCodeInline`）：标题、粗体/斜体/删除线、有序/无序列表、表格、引用、分隔线、围栏代码块（带「复制」按钮）、行内代码、图片、Markdown 链接和裸 Windows 本地路径；所有文本先转义，XSS 安全。AI 消息无气泡无边框、用户消息靠右气泡、系统备注居中、日期分隔、悬停复制按钮；`thinkHtml` 思考过程仍为原生 ReasoningRow 风格。
- **增量渲染**：`renderChats` 用消息 key/长度/时间/thinking 签名判断；历史未变不重绘、只追加新消息（保留滚动、已展开 `<details>`、图片不重载）；切换房间或历史变更才整体重绘。`renderRooms` / `renderDetailMeta` / `renderFiles` 也用签名跳过无变化重绘。加载/请求用递增 token 防旧响应覆盖新房间；首次进入房间显示「加载中…」占位。
- **轮询**：独立面板聊天 1.2 秒增量轮询、文件 3.5 秒、状态 3 秒；`remoteFiles` 成功缓存 9 秒、失败 12 秒内退避并复用旧列表；减少远程文件列表等待。
- **DSH 房间对话**：`fetchChat` 对消息做轻量签名，内容未变不 setState；轮询 1.5 秒；`loadState` 对 room 做 JSON 比较只在变化时更新。
- **DSH 图片按需拉取**：新增 `GET /ai-room-ui/room-raw?roomId=&path=`（走 `ensureRoomFile` 先按需拉取，再以正确 MIME 流式返回）；RoomFrame 的 Markdown 图片/灯箱预览改用它，因此对方发来/加入前的图片也能显示。

## 面板细节（v1.11.9 起）

- **回到最新**：独立面板聊天区新增 `#jumpLatest` 悬浮按钮「↓ 新消息」；当用户向上滚动离开底部且已有消息时显示，点击滚到底部（立即），滚回底部自动隐藏。`renderChats` 在每次增量渲染后调用 `updateJumpBtn`。
- **日期分隔**：`chatDayLabel` 与 DSH 原生一致：今天/昨天/×月×日（跨年带年份）。
- **Markdown 增强**：`- [x]` / `- [ ]` 任务列表渲染为禁用的复选框；裸 `https?://` 链接自动变成新窗口链接；`[label](url "title")` 解析时剥离 title；任务项 CSS 去掉列表圆点。
- **文件元数据**：`runtime.listFiles` 返回每项 `size`/`mtimeMs`（目录排前、按中文名排序），`listFilesWithRemote` 合并时保留本地 size/mtime，远程独有文件带 `size`/`mtimeMs`/`remote:true`；面板列表显示大小（`fmtFileSize`），悬停 title 显示本机/对方与修改时间；`.files` 最大高度 130px → 180px。

## 实时推送（v1.11.10 起）

- **运行时通知**：`createRuntime` 新增 `subscribe(fn)`（返回取消订阅函数）。本地发送消息、收到远端消息（含 state/control/文件广播）、创建/加入/改名/退出、同意/拒绝/踢人、改权限、本地昵称、文件广播、拉取文件、远端文件拉取完成都会调用 `notifyChange(roomId, kind)`（`room` 或 `files`）。
- **SSE 接口**：独立面板新增 `GET /api/events?roomId=`（`text/event-stream`，20 秒心跳、`retry: 2000`）：订阅 `runtime.subscribe`，过滤当前房间后推送 `event: room` / `event: files`；`res.on('close')` 清理订阅与心跳。
- **前端**：独立面板（仅 `mode === 'rest'`）进入房间时 `new EventSource('/api/events?roomId=...')`，收到 `room` 立即 `loadChats()` + `refreshState()`，收到 `files` 立即 `loadFiles(filesPath)`；增量渲染保证不闪烁。SSE 连接期间聊天每 1.2 秒轮询停用、文件每 8 秒兜底；`onerror` 后自动回退到 1.2 秒/3.5 秒轮询；不支持的浏览器或 MCP Apps 内嵌模式继续纯轮询。
- **测试**：`panel-test` 新增 SSE 用例（发送消息后 3 秒内收到 `event: room`），27/27。

## 独立面板发送文件（v1.11.11 起）

- **UI**：文件卡片标题栏新增 `#sendFileBtn`「发送文件」（默认 hidden，仅 `mode === 'rest'` 时显示）和隐藏的 `<input type="file" multiple id="fileInput">`；点按钮 → `pick-file` → 触发文件选择；`change` 后 `uploadPanelFiles(list)` 逐个 `fetch('/api/upload?roomId=&path=&name=', {method:'POST', body:file})`，完成后 `loadFiles` 刷新并 toast 结果；MCP Apps 内嵌模式不显示该按钮。
- **服务端**：`panel.mjs` 新增 `readRawBody(req, limit)` 与 `POST /api/upload`（`Content-Type: application/octet-stream`；文件名 `nodePath.basename` 处理；路径交由 runtime 校验）；`room-runtime.mjs` 新增 `writeRoomFile(roomId, rel, data)`：校验房间、被移出/未批准、路径越界、`config.maxFileMB` 上限，`mkdirSync` 后写入，并 `notifyChange(room, 'files')`；后续由 FileSync 监听变化并广播给其他端。
- **测试**：`panel-test` 新增上传用例（子目录 + 中文文件名 + 内容回读），28/28；`ui-routes-test` 新增 `GET /ai-room-ui/room-raw` 流式图片用例，33/33。

## 房间列表最近消息（v1.11.12 起）

- `runtime.status()` 的每个房间新增 `lastMessage: { text, ts, from: { id, name, kind } }`，通过 `hub.readChats(room, 1, 0)`（带 mtime/size 缓存，重启后也能从 room-log.jsonl 读出）取最近一条聊天；无消息为 `null`。
- 独立面板 `renderRooms` 用 `.room-last` 渲染「姓名：内容…」+ `fmtRoomWhen`（今天 HH:mm / 昨天 / ×月×日），最长 72 字单行省略；房间按 `lastMessage.ts` 倒序、无消息时房主优先；签名比较包含 lastMessage，预览变化才更新卡片。
- CSS 新增 `.room-main { flex:1; min-width:0 }`、`.room-last*`；解决长路径/长预览把右侧箭头挤出去的问题。
- 测试：`panel-test` 新增 lastMessage 断言，29/29。

## 全局 SSE 与未读提示（v1.11.13 起）

- 独立面板 `openEvents()` 改为**全局单条** `new EventSource('/api/events')`（boot 末尾启动一次；不再在 `openRoom`/`closeDetail` 重连）；`room` 事件按 `info.roomId` 分派：当前房间才 `markRoomSeen` + `loadChats`，其他房间只 `refreshState` 更新首页卡片；`files` 事件只刷新当前房间文件。
- 未读：`localStorage['lx-room-seen-v1']` 保存每个房间的已读时间；`roomUnread(r)` 比较 `lastMessage.ts`；首次无记录时把已有历史初始化为已读（不凭空出现未读点），进入房间即 `markRoomSeen`，离开时再标记一次；首页 `.room-card.unread` 显示 `.unread-dot` 并加粗预览。
- 首页现在也能通过 SSE 即时更新最近消息/未读点；房间内 SSE 轮询兜底策略不变。
- 测试：`panel-test` 页面字符串断言新增全局 SSE + unread-dot（29/29 总数不变）。

## DSH 房间对话实时推送（v1.11.14 起）

- **SessionBridge**：构造函数新增 `changeListeners`；`subscribeChanges(fn)` 返回取消订阅函数；`notifySessionChange(room, sessionId, kind='chat')` 通知 `{ roomId, sessionId, kind }`。`followStream` 只在 `user/message`、`assistant/message` 时通知（v1.11.15 起；turn/tool/系统事件不触发，避免工具调用期间触发大量 `/session-chat` 请求），`assistant-stream` 帧不触发（实时思考仍由 500ms `session-live` 轮询展示）。
- **RouteServer**：`GET /ai-room-ui/events?roomId=&sessionId=`（`text/event-stream`、`retry: 1500`、20 秒心跳），通过 `this.bridge.subscribeChanges` 按 roomId/sessionId 过滤推送 `event: chat`；`res.on('close')` 清理心跳与订阅。
- **RoomFrame**：新增 `useEffect` 建立 `EventSource('/ai-room-ui/events?...')`，收到 `chat` 就 `setChatTick` 触发一次 `session-chat`；组件卸载/切换会话关闭连接；SSE 不支持时保持原 1.5 秒轮询。
- **测试**：`ui-routes-test` 新增 SSE 过滤/退订用例，34/34；其余测试全过。

## 共享文件列表过滤内部文件（v1.11.16 起）

- `runtime.listFiles` 与对等文件同步的 `isSkippedRel` 规则对齐：不列出 `.from` 暂存目录、根目录 `room-log.jsonl` 与 `transcript.md`（目录项也会过滤 `.from`），对方清单本来也跳过它们，现在两端看到的一致；直接从 `/api/read`、`/api/raw` 或聊天记录仍可拿到内容。
- `panel-test` 文件列表断言增加「不含 room-log.jsonl/transcript.md」（29/29 总数不变）。

## DSH 状态变化实时推送（v1.11.17 起）

- `SessionBridge.sendState(room)` 在发送对端状态后调用 `notifySessionChange(room, '', 'state')`。
- `/ai-room-ui/events` 按 `info.kind` 推 `event: state`（其余仍 `event: chat`）；`sessionId` 过滤对 state 放行（`info.sessionId` 为空），roomId 过滤保留。
- `RoomFrame` 新增 `stateTick` state（追加在 `chatTick` 之后，不改已有 hooks 位置）；SSE `state` 事件 `setStateTick`；`loadState` effect 依赖 `[sessionId, stateTick]`，立即重拉 `/state`；`setRoom` 对 JSON 比较不变则跳过渲染。状态轮询 3 秒仍作兜底。
- 测试：`ui-routes-test` SSE 用例同时断言 `event: chat` 与 `event: state`（34/34）。

## 思考行标题与原生 DSH 对齐（v1.11.18 起）

- DSH 原生 `ReasoningRow` 标题来自 locale `message.think` =「思考」，图标是 primitives 的 `think-outline`（14px）；此前灵犀房间聊天和独立面板写成了「思考过程」。
- 现已统一：`client.js` 的 `ThinkingBlock`（`DisclosureRow` title 与 fallback summary）改为「思考」；独立面板 `thinkHtml` 标题改为「思考」，行高 24px、标题行高 24px、展开正文缩进 22px（与 DSH `DisclosureRow` 节奏一致），think-outline 图标、分隔点、首行摘要保持不变。
- 生成中的「正在分析请求」保持原生 `message.stepProcess.thinking` 文案；`client-smoke-test` 断言更新为 `title === '思考'`（37/37）。

## 面板对话列表移到左侧（v1.11.22 起）

- 独立面板房间页由「聊天 + 右侧文件/成员」两栏改为 **左侧对话侧栏（208px）/ 中间聊天 / 右侧文件成员（296px）** 三栏；`#roomGrid` 三列，`#threadSidebar` 粘性定位，`#threadTabs` 从聊天卡片顶部移到侧栏里，顶部标签栏删除。
- 侧栏顶部是文件夹图标 + 房间名（`#threadWorkspaceName`），下面每条线程是一行 DSH 原生风格对话项：气泡图标 + 标题（超长省略）+ 最近时间（`fmtRoomWhen(t.lastTs || t.updatedAt)`）、选中行高亮；`#chatThreadTitle` 显示当前对话标题；窄屏（≤1120px/≤820px）自动收窄/折叠为单栏；没有多线程的旧房间隐藏侧栏并回两栏布局（`.room-grid.no-threads`）。
- `panel-test` 页面断言加入 `id="threadSidebar"` / `class="thread-workspace"`（29/29）。

## 房间对话线程：每个对话一条独立房间聊天（v1.11.21 起）

- **线程 id = 会话短 id**（`session-972f91db-...` → `972f91`，即消息里的 `from.conv`）；每条聊天消息新增 `threadId`（+ `threadTitle`），DSH 对话广播用户/AI 消息时写入自己的线程 id。没有线程/`general` 的消息进「房间」大厅；旧消息按 `from.conv` 归类。
- **`room.threads` 线程表**：`syncRoomThreads(room)` 用 `sessionController.list()` 的会话标题建立/更新线程（`{id,title,ownerId,ownerName,updatedAt,sessionId}`），保存到 `rooms.json`；标题变化时 `broadcastThreads` 广播，`sendState` 也带 `threads`。`RoomHub.mergeThreads` 合并本地/远端/状态里的线程；`RoomHub.ingest` 处理 `kind:'threads'` 与 `state.threads`。
- **`RoomHub.readChats(room, max, before, threadId, includeGeneral)`**：按线程过滤；`threadId:'general'` 只读无线程消息；主对话线程额外包含旧版本无线程的面板消息（`includeGeneral=true`）以保留历史。返回消息带 `threadId`。
- **DSH RoomFrame**：改为 `GET /ai-room-ui/thread-chat?roomId=&threadId=&sessionId=&max=&beforeSeq=`（`SessionBridge.readThreadChat`），读取线程持久化记录，所以对方的用户消息、AI 回复、思考和本地消息都在同一线程显示；`loadOlder` 用同一个线程接口分页；`running` 由本地会话状态给出；实时思考仍走 `/session-live`。
- **入站路由**：`promptRoom` 用消息的 `threadId` 找到本机房间工作区里 short id 相同的会话（`sessionForThread`）并注入；找不到/`general`/无线程回退主对话 `room.sessionId`。`_peerAiContextByThread` 按线程缓存对方 AI 输出，旧 `_peerAiContext` 保留兼容测试/无线程场景。
- **独立面板**：`/api/chats?threadId=`、`POST /api/send {threadId,threadTitle}`；`runtime.status()` 的每个房间带 `threads`（含 `lastTs`，并补出旧记录里出现过但线程表没有的 conv）；房间聊天**左侧对话侧栏**渲染线程列表（DSH 对话标题 +「房间」大厅，存 `localStorage['lx-thread-'+roomId]`；v1.11.22 起从顶部标签改为左侧），`loadChats` 绑定 `threadAtStart` 防止切换线程时旧响应串线程。
- **MCP**：`room_chats` 可选 `thread_id`；`room_send` 可选 `thread_id`（省略/`general` 发大厅）。
- **测试**：`behavior-fixes-test` 43/43（线程过滤/大厅/主对话兼容）、`bridge-multi-session-test` 12/12（线程元数据、threadId 广播、按 threadId 注入对应对话）、`ui-routes-test` 36/36（`GET /thread-chat`）。

## 预览弹窗下载/新标签打开（v1.11.20 起）

- 独立面板的 `#preview` 弹窗头部新增操作行：`下载`（`<a id="pDownload">`，`href=/api/raw?...&path=...&download=1`，`download` 属性为文件名）与 `新标签打开`（`<a id="pOpen" target="_blank">`）；打开图片或文本预览时由 `setPreviewActions(rel, url)` 显示并设置链接。
- 点击预览遮罩（`#preview` 自身）可关闭弹窗，Esc 关闭逻辑保留；`.btn` 去掉下划线，`a.btn` 与按钮外观一致。
- `panel-test` 页面断言新增 `setPreviewActions` / `pDownload` / `pOpen`（29/29）。

## 房间对话记录偶发空白修复（v1.11.19 起）

- **独立面板 `loadChats`**：新增 `chatsApplied` 记录已应用的最高响应序号，`chatsReq` 递增只在 `token > chatsApplied` 时应用，避免「较早的成功响应被较新的失败请求丢弃」；`openRoom`/`closeDetail` 重置 `chatsReq`、`chatsApplied`。
- **SSE 期间安全兜底**：`startPolling` 中即使 `eventsConnected` 为真，也每 5 秒（`lastChatPollAt`）安全调用一次 `loadChats()`；`loadChats` 失败且 SSE 在线时 800ms 后重试一次。
- **日志读取回退**：`RoomHub.readChats` 读 `room-log.jsonl` 失败时用 `room._chatCache.chats`；缓存为空或日志为空但缓存非空时也回退缓存，避免偶发读失败时聊天区空白（`behavior-fixes-test` 新增「readChats falls back to cached chats when room-log is unreadable」）。
- **DSH `RoomFrame.fetchChat`**：新增 `lastChatCountRef`；同一对话已有记录时忽略偶发的 `messages: []` 响应，不清空聊天区；`sessionId` 变化时重置。

## 卸载

插件页移除本 bundle 即可。已产生的 `ai-rooms` 房间文件夹与会话保留在本机，可手动归档。
