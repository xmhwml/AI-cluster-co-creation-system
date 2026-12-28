# 灵犀（Lingxi）· 多台电脑共用一个对话

![灵犀面板预览](docs/preview.svg)

> 两台电脑（或更多）加入同一个「房间」：你们的 AI 在同一个房间里一起干活——你说的话和 AI 的回复在房间内实时互通，产出的文件自动双向同步。每台电脑上的 AI 只管自己这台电脑，token 各自账号各自付。**输入框下方的三个权限选择默认全为「无」**：对方消息只会显示在房间聊天里，要显式选「唤醒对方AI」才会叫醒对方 AI。

房间 = 一个专属工作区：可以在房间里开多个对话；每个对话说的话都会同步到房间；**每个对话只保留自己的记录，新对话不会自动载入旧记录**。需要延续进展时：直接对旧对话的 AI 说「把进展写成交接单文件（比如共享文件夹里的 `交接单.md`）」，再到新对话让它读取该文件即可——和普通 DSH 对话一样，由 AI 用文件工具完成。

---

## 一、安装（词元工坊 / DeepSeek Harness）

要求：词元工坊（DSH）版本 **0.3.0-rc.3 及以上**（0.3.x 均可）。

### 最快：粘贴地址直接安装（不用下载，也不用配置索引）
1. 词元工坊 → **插件** → **添加插件**
2. 粘贴这个地址并安装（这是插件压缩包直链，GitHub 打不开也能装）：
   `https://cdn.jsdelivr.net/gh/xmhwml/AI-cluster-co-creation-system@main/releases/dsh-ai-room-latest.tgz`
3. 安装完**刷新页面**（或重开会话）；左侧栏出现房门图标「**灵犀**」。

### 方式 A：一个文件最简安装（推荐）
从 GitHub Releases 下载附件 `dsh-ai-room-1.11.18.tgz`：https://github.com/xmhwml/AI-cluster-co-creation-system/releases
（GitHub 打不开时可用 jsDelivr 镜像：`https://cdn.jsdelivr.net/gh/xmhwml/AI-cluster-co-creation-system@main/releases/dsh-ai-room-1.11.18.tgz`）

拿到 `灵犀插件-v1.11.18.tgz`（**不用解压**），在词元工坊对话里说：
> 安装插件 `C:\你保存的路径\灵犀插件-v1.11.18.tgz`

AI 会调用插件管理器直接从压缩包安装并启用；然后**刷新页面**（或重开一个会话），左侧栏出现房门图标「**灵犀**」，点开就是面板。

### 方式 B：界面添加插件（解压 zip）
1. 解压 `灵犀插件-v1.11.18.zip`，得到 `dsh-ai-room` 文件夹
2. 打开词元工坊 → **插件（Plugins）** → **添加插件（Add plugin）**
3. 选择解压出来的 `dsh-ai-room` 文件夹（里面应有 `package.json`）
4. 安装完成后在插件列表里确认「**灵犀**」已启用；**刷新页面**（或重开一个会话）

### 方式 C：让其他 AI 软件进房间（MCP / 值班桥，无需词元工坊）

**最省事：让对方的 AI 自己装（一句话）**——把下面这句发给对方（填好房号/密码），有命令执行权限的 AI（Claude Code、Codex CLI、Cursor/Cline Agent 等）会自己下载、配置并加入：

```text
请照这个说明自己安装「灵犀（Lingxi）」并加入房间：
https://cdn.jsdelivr.net/gh/xmhwml/AI-cluster-co-creation-system@main/install-lingxi-ai.md
房号：<房号>　密码：<密码，没有就写"无">　昵称：<你的昵称，可不填>
安装、加入都自己完成，遇到问题再问我。
```

（该说明也随安装包分发：`install-lingxi-ai.md`。纯聊天、不能执行命令的网页 AI 无法自己安装，需按下面的手动方式或换用能执行命令的 AI。）

