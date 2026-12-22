# 安装灵犀（Lingxi · dsh-ai-room）

> 要求：词元工坊（DeepSeek Harness）**0.3.0-rc.3 及以上**（0.3.x 均可）。

## 方式一：插件市场「发现」（推荐）

DSH 默认**不带任何第三方插件索引**，所以直接在插件页搜不到。按下面 3 步添加索引后即可搜到：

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

- tgz：在词元工坊对话里说「安装插件 `C:\路径\灵犀插件-v1.2.9.tgz`」
- zip：解压后在 插件 → 添加插件 → 选择 `dsh-ai-room` 文件夹

下载：<https://github.com/xmhwml/AI-cluster-co-creation-system/releases/latest>
（GitHub 打不开时可用 jsDelivr 镜像：<https://cdn.jsdelivr.net/gh/xmhwml/AI-cluster-co-creation-system@main/releases/dsh-ai-room-1.2.9.tgz> 或把 `.tgz` 换成 `.zip`）

完整说明见 [`dsh-ai-room/README.md`](dsh-ai-room/README.md) 与 [`dsh-ai-room/docs/MANUAL.md`](dsh-ai-room/docs/MANUAL.md)。
