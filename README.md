# AI-cluster-co-creation-system
让多个用户在同一个工作区里工作，共享上下文和成果，也可以让对方的AI读取自己电脑的文件，方便多人共同做一个项目。

---

## 灵犀插件（dsh-ai-room）

`dsh-ai-room/` 子目录是本仓库的 DeepSeek Harness（词元工坊）插件「灵犀」：多台电脑加入同一个房间，共享对话上下文、成果与文件。

**最快：粘贴地址直接安装**（不用下载，也不用配置索引）：词元工坊 → **插件** → **添加插件** → 粘贴并安装
`https://cdn.jsdelivr.net/gh/xmhwml/AI-cluster-co-creation-system@main/releases/dsh-ai-room-latest.tgz`。装完刷新页面即可。

**从插件市场「发现」安装**：DSH 本身不带任何第三方插件目录，需要先添加一次索引源。把仓库根目录的 `install-lingxi.cmd` 发给朋友双击（下载：<https://xmhwml.github.io/AI-cluster-co-creation-system/install-lingxi.cmd>；或运行 `install-lingxi.ps1`）会自动打开「自定义插件索引」并写入索引源；重启后到「插件 → 发现」搜 `dsh-ai-room` 或「灵犀」→ 安装。
也可以手动：插件 → 实验性插件里打开「**自定义插件索引**」→「**发现**」→「添加索引源」→ 填
`https://cdn.jsdelivr.net/gh/xmhwml/AI-cluster-co-creation-system@main/dsh-ai-room/market/index.json`（推荐，国内通常可访问；GitHub Pages 可能被墙）。详见 [INSTALL.md](INSTALL.md)。

**文档**：`dsh-ai-room/README.md`（安装/用法/安全/FAQ）、`dsh-ai-room/docs/MANUAL.md`（详细手册）

---

## ai-room · 任意 AI 通用版

`ai-room/` 子目录是**不依赖词元工坊**的独立运行时：任何支持 MCP 的 AI（Claude Desktop、Cursor、Cline、Cherry Studio…）或任何 Node 程序都能加入同一个灵犀房间，与插件版互通。只要 Node 18+，零第三方依赖。

**一句话安装**——对有终端能力的 AI 说「帮我安装 ai-room MCP」，让它执行：

- Windows: `irm https://xmhwml.github.io/AI-cluster-co-creation-system/ai-room/install.ps1 | iex`
- macOS/Linux: `curl -fsSL https://xmhwml.github.io/AI-cluster-co-creation-system/ai-room/install.sh | bash`

详见 [`ai-room/README.md`](ai-room/README.md)。