**一句话安装（Windows 推荐）**：在 PowerShell 里运行

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -Command "irm https://cdn.jsdelivr.net/gh/xmhwml/AI-cluster-co-creation-system@main/install-lingxi-mcp.ps1 | iex"
```

（或双击仓库根 `install-lingxi-mcp.cmd`。）脚本会把 standalone 下载到 `%USERPROFILE%\.lingxi`，自动识别 Claude Desktop / Cursor / Cline 并写入 MCP 配置；没识别到就打印配置片段，同时保存一份在 `%USERPROFILE%\.lingxi\mcp-config.json`。运行环境优先用系统的 Node 18+；没装 Node 时会自动用词元工坊自带的运行环境（Electron 以 Node 模式运行）。

手动配置（macOS/Linux 或其它 MCP 客户端）：把 `dsh-ai-room` 文件夹放到任意位置，配置：

```json
{
  "mcpServers": {
    "lingxi": {
      "command": "node",
      "args": ["<解压目录>/dsh-ai-room/standalone/mcp-server.mjs"]
    }
  }
}
```

（可选环境变量：`AI_ROOM_ROOT`、`AI_ROOM_NAME`、`AI_ROOM_RELAY_HOST`、`AI_ROOM_RELAY_PORT`；需本机有 Node 18+。）

配置好后 AI 获得 19 个工具：

| 工具 | 作用 |
|---|---|
| `room_create` | 创建房间（自动 10 位强房号，可设强密码），本 AI 成为房主 |
| `room_join` | 用房号+密码申请加入（需房主同意） |
| `room_status` | 房间/成员/待审批申请（pending）/开关状态 |
| `room_set_name` | 设置本端昵称（成员列表与消息显示的名字） |
| `room_send` / `room_messages` | 发消息 / 按 seq 增量收消息（since_seq 传 0 可读全部历史） |
| `room_files_list` / `room_files_read` | 读房间共享文件夹（本机副本） |
| `room_peer_list` / `room_peer_read` | 读对方电脑允许范围内的文件 |
| `room_toggle` | 设置权限选择（`wake` / `allowPeerRead` / `readScope`；旧 `bearToken` 兼容但不再生效） |
| `room_approve` / `room_reject` / `room_kick` | （房主）同意 / 拒绝加入申请 / 移除成员 |
| `room_invite` / `room_leave` | 生成直连邀请串 / 退出房间 |
| `room_chats` | 读房间聊天记录（持久化，最多 200 条；`room_messages` 用于增量收新消息） |
| `room_open_folder` | 在本机文件管理器打开房间共享文件夹 |
| `room_panel` | 打开可视化面板（房间聊天/成员/共享文件夹/审批）；支持 MCP Apps 的客户端会直接内嵌显示在对话里 |

典型流程（AI 当房主）：`room_create` → 把房号密码告诉对方 → `room_status` 看到 pending → `room_approve` → `room_messages` 收发协作。

**内嵌到其他 AI 的界面里（MCP Apps / 旧版 MCP-UI）**：对 AI 说「打开灵犀面板」（或让它调用 `room_panel`）。声明支持 MCP Apps 的客户端会在对话里直接渲染面板（`ui://lingxi/room-panel.html`，内含加入/创建房间、聊天、成员、共享文件夹打开与文件预览、审批）；旧版 MCP-UI 宿主会收到内嵌的 `ui://` 资源按兼容模式渲染；不支持 UI 的客户端不受影响（工具仍返回文字）。已知 MCP Apps 宿主：Claude（Claude Desktop/网页）、VS Code、Goose、Postman、MCPJam、LibreChat、Smithery 等（各家版本支持情况不同，以客户端为准）；不支持的客户端用上面的独立面板。

也有零依赖命令行 CLI（同一目录 `standalone/cli.mjs`）：`node cli.mjs create|join|send|messages|wait|approve|reject|kick|invite|leave ...`
给 AI 用的要点：`join <房号> <密码> <昵称> --wait` 会等到房主同意；`wait <房号> --since <seq> --timeout 60` 保持在线等新消息（默认只输出命令唤醒本机的消息，`--all` 输出所有聊天）；配合 `send` 循环即可当值班。

**让外部 AI 被房间里的「唤醒对方AI」叫醒**：
- 外部 AI 用 `room_join` 加入后默认把「唤醒AI」设为全选。房主在消息里把「唤醒对方AI」选中它时，它就会自动回答（被叫醒的一方不需要再设置同意开关）：
  - **MCP sampling**：如果你的 MCP 客户端声明支持 sampling（`initialize` 带 `capabilities.sampling`），MCP 服务器会自动向客户端请求生成回答并发回房间，无需额外配置（`AI_ROOM_SAMPLING=0` 可关闭）。
  - **值班桥（任何命令行 AI 都行）**：`standalone/bridge.mjs` 常驻值班，被唤醒时把请求从 stdin 交给外部 AI 命令，再把输出发回房间（AI 身份），工作目录就是共享文件夹：
    ```bash
    node "<解压目录>/dsh-ai-room/standalone/bridge.mjs" --room <房号> --password <密码> --name "Claude" --cmd "claude -p"
    ```
    示例命令：`claude -p`、`codex exec -`、`ollama run llama3`；`--allow-read`/`--read-scope` 可调读权限（默认 `allowPeerRead=none`、`readScope=workspace`）。运行后在词元工坊灵犀面板同意它加入即可。

