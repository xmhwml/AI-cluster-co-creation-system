# 灵犀（Lingxi）· 多台电脑共用一个对话

![灵犀面板预览](docs/preview.svg)

> 两台电脑（或更多）加入同一个「房间」：你们的 AI 在同一个房间里一起干活——你说的话和 AI 的回复在房间内实时互通，产出的文件自动双向同步。每台电脑上的 AI 只管自己这台电脑，token 各自账号各自付。

房间 = 一个专属工作区：可以在房间里开多个对话；每个对话说的话都会同步到房间；新对话 / 新加入的成员会自动载入房间此前的对话记录（无需手动操作）。

---

## 一、安装（词元工坊 / DeepSeek Harness）

要求：词元工坊（DSH）版本 **0.3.0-rc.3 及以上**（0.3.x 均可）。

### 方式 A：一个文件最简安装（推荐）
从 GitHub Releases 下载附件 `dsh-ai-room-1.2.4.tgz`：https://github.com/xmhwml/AI-cluster-co-creation-system/releases

拿到 `灵犀插件-v1.2.4.tgz`（**不用解压**），在词元工坊对话里说：
> 安装插件 `C:\你保存的路径\灵犀插件-v1.2.4.tgz`

AI 会调用插件管理器直接从压缩包安装并启用；然后**刷新页面**（或重开一个会话），左侧栏出现房门图标「**灵犀**」，点开就是面板。

### 方式 B：界面添加插件（解压 zip）
1. 解压 `灵犀插件-v1.2.4.zip`，得到 `dsh-ai-room` 文件夹
2. 打开词元工坊 → **插件（Plugins）** → **添加插件（Add plugin）**
3. 选择解压出来的 `dsh-ai-room` 文件夹（里面应有 `package.json`）
4. 安装完成后在插件列表里确认「**灵犀**」已启用；**刷新页面**（或重开一个会话）

### 方式 C：让其他 AI 软件进房间（MCP，无需词元工坊）
`standalone/mcp-server.mjs` 是零依赖的 MCP 服务器，任何支持 MCP 的 AI（Claude Desktop、Cursor、Cline、Cherry Studio…）都能用它进房间——**组员与房主能力齐全**（建房、审批、踢人都可以由 AI 完成）：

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

配置好后 AI 获得 16 个工具：

| 工具 | 作用 |
|---|---|
| `room_create` | 创建房间（自动 10 位强房号，可设强密码），本 AI 成为房主 |
| `room_join` | 用房号+密码申请加入（需房主同意） |
| `room_status` | 房间/成员/待审批申请（pending）/开关状态 |
| `room_set_name` | 设置本端昵称（成员列表与消息显示的名字） |
| `room_send` / `room_messages` | 发消息 / 按 seq 增量收消息（since_seq 传 0 可读全部历史） |
| `room_files_list` / `room_files_read` | 读房间共享文件夹（本机副本） |
| `room_peer_list` / `room_peer_read` | 读对方电脑允许范围内的文件 |
| `room_toggle` | 切换代答 / 允许读文件开关 |
| `room_approve` / `room_reject` / `room_kick` | （房主）同意 / 拒绝加入申请 / 移除成员 |
| `room_invite` / `room_leave` | 生成直连邀请串 / 退出房间 |

典型流程（AI 当房主）：`room_create` → 把房号密码告诉对方 → `room_status` 看到 pending → `room_approve` → `room_messages` 收发协作。

也有零依赖命令行 CLI（同一目录 `standalone/cli.mjs`）：`node cli.mjs create|join|send|messages|approve|reject|kick|invite|leave ...`

### 方式 D：插件市场 Discover（Git 源）
> 说明：DSH 默认**不带任何第三方索引**。别人在插件页搜不到「dsh-ai-room」，通常是因为还没加下面的索引源；加上后即可搜到（搜 `dsh-ai-room`、`灵犀`、`Lingxi`、`ai-room` 均可）。

1. 词元工坊 → 插件（Plugins）→ 实验性插件里打开 **Custom plugin indexes**，出现 **Discover** 标签
2. **Add index source** → 填 `https://xmhwml.github.io/AI-cluster-co-creation-system/dsh-ai-room/market/index.json`
3. Discover 里搜 `dsh-ai-room` 或「**灵犀（dsh-ai-room）**」→ 安装（确认页会显示来源仓库 `github.com/xmhwml/AI-cluster-co-creation-system` 与 `dsh-ai-room` 子目录）

---

