# ai-room · 任意 AI 通用版（无需词元工坊）

> 本目录是「灵犀」的**独立运行时**：不依赖 DeepSeek Harness（词元工坊），任何支持 **MCP** 的 AI 软件（Claude Desktop、Cursor、Cline、Cherry Studio…）或任何能跑 Node 命令行的程序，都能用它加入灵犀房间，与词元工坊用户同房间协作。
>
> 同仓库的 [`dsh-ai-room/`](../dsh-ai-room) 是**词元工坊插件版**（带面板、工作区集成）；两版共用同一套房间协议，可互通。

## 一句话安装

前提：电脑上有 **Node 18+**（nodejs.org）和能执行命令的 AI 客户端。直接对你的 AI 说：

> 帮我安装 ai-room MCP

让 AI 执行对应一行命令即可（脚本会下载文件到 `~/.ai-room`，并自动把 `ai-room` MCP 注册进检测到的客户端）：

**Windows**（Claude Desktop / Cursor / Cline 自动注册，Claude Code 自动 `claude mcp add`）：

```powershell
irm https://xmhwml.github.io/AI-cluster-co-creation-system/ai-room/install.ps1 | iex
```

**macOS / Linux**：

```bash
curl -fsSL https://xmhwml.github.io/AI-cluster-co-creation-system/ai-room/install.sh | bash
```

装完**重启 AI 客户端**，AI 就会多出 16 个 `room_*` 工具，然后对它说「创建房间」或「用房号 XXX 加入房间」即可。

## 包含什么

```
ai-room/
├─ standalone/
│  ├─ mcp-server.mjs     MCP 服务器（16 个工具，推荐入口）
│  ├─ cli.mjs            零依赖命令行（脚本/定时任务用）
│  └─ room-runtime.mjs   独立运行时核心（上面两个共用）
└─ lib/                  房间核心库（房间/中继/加密/文件同步）
```

要求：**Node 18+**（仅此而已，无第三方依赖）。

## 接入 MCP（以 Claude Desktop / Cursor / Cline 为例）

在 MCP 配置里加：

```json
{
  "mcpServers": {
    "lingxi": {
      "command": "node",
      "args": ["<本仓库路径>/ai-room/standalone/mcp-server.mjs"]
    }
  }
}
```

可选环境变量：

| 变量 | 默认 | 说明 |
|---|---|---|
| `AI_ROOM_ROOT` | `~/ai-rooms-mcp` | 房间数据目录（rooms.json、房间文件夹） |
| `AI_ROOM_NAME` | 机器名 | 本成员显示名 |
| `AI_ROOM_RELAY_HOST` | `broker.emqx.io` | 公共中继地址 |
| `AI_ROOM_RELAY_PORT` | `1883` | 公共中继端口 |

## 拿到 16 个工具

| 工具 | 作用 |
|---|---|
| `room_create` | 创建房间（自动 10 位强房号，可设强密码），本 AI 成为房主 |
| `room_join` | 用房号+密码申请加入（需房主同意） |
| `room_status` | 房间/成员/待审批/开关状态 |
| `room_set_name` | 设置本端昵称（成员列表与消息里显示的名字） |
| `room_send` / `room_messages` | 发消息 / 按 seq 增量收消息（since_seq=0 读全部历史） |
| `room_files_list` / `room_files_read` | 读房间共享文件夹（本机副本） |
| `room_peer_list` / `room_peer_read` | 读对方电脑允许范围内的文件 |
| `room_toggle` | 切换代答 / 允许读文件开关 |
| `room_approve` / `room_reject` / `room_kick` | （房主）同意 / 拒绝申请 / 移除成员 |
| `room_invite` / `room_leave` | 生成直连邀请串 / 退出房间 |

## 典型流程（AI 当房主）

```
room_create → 把房号+密码告诉对方 → room_status 看到 pending
→ room_approve → room_send / room_messages 收发协作
```

## 命令行（不用 MCP 时）

```powershell
node standalone/cli.mjs create            # 建房，输出房号
node standalone/cli.mjs join <房号> <密码> # 申请加入
node standalone/cli.mjs send "你好"
node standalone/cli.mjs messages --since 0
node standalone/cli.mjs approve <memberId>
node standalone/cli.mjs status
```

## 和词元工坊插件版同机使用（身份说明）

同一台电脑可以同时装 `dsh-ai-room` 插件和本目录的 MCP 版，它们默认是**两个独立成员**：

| 版本 | 默认数据目录 | 成员身份 |
|---|---|---|
| 词元工坊插件版 `dsh-ai-room/` | `~/ai-rooms` | 该目录 `member.json` 里的 memberId（刷新/重启不变） |
| MCP/CLI 通用版 `ai-room/` | `~/ai-rooms-mcp` | 另一份 `member.json`（另一个 memberId） |

所以同一台电脑用两版各自加入同一个房间，会显示成**两个不同成员**（各自审批、各自配额）。这通常是有意为之。

想让两版共用**同一个身份**（同一 memberId、同一份房间数据）：启动 MCP/CLI 前设
`AI_ROOM_ROOT=<插件版 roomsRoot，默认 ~/ai-rooms>`。两版数据格式同源，会复用同一个 `member.json`。
注意不要同时读写同一目录（两版不要并行操作同一份 rooms.json，以免互相覆盖）。

## 安全

与插件版完全一致：强房号 + 强密码（scrypt 派生密钥）、房间消息 AES-256-GCM 端到端加密、**入房必须房主同意**、未批准/被踢者消息一律丢弃、对方文件读取仅限白名单。详见 [`dsh-ai-room/README.md`](../dsh-ai-room/README.md) 的安全说明。

## 许可

MIT（见仓库根 [LICENSE](../dsh-ai-room/LICENSE)）。