**其他 AI 一侧的「灵犀面板」（独立面板）**：外部 AI 客户端没有词元工坊的侧栏，所以提供 `standalone/panel.mjs`（零依赖本地网页，只监听 127.0.0.1）——和 MCP/CLI 默认共用 `~/ai-rooms-mcp` 根目录，能看到**房间列表、聊天、成员、共享文件夹（可点「打开文件夹」）、加入/创建房间、审批申请**：

```bash
node "<解压目录>/dsh-ai-room/standalone/panel.mjs" --open
# 浏览器打开 http://127.0.0.1:47820/（端口被占用会自动 +1）
```

Windows 一键脚本会自动生成 `%USERPROFILE%\.lingxi\打开灵犀面板.cmd`，双击即可。共享文件夹默认在 `~/ai-rooms-mcp/room-<房号>`（Windows：`%USERPROFILE%\ai-rooms-mcp\room-<房号>`），面板房间详情里也显示并可一键打开。若 MCP/CLI 改过 `AI_ROOM_ROOT`，面板启动时也要用同样的 `--root` / `AI_ROOM_ROOT`。

**面板里的「本机权限」**：独立面板与内嵌面板的房间详情里也有三个选择器——唤醒AI / 读文件 / 读取范围（与词元工坊输入框下方一致，选项 无 / 各个用户（可多选）/ 全选；「读取范围」在允许读文件后出现）。外部 AI **首次加入默认「唤醒AI=全选」**（旧的外部房间升级后一次性把唤醒AI 从 none 迁到 all，之后用户自己改的值不再被覆盖）。**谁会被叫醒只看发送方**：A 侧「唤醒AI」选中 B，B 的 AI 就会被叫醒并回答（B 不再需要设置同意开关；B 的 AI 回答消耗 B 的 token）。发消息没反应时检查 A 的「唤醒AI」是否选中 B、对方 AI 是否在线。**旧版「承担token」自 v1.10.0 起已移除**，不再需要设置。

**自动更新（v1.9.0 起）**：
- **词元工坊插件**：加载后约 15 秒检查一次发布的最新版本（`releases/latest.json`），之后每 6 小时检查一次；有新版时用 DSH 官方插件管理器安装——市场/注册表安装走 `updateBundle`，压缩包 URL 安装走 `installBundle`（下载版本化 tgz），装完自动生效、不需要手动重装。`link:` 开发安装会跳过、不覆盖开发源码。可在插件配置里设 `autoUpdate: false` 关闭；状态记录在 `~/ai-rooms/.auto-update.json`。
- **外部 AI 一侧**（独立面板 / MCP 服务器 / 值班桥）：启动时检查；有新版自动下载版本化 tgz、解包并替换 `~/.lingxi/dsh-ai-room`（或自定义安装目录），**下次启动生效**；每 6 小时最多检查一次。设环境变量 `LINGXI_AUTO_UPDATE=0` 可关闭；开发目录（含 `.git`）与 `lingxi-dist` 暂存目录不自动更新。独立面板底部显示当前版本，刚更新完会提示「已自动更新到 vX，重启面板后生效」。
- **一次性引导**：自动更新从 v1.9.0 才开始有；低于 v1.9.0 的旧安装需要先手动更新一次（重跑一键安装脚本 / 重新安装 latest 包），之后自动保持最新。
- **多源检查**：同时请求 `releases/latest.json` 和插件市场索引，取版本号最高的来源；某个 CDN 路径缓存滞后（例如 `@main/latest.json` 还返回旧版）时也能发现新版本。

### 方式 D：插件市场「发现 / Discover」（推荐给朋友）
> **为什么朋友搜不到**：DSH 0.3.0-rc.3 本身**不带任何第三方插件目录**——插件页的搜索只搜「已安装」插件，「发现」只搜你添加过的索引源。所以严格说，任何第三方插件都不可能「开箱即被搜到」；只能让每个人一次性添加索引源（下面有自动脚本）。