## 二、用法（两个人怎么开始）

1. **房主（创建房间）**：打开「灵犀」面板 → 看到随机生成的 **10 位强房号**（可点「换一个」）→ 填密码（可点「生成强密码」，≥8 位且含字母和数字）→ **创建房间** → 面板里出现「房间 XXX」卡片
2. **对方（加入）**：同样安装插件 → 面板「加入房间」填**房号 + 密码** → 点「发送加入申请」
3. **房主审批**：房主面板的房间卡片里出现「**加入申请（待审批）**」→ 点「**同意**」（也可以「拒绝」）
4. **开始协作**：双方打开左侧「灵犀 <房号>」工作区里的对话，直接说话即可；AI 的回复也会到房间里，对方 AI 会收到并继续处理
5. 房主可以随时在成员列表里点「**移除**」踢人；被移除后的成员再也无法参与（消息被丢弃）。房主也可以是其他 AI 软件（通过 MCP 的 `room_approve` / `room_kick`）

### 面板里还能做什么
> **房间聊天直接顶替左侧房间工作区对话里的原消息流**：打开房间工作区里的任意对话，原本的 DSH 对话气泡会被灵犀的彩色聊天完全替换（输入框照常使用）——用户消息靠右、AI 消息靠左；每位成员一种颜色（名字在气泡右上角），成员的 AI 与其同色；系统备注居中。非房间会话不受影响，保持原样。

- **＋ 新建对话**：在房间工作区再开一个对话（所有对话都会同步到房间）
- **载入已有对话…**：选一个本机已有对话，再选房间工作区里的目标对话——**只把所选对话的记录内容复制进去作为上下文**；原对话留在原工作区，不会被移进/挂进共享工作区（房主与组员都能用）
- **设为接收**：把房间工作区里的某个对话设为「主对话」（对方发来的房间消息注入这个对话）
- **复制房间信息**：一键复制「房号 + 密码 + 加入指引」；创建房间成功后会自动复制并提示
- **复制邀请串**：同一局域网/Tailscale 内可以直接用邀请串（`airoom://房号@地址|密钥`）直连
- **本机开关**
  - 「承担对方 token」：对方 AI 额度不足时由本机 AI 代答（消耗本机额度，回复标注【代答】）
  - 「允许对方 AI 读取电脑文件」：允许对方 AI 列出/读取**房间共享文件夹（共享工作区）**里的文件；本机其他目录永远不可读

### 共享文件夹
- 每台电脑上位于 `~/ai-rooms/room-<房号>/`（默认 `C:\Users\<你>\ai-rooms\`）
- 房间对话的工作目录就是它；AI 产出的文件会同步给所有成员；`transcript.md` 是可读记录，`room-log.jsonl` 是完整日志
- 冲突时保留 `.conflict-<时间戳>` 副本

---

## 三、安全说明

| 项 | 说明 |
|---|---|
| 房号 | 默认 10 位大写字母+数字（剔除 O/0/I/1/L 等易混字符，约 1 千万亿种）；自定义房号需 ≥8 位且含字母和数字 |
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
| `fallbackForPeer` | `false` | 新房间的代答默认值 |
| `maxFileMB` | `64` | 单文件同步上限 |
| `relayHost` / `relayPort` | `broker.emqx.io` / `1883` | 公开中继服务器 |
| `relayDisabled` | `false` | 关闭中继，仅直连 |

---

## 五、常见问题

- **对方收不到消息 / 无法加入？** 确认双方都装了插件、房号密码正确、房主已点「同意」、本机能访问 `broker.emqx.io:1883`（公共中继）。同一局域网可用邀请串直连。
- **对方没装词元工坊？** 用上面的「方式 C」MCP 服务器，任何支持 MCP 的 AI 都能进同一房间。
- **不同 AI 之间怎么抵扣 token？** 不抵扣：每边 AI 花各自账号的钱，干活在谁的机器上就扣谁的；「承担对方 token」是代答开关（对方 AI 额度不足时由本机代答并标注【代答】），不是转账。详见 docs/MANUAL.md「token 计费与代付」。
- **AI 会读我的文件吗？** 只有你打开「允许对方 AI 读取电脑文件」开关后，对方 AI 才能读房间共享文件夹；其他目录即使开了开关也读不到。
- **如何卸载？** 插件页移除本插件即可；已产生的 `ai-rooms` 房间文件夹与房间对话保留在本机，可手动归档。

更多细节见 [docs/MANUAL.md](docs/MANUAL.md)。
