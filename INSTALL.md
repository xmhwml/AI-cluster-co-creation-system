# 安装灵犀（Lingxi · dsh-ai-room）

> 要求：词元工坊（DeepSeek Harness）**0.3.0-rc.3 及以上**（0.3.x 均可）。

## 最快：粘贴地址直接安装（不用下载，不用配置索引）

1. 词元工坊 → **插件** → **添加插件**
2. 粘贴这个地址并安装（插件压缩包直链，GitHub 打不开也能装）：
   `https://cdn.jsdelivr.net/gh/xmhwml/AI-cluster-co-creation-system@main/releases/dsh-ai-room-latest.tgz`
3. 安装完刷新页面（或重开会话）；左侧栏出现房门图标「**灵犀**」。

## 方式一：插件市场「发现」（推荐）

> **先说清楚**：DSH 0.3.0-rc.3 本身**不带任何第三方插件目录**——插件页搜索只搜「已安装」插件，「发现」只搜你添加过的索引源。所以严格说，任何第三方插件都不可能「开箱即被搜到」；只能让每个人一次性添加索引源。

**一键让朋友能搜到**：把仓库根目录的 `install-lingxi.cmd` 发给朋友双击（下载：<https://xmhwml.github.io/AI-cluster-co-creation-system/install-lingxi.cmd>，也可以把仓库根目录的这个文件直接发给他）；或让他在 PowerShell 里运行：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -Command "[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12; irm https://cdn.jsdelivr.net/gh/xmhwml/AI-cluster-co-creation-system@main/install-lingxi.ps1 -OutFile install-lingxi.ps1; .\install-lingxi.ps1"
```

脚本会自动打开「自定义插件索引」并写入本插件索引源。**重启词元工坊**后：插件 → 发现 → 搜 `dsh-ai-room` / `灵犀` → 安装。索引里的安装源是 jsDelivr 上的静态 npm registry，安装包直接从 jsDelivr 下载，**不需要访问 GitHub**。

**手动添加索引源**：

1. 词元工坊 → **插件** 页 → 找到「**实验性插件**」→ 打开「**自定义插件索引**」（英文：Custom plugin indexes）。页面顶部会出现「**发现**」（Discover）标签。
2. 切到「**发现**」→ 点「**添加索引源**」→ 源地址填下面任意一个：
   - 推荐（jsDelivr，国内通常可访问）：
     `https://cdn.jsdelivr.net/gh/xmhwml/AI-cluster-co-creation-system@main/dsh-ai-room/market/index.json`
   - GitHub Pages（可能被墙）：
     `https://xmhwml.github.io/AI-cluster-co-creation-system/dsh-ai-room/market/index.json`
   - 或直接填仓库地址：`https://github.com/xmhwml/AI-cluster-co-creation-system`（Index file path 留空，仓库根目录已有 `index.json`）
3. 点「添加」保存 → 在搜索框搜 **`dsh-ai-room`** 或「**灵犀**」→ 点「安装」→ 确认 → 刷新页面（或重开窗口）。

搜不到时：先点「刷新」，看索引源那一行有没有红色报错（`无法读取此索引` 一般是 GitHub Pages 被网络阻断，换 jsDelivr 地址即可）；确认「自定义插件索引」开关是打开的。

## 方式二：本地 tgz / zip 离线安装

- tgz：在词元工坊对话里说「安装插件 `C:\路径\灵犀插件-v1.11.20.tgz`」
- zip：解压后在 插件 → 添加插件 → 选择 `dsh-ai-room` 文件夹

下载：<https://github.com/xmhwml/AI-cluster-co-creation-system/releases/latest>
（GitHub 打不开时可用 jsDelivr 镜像：<https://cdn.jsdelivr.net/gh/xmhwml/AI-cluster-co-creation-system@main/releases/dsh-ai-room-1.11.20.tgz> 或把 `.tgz` 换成 `.zip`）

完整说明见 [`dsh-ai-room/README.md`](dsh-ai-room/README.md) 与 [`dsh-ai-room/docs/MANUAL.md`](dsh-ai-room/docs/MANUAL.md)。