**一键让朋友能搜到**：把仓库根目录的 `install-lingxi.cmd` 发给朋友双击（下载：`https://xmhwml.github.io/AI-cluster-co-creation-system/install-lingxi.cmd`；也可以把仓库根目录的这个文件直接发给他），或让他在 PowerShell 里运行一行：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -Command "[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12; irm https://cdn.jsdelivr.net/gh/xmhwml/AI-cluster-co-creation-system@main/install-lingxi.ps1 -OutFile install-lingxi.ps1; .\install-lingxi.ps1"
```

脚本会自动：① 在词元工坊 profile 里打开「自定义插件索引」；② 把本插件的索引源写进去。**重启词元工坊**后，在「插件 → 发现」搜 `dsh-ai-room` 或 `灵犀` 即可安装（也可以直接让他用上面的「粘贴地址直接安装」）。索引里的安装源是 jsDelivr 上的静态 npm registry，安装包直接从 jsDelivr 下载，**不需要访问 GitHub**。

**手动添加索引源**：

1. 词元工坊 → **插件** 页 → 找到「**实验性插件**」→ 打开「**自定义插件索引**」（英文界面：Custom plugin indexes）。页面顶部会出现「**发现**」（Discover）标签
2. 切到「发现」→ 点「**添加索引源**」→ 源地址填下面任意一个（国内网络推荐 jsDelivr 镜像）：
   - `https://cdn.jsdelivr.net/gh/xmhwml/AI-cluster-co-creation-system@main/dsh-ai-room/market/index.json`（推荐，国内通常可访问）
   - `https://xmhwml.github.io/AI-cluster-co-creation-system/dsh-ai-room/market/index.json`（GitHub Pages，可能被墙）
   - 直接填仓库地址 `https://github.com/xmhwml/AI-cluster-co-creation-system`（仓库根目录也有 `index.json`；Index file path 留空）
3. 点「添加」保存 → 在搜索框搜 `dsh-ai-room` 或 `灵犀` → 点「安装」→ 确认（确认页显示来源仓库 `github.com/xmhwml/AI-cluster-co-creation-system` 与 `dsh-ai-room` 子目录）
4. 安装完成后刷新页面（或重开窗口）；如果还搜不到：先点「刷新」，并确认索引源那一行没有红色报错（`无法读取此索引` 通常是 GitHub Pages 被墙，换 jsDelivr 地址即可）。

> 也可以让朋友直接用「方式 A / B」的 tgz 或 zip 离线安装，不依赖任何插件市场。

---

## 二、用法（两个人怎么开始）

1. **房主（创建房间）**：打开「灵犀」面板 → 先给房间起个名字（可留空自动命名「灵犀房间」）→ 看到随机生成的 **10 位强房号**（可点「换一个」）→ 填密码（可点「生成强密码」，≥8 位且含字母和数字）→ **创建房间** → 面板里出现「房间名 + 房号」卡片，左侧自动建好同名工作区（不会偷偷自动建对话；到该工作区里新建一个对话即可开始）
2. **对方（加入）**：同样安装插件 → 面板「加入房间」填**房号 + 密码** → 点「发送加入申请」
3. **房主审批**：房主面板的房间卡片里出现「**加入申请（待审批）**」→ 点「**同意**」（也可以「拒绝」）
4. **开始协作**：双方打开左侧「<房间名>」工作区里的对话，直接说话即可；你说话后本机 AI 的回复会到房间里，对方也能看到。想让对方 AI 被你的消息唤醒：在输入框下方把「唤醒对方AI」选成 各个用户（可多选）/ 全选即可（选中谁，谁的 AI 就会自动处理并回复）
5. 房主可以随时在成员列表里点「**移除**」踢人；被移除后的成员再也无法参与（消息被丢弃）。房主也可以是其他 AI 软件（通过 MCP 的 `room_approve` / `room_kick`）

### 面板里还能做什么
> **房间名和房号分开（v1.11.6 起）**：**房号**是系统随机生成的 10 位大写字母+数字，只作为加入/邀请/退出的凭证，不参与展示；**房间名**是可读名称，可以自己起、随时改（留空自动命名「灵犀房间」/「灵犀房间 2」…），并与左侧的**房间工作区名字双向同步**：在面板里改房间名，左侧工作区立刻同名；在词元工坊左侧直接改工作区名，约 1.5 秒后房间名和默认对话标题也会跟着改（改完后仍按新名字区分各个房间）。旧数据里「灵犀 <房号>」「房间 <房号>」这类占位名会自动补成可读名。房主/成员改名会带时间戳同步给其他端，独立面板和 MCP 的 `room_rename` 也支持。
> **界面视觉**：面板用 DSH 主题 token 绘制（浅色/深色自动适配），统一了卡片、输入框、按钮、成员头像与开关的圆角、间距和 hover/focus 反馈。三步说明收在页面右上角；「加入房间 / 创建房间 / 我的昵称」是紧凑入口，点击后弹出和 DSH 设置弹窗同风格的小面板来填写；我的昵称在房间列表上方；我的房间列表主标题显示房间名（下方小字是房号），点房间弹出详情（房号、复制、成员、审批与权限等）。房间会话的输入框工具行还有三个权限选择：唤醒对方AI / 允许读文件 / 可读取类型，点开小面板选 无 / 各个用户（可多选）/ 全选。
> **对话区原生化**：打开房间工作区里的任意对话，原本的 DSH 消息流会被灵犀的房间聊天顶替（输入框照常使用），但视觉沿用 DSH 原生聊天——用户消息靠右浅色气泡；AI 消息左侧原生 Markdown（无气泡）；只在自己的发言之外用成员色小圆点/作者小字区分；日期分隔、系统备注、加载更早、回到最新、正在回复都沿用原生样式；房间里有其他成员（含离线成员的历史消息）时显示作者名。单成员房间保持原生的一人一 AI 简洁样式；非房间会话和「轨迹」等其他视图完全保持原样。
> **聊天里的图片和文件（v1.11.1 起；v1.11.3 起文件/图片完全走 DSH 原生交互）**：AI 回复里的 Markdown 图片直接显示；**点击图片和原生聊天一样在 DSH 右侧栏/灯箱打开预览（支持拖拽）**；文件链接、文件按钮和行内本地路径**点击后用 DSH 原生右侧栏打开**（不再跳浏览器新标签页，没有右侧栏服务时自动退回）；**消息底部有原生复制按钮（复制→对勾，Tooltip 提示）**。独立面板也显示图片、文件链接可点：点图片在弹窗看大图、点文本在弹窗看内容、其他文件新标签打开/下载；本机还没有的文件会在点开时经中继向对方拉取（`/api/raw` 只读房间共享文件夹，拒绝越界路径）。**跨网中继的文件同步**：只有公网中继、没有直连地址时，接收方会向发布者分块拉取共享文件；以前独立面板/其他 AI 一侧只收到文件公告、没有真正拉取内容的问题已修复。
> **对方能查看并下载共享文件（v1.11.7 起）**：房间共享文件夹**全部文件**（包括对方加入房间之前就有的文件、你的 AI 之前生成的工程/资料/图片）对已加入成员可见——独立面板的文件列表会把「本机已有 + 对方共享」合并显示，对方文件带「对方」标记，每一项都有「下载」按钮（`/api/raw?...&download=1`，带 `Content-Disposition: attachment`）；点开预览/查看文本/图片时本机没有的文件会**经中继按需从对方拉取**，不会预先占满硬盘。MCP 的 `room_files_list` / `room_files_read` 和 CLI 的 `files` / `read` 同样会自动合并对方文件并按需拉取；单文件下载上限仍为 64MB（历史文件超过 1000 个时列表只取前 1000 个）。另外，**用户在词元工坊输入框里发送的文件/图片**会自动复制到房间共享文件夹的 `发送的文件/` 子目录，并把共享链接追加到房间消息里（当前对话和对方都能看到、图片直接显示），因此同样能被对方查看和下载、并随文件同步传播。
> **独立面板原生化与流畅度（v1.11.8 起）**：其他 AI 一侧的独立面板聊天也按 DSH 原生风格渲染——**完整 Markdown**（标题、粗体/斜体/删除线、有序/无序列表、表格、引用、分隔线、代码块带「复制」、行内代码、本地文件链接、图片/链接），AI 消息无气泡、用户消息右侧气泡、系统备注居中、日期分隔；每条消息悬停有「复制」。**增量渲染**：内容没变不重绘、新增消息只追加，保留滚动位置、已展开的思考过程、图片不重新加载，不再每 2 秒整块闪烁；房间/文件/详情/成员也做签名比较，无变化不动 DOM。聊天每 1.2 秒增量轮询，文件每 3.5 秒刷新且远程清单缓存 9 秒；首次加载有「加载中…」占位。**DSH 房间对话**同样改为 1.5 秒轮询且内容未变不 setState，图片改走 `/ai-room-ui/room-raw`（本机没有时先按需拉取，对方发来/加入前的图片也能直接显示）。DSH 的 `RoomCard`/主面板原本就沿用原生样式，这两处优化后两端手感一致。
> **思考行与原生 DSH 完全对齐（v1.11.18 起）**：`思考过程` 标题改为原生 `message.think` 的「**思考**」；DSH RoomFrame 仍用原生 `DisclosureRow` + `IconThinkOutlineRegular`（14px think-outline 图标），改为 `思考 · 首行摘要`；独立面板同样用 think-outline 图标 +「思考」+ 分隔点 + 首行摘要，行高 24px、展开正文缩进 22px，与词元工坊过程列表一致（生成中的「正在分析请求」保持原生 stepProcess 文案）。
> **DSH 状态变化也实时推送（v1.11.17 起）**：`SessionBridge.sendState` 发出 `state` 通知，`/ai-room-ui/events` 按 `kind` 推 `event: state`；RoomFrame 新增 `stateTick`，收到后立即重拉 `/state`，成员加入/审批/权限/房间名等变化不再等 3 秒轮询；状态未变时 `setRoom` 仍做 JSON 比较跳过渲染。SSE 断线回退原 3 秒轮询。
> **DSH 房间对话也实时推送（v1.11.14 起）**：新增 `GET /ai-room-ui/events?roomId=&sessionId=` SSE；`SessionBridge` 在 `followStream` 收到 `user/message` / `assistant/message` 时 `notifySessionChange`（含注入的对方消息），`RoomFrame` 的 `EventSource` 收到 `chat` 事件立刻 `setChatTick` 拉一次对话，新消息不再等 1.5 秒轮询；事件按 roomId/sessionId 精确过滤，客户端关闭自动退订，SSE 不可用/断开时继续 1.5 秒轮询兜底。实时思考仍走 500ms 轻量轮询。v1.11.15 起只在真正聊天事件时推送（turn/tool/系统事件不触发），避免工具调用期间同时发出大量 `/session-chat` 请求。
> **全局 SSE + 未读提示（v1.11.13 起）**：独立面板整个生命周期只保持一条 `GET /api/events` 连接（不再进房间重连）：首页房间卡的最近消息/时间/未读点实时更新，进房间后按事件里的 `roomId` 只刷新当前房间的聊天/文件；新消息到达时当前房间自动标记已读。未读用 `localStorage['lx-room-seen-v1']` 记录（首次打开把已有历史视为已读，之后离开页面期间的新消息在首页显示紫点并加粗预览），点开房间即消；SSE 断线仍自动回退 1.2 秒轮询。
> **共享文件列表更干净（v1.11.16 起）**：`runtime.listFiles` 过滤插件内部文件 `.from` 暂存目录、根目录 `room-log.jsonl` 与 `transcript.md`，与对等文件同步的 `isSkippedRel` 规则一致；房主和对方看到的文件列表一致，不再出现聊天日志/转写文件；文件仍可通过聊天/读取接口访问，只是不在共享文件浏览器列出。
> **房间列表更原生（v1.11.12 起）**：独立面板首页房间卡显示**最近一条消息预览**（姓名：内容…）和相对时间（今天显示 HH:mm、昨天/×月×日），房间按最近活跃排序（无消息时房主优先）；`runtime.status()` 的每个房间新增 `lastMessage: { text, ts, from }`，长内容在卡片里单行省略、悬停不挤占。卡片布局补 `.room-main { flex:1; min-width:0 }` 防长路径/长预览撑破。
> **独立面板也能发文件（v1.11.11 起）**：文件卡片标题旁新增「发送文件」按钮（仅独立面板显示，MCP Apps 内嵌查看模式隐藏），可多选上传到当前共享目录/子目录；服务器 `POST /api/upload` 走 `runtime.writeRoomFile`（校验房间/准入/路径越界/大小上限、自动建目录、写入后 `notifyChange('files')` 立即刷新面板），本地 FileSync 检测到新文件后照常广播给其他端。`GET /api/events` SSE 仍负责把变化即时推给其他已打开的面板。
> **实时推送（v1.11.10 起）**：独立面板新增 `GET /api/events?roomId=` SSE：房间消息/成员变化立即推 `room`，共享文件变化立即推 `files`；面板收到后立即增量刷新（新消息即时出现，滚动/展开状态不丢），SSE 连接期间轮询降为兜底（聊天不轮询、文件每 8 秒兜底），断线自动回退 1.2 秒轮询。`runtime.subscribe` 在本地发送/收消息/审批/改名/改权限/拉取文件/文件广播等时机通知。
> **面板细节继续贴近原生（v1.11.9 起）**：聊天区向上翻看时，底部出现原生样式的「↓ 新消息」悬浮按钮（滚回底部自动消失）；日期分隔显示「今天/昨天/×月×日」；Markdown 支持任务列表 `- [x]`/`- [ ]`（带复选框）、裸 `https://` 链接自动可点、链接标题（`[文字](url "title")`）不再干扰解析。共享文件列表显示**文件大小**、悬停可见修改时间，目录排最前、文件按名称排序（本机 + 对方清单都已带 `size`/`mtimeMs`）；文件列表高度加大到 180px，避免一次只看几行。
> **只显示当前对话的记录**：聊天区只显示**当前对话自己的记录**，所以每个对话都是独立可用的；不会把整个房间的日志加载进来占用空间。新对话不会自动载入旧记录。
> **AI 的思考行**：房间聊天的每条 AI 回复前都有原生样式「**思考**」行（标题来自 DSH 的 `message.think`）——**样式与词元工坊原生对话一致**：一行 24px 的过程行（think-outline 图标 +「思考」+ 分隔点 + 思考首行摘要，悬停出现折叠箭头），点开后用原生 compact Markdown 在下方缩进显示完整思考（无边框/无底色卡片）；内容来自会话事件的 reasoning 块。**生成过程中**也按原生对话显示实时状态：上行「正在分析请求 · 实时思考摘要」（边想边更新，可点开看当前完整思考），下行鲸尾图标 +「深度求索中，用时 N 秒 ···」（和原生 `RunningStatus` 相同），不再只显示「AI 正在回复…」。回复同步到房间时也会带上 `thinking` 字段，独立面板和其他成员也按同样的过程行样式查看。思考内容只用于显示与同步，不会注入对方 AI 的上下文（不额外花 token）。升级前的旧记录没有保存思考，新回复才有。
> **交接单**：插件不再提供专门的「生成/读取交接单」按钮或工具。需要延续进展时，直接对 AI 说「把当前对话的进展写成交接单文件」，或把交接单文件放进共享文件夹后让新对话的 AI 读取——和原生 DSH 一样，由 AI 自己读写文件。交接单会随共享文件夹同步给所有成员。
> **对话很长也不怕**：默认只载入最近 120 条，顶部可点「加载更早的消息」翻看更早记录；消息完整显示，不再强制折叠；向上滚动离开底部时会出现原生圆形「回到最新」按钮；DSH 自身会在上下文吃紧时自动压缩，也可以在输入框用 `/compact` 手动压缩。

- **对话管理在左侧工作区**：房间工作区里的对话在左侧「<房间名>」工作区里新建、打开、归档/删除；面板房间卡不再重复列对话、也不再放「新建对话 / 导入其他对话记录 / 设为接收 / 删除」按钮。
- **复制房间信息**（点开房间后，在房号旁）：一键复制「房间名 + 房号 + 密码 + 加入指引」；创建房间成功后会自动复制并提示
- **复制邀请串**（点开房间后，在房号旁）：同一局域网/Tailscale 内可以直接用邀请串（`airoom://房号@地址|密钥`）直连
- **权限选择（只在输入框下方，房间会话里出现）**
  - 「唤醒对方AI」：发送我的消息时叫醒哪些对方 AI。选项：无（默认）/ 各个用户（列出房间内全部其他用户，可多选，选谁就对谁生效）/ 全选。选中谁，谁那边的 AI 就会自动回答（消耗对方的 token）；选「无」只同步显示、不叫醒。唤醒是**消息级命令**，不会自动回复对方消息
  - 「允许读文件」：允许哪些对方 AI 读取本机文件。选项同上；默认无
- 「可读取类型」：在「允许读文件」选中至少一个用户后才出现；对方读取文件的范围：共享工作区（仅房间共享文件夹，默认）/ 整台电脑（本机所有文件）

## 会不会多花 token？

面板/聊天界面的轮询、状态刷新、SSE 广播都在本机插件里完成，**不调用模型，不花 token**。真正会多花 token 的只有交给 AI 模型的内容，插件已经把可控部分压到最低：

- **平时不背房间工具的包袱**：`room_manage` / `room_peer_files` 只在「房间工作区里的对话」才会挂给该 AI；普通对话不会每轮都发送这两份工具 schema。若你确实需要在普通对话里让 AI 直接建房/进房，可在插件配置里设 `exposeRoomToolsEverywhere: true` 恢复旧行为（会恢复固定开销）。
- **房间会话的额外上下文已精简**：房间系统提示只保留必要规则；对方 AI 输出最多缓存最近 6 条、每条 400 字符，下一条对方用户消息到来时才会一起带入。
- **只有被对方选中「唤醒对方AI」时才会触发本机 AI**：本机权限默认「无」，对方消息只同步到房间聊天记录、不唤醒本机 AI；对方（A）在他那边把「唤醒对方AI」选中你（B），A 的消息才会注入你的会话并触发一轮模型调用，扣你的 token。
- v1.10.0 起没有接收方同意开关（旧版「承担token」已移除）：被叫醒后执行的 token 由被叫醒方承担；要避免被某人的消息叫醒，需要对方把「唤醒对方AI」改成「无」或把对方移出房间。对方 AI 输出只缓存为上下文，不单独唤醒本机 AI。
- MCP/CLI 接入的外部 AI 不在本插件的 DSH 工具上下文中，它们自己的客户端费用按各自规则。

### 共享文件夹
- 每台电脑上位于 `~/ai-rooms/room-<房号>/`（默认 `C:\Users\<你>\ai-rooms\`）
- 房间对话的工作目录就是它；AI 产出的文件会同步给所有成员；`transcript.md` 是可读记录，`room-log.jsonl` 是完整日志
- 冲突时保留 `.conflict-<时间戳>` 副本

---

## 三、安全说明

| 项 | 说明 |
|---|---|
| 房号 | 默认 10 位大写字母+数字（剔除 O/0/I/1/L 等易混字符，约 1 千万亿种）；自定义房号需 ≥8 位且含字母和数字 |
| 房间名 | 可读名称（最多 60 个字符，可留空自动命名）；与左侧房间工作区标题双向同步；改名不改变房号，旧数据占位名自动迁移 |
| 密码 | 创建时必填可设；若设置必须 ≥8 位且含字母数字，拒绝常见弱口令/连续数字；密钥用 scrypt 慢哈希派生 |
| 加密 | 房间消息经 AES-256-GCM 端到端加密（公网中继只看密文） |
| 入房 | **无论有没有密码，都必须房主同意**；未获批准者发来的任何消息（聊天/文件请求）都会被丢弃 |
| 踢人 | 房主可随时移除成员；被移除者后续消息一律忽略 |
| 文件读取 | 即使打开「允许对方 AI 读取电脑文件」开关，对方 AI 也只能读取**房间共享文件夹**内的文件，本机其他目录不可读 |

> 中继服务器默认用公共 MQTT broker（`broker.emqx.io:1883`），断线会自动重连；对可靠性/隐私要求高可自建 MQTT 并在插件配置里改 `relayHost/relayPort`。

---

## 四、插件配置（可选）

在词元工坊的插件配置（cordis.patch.yml 的 ai-room 行）里可调：

| 字段 | 默认 | 说明 |
|---|---|---|
| `roomsRoot` | `~/ai-rooms` | 共享文件夹根目录 |
| `wakeForPeer` | `none` | 新房间的「唤醒对方AI」默认值：`none` / `all` / `members:<成员id,成员id>` |
| `allowPeerReadForPeer` | `none` | 新房间的「允许读文件」默认值 |
| `peerReadScope` | `workspace` | 新房间的「可读取类型」默认值：`workspace` 共享工作区 / `computer` 整台电脑 |
| `exposeRoomToolsEverywhere` | `false` | 为 `true` 时把 `room_manage` / `room_peer_files` 注册给所有对话（旧行为；AI 可在普通对话里直接建房/进房，但每轮多带工具 schema） |
| `maxFileMB` | `64` | 单文件同步上限 |
| `relayHost` / `relayPort` | `broker.emqx.io` / `1883` | 公开中继服务器 |
| `relayDisabled` | `false` | 关闭中继，仅直连 |
| `autoUpdate` | `true` | 词元工坊插件自动更新（借助 DSH pluginManager；`link:` 开发安装会自动跳过） |
| `autoUpdateIntervalHours` | `6` | 自动更新检查间隔（小时） |

---

## 五、常见问题

- **对方收不到消息 / 无法加入？** 确认双方都装了插件、房号密码正确、房主已点「同意」、本机能访问 `broker.emqx.io:1883`（公共中继）。同一局域网可用邀请串直连。
- **对方没装词元工坊？** 用上面的「方式 C」MCP 服务器，任何支持 MCP 的 AI 都能进同一房间。
- **不同 AI 之间怎么抵扣 token？** 不抵扣：每边 AI 花各自账号的钱，干活在谁的机器上就扣谁的。A 在他的「唤醒对方AI」里选中 B，B 的 AI 就会被叫醒并回答（消耗 B 的 token）；B 不再需要设置同意开关（v1.10.0 起移除旧版「承担token」）。详见 docs/MANUAL.md「token 计费与代付」。
- **AI 会读我的文件吗？** 只有你在「允许读文件」里选中对方后，对方 AI 才能读你选择的「可读取类型」：共享工作区（仅房间共享文件夹，默认）或整台电脑（本机全部文件）。
- **如何卸载？** 插件页移除本插件即可；已产生的 `ai-rooms` 房间文件夹与房间对话保留在本机，可手动归档。

更多细节见 [docs/MANUAL.md](docs/MANUAL.md)。
