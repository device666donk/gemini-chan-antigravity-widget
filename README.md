<div align="center">
  <img src="assets/logo.svg" width="84" height="84" alt="Gemini-chan Logo" />
  <h1>✦ Gemini 娘 · 反重力挂件（Gemini-chan Antigravity Widget）</h1>
  <p><strong>Google Antigravity 实时剩余额度监控 × 2.5D 动态骨骼桌宠 × 番茄钟专注伴学与编码战报</strong></p>
  <p>
    <img src="https://img.shields.io/badge/Platform-Windows%2010%2F11%20WPF-4285F4?style=flat-square" alt="Windows WPF" />
    <img src="https://img.shields.io/badge/Antigravity-Official%20Sidecar%20Plugin-9B72CB?style=flat-square" alt="Antigravity Plugin" />
    <img src="https://img.shields.io/badge/Expressions-100%20Full--Scene%20Poses-F472B6?style=flat-square" alt="100 Expressions" />
    <img src="https://img.shields.io/badge/Runtime-Zero%20Third--Party%20Deps-10B981?style=flat-square" alt="Zero Deps" />
    <img src="https://img.shields.io/badge/License-MIT-FBBF24?style=flat-square" alt="MIT License" />
  </p>
</div>

---

基于 **[Oberitx/hajimi-meme](https://github.com/Oberitx/hajimi-meme)** 的 48 张蓝紫猫耳·粉金异瞳哈基米贴纸风格深度扩展重构（共 **100 款全场景表情**），专为 **Google Antigravity（反重力）** 打造的**双形态 AI 陪伴与剩余额度驾驶舱**：

- **Windows 原生透明悬浮桌宠**（`.NET Framework 4.x WPF`，零第三方依赖，60fps 2.5D 动态骨骼 + 流光柔雾液态玻璃对话气泡 & 双行额度卡片 + 一键隐藏额度/精绘小猫头恢复开关）
- **Antigravity 官方二次元可爱风侧边栏控制台**（GitHub 粉彩磨砂 Bento 风格 `Sidecar UI` + `hooks.json` Agent 生命周期联动 + 零依赖 `MCP Server` + `Skill`）
- **零 `app.asar` 侵入、更新不消失**：全部代码驻留官方插件隔离目录，用户设置、好感度、7 天曲线与战报独立持久化。

---

## 界面预览

<div align="center">
  <img src="docs/preview-desktop-widget.png" width="760" alt="Windows 桌面悬浮挂件实拍效果" />
  <br />
  <sub><strong>✨ Windows 原生透明悬浮桌宠实拍</strong>：左侧为流光柔雾液态玻璃对话气泡 + 2.5D 灵动表情 + 同风格双窗口额度卡片；右侧为一键隐藏额度后的极简桌宠态（点击右下角精绘 Gemini 小猫头即可恢复）</sub>
</div>

<br />

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/preview-overview.png" alt="总览驾驶舱" /><br />
      <sub><strong>✦ 二次元可爱风总览驾驶舱</strong>：粉彩柔雾 Bento 玻璃卡片、2.5D 骨骼、流光曲尾气泡、双环额度、燃速预测与交互趋势图</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/preview-focus.png" alt="番茄钟专注与编码战报" /><br />
      <sub><strong>🍅 专注与战报</strong>：番茄钟伴学、喝水/伸懒腰健康提醒、今日编码 KPI 与实时任务流</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/preview-gallery.png" alt="100 款表情库与台词工坊" /><br />
      <sub><strong>🐱 100 款全场景表情库与工坊</strong>：表情检索、星标收藏、锁定表情与自定义台词包</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/preview-settings.png" alt="挂件与扫描管理设置弹窗" /><br />
      <sub><strong>⚙ 设置与扫描管理</strong>：4 套萌系/暗夜主题皮肤、轮询间隔、悬浮窗外观、预警音效、连接诊断与存档备份</sub>
    </td>
  </tr>
</table>

<p align="center">
  <a href="docs/gemini-chan-promo-white.mp4"><strong>🎬 观看 1080p 60fps 完整功能演示视频（2.5D / 2D 双模式 · 隐藏额度猫头开关 · 含 BGM）</strong></a>
</p>

---

## 核心特性

### 1. 📊 实时反重力剩余额度监控 & 燃速预测
- **多源优雅降级**：作为 Antigravity Sidecar 运行时，直接通过官方注入的 `ANTIGRAVITY_LS_ADDRESS` / `ANTIGRAVITY_CSRF_TOKEN` 调用 `RetrieveUserQuotaSummary` 与 `GetUserStatus`；脱离 Antigravity 独立运行时自动回退至官方 `agy -p "/usage" --output-format json`（零 Token 消耗），离线时展示上次有效快照。
- **双核心窗口 + 分项去重**：桌面悬浮窗与侧边栏均默认高亮 **5 小时滑动窗口** 与 **每周总配额**，并在下方去重展示 Claude/GPT 扩展池等分模型额度与精准重置倒计时。
- **燃速（Burn Rate）与续航预测**：自动计算近期消耗速率（`%/小时`），对比重置倒计时给出 `稳过重置` / `偏紧` / `⚠ 预计提前耗尽` 评估与今日累计消耗统计。
- **可交互 24 小时 / 7 天趋势图**：独立持久化 24h（4 分钟粒度）与 7d（30 分钟粒度）曲线，鼠标悬浮十字准星显示精确时间点与双线数值。
- **自定义预警与回血提醒**：支持分别设置 5 小时 / 每周额度预警线、额度重置回充 ≥80% 满血提醒，并内置 Web Audio API 合成的柔和星光提示音。

### 2. 🎭 2.5D 动态骨骼 × 100 款全场景表情 × 四大人设
- **共 100 款表情（48 哈基米经典 + 52 Gemini 娘全场景限定）**：覆盖编程、Git 合并、终端构建、云端部署、AI 思考、审码排查、情绪反应、美食饮料与日常陪伴；两端共享同一套矢量骨骼与姿态表，支持一键切换 **2.5D 动态骨骼 / 静态贴纸**。
- **四大人设 × 31 类语境触发器**：
  - **✦ 元气哈基米**：活泼粘人的紫毛异瞳猫娘，满脑子四角星和小饼干。
  - **♥ 傲娇 Gemini 娘**：嘴硬心软的大小姐猫娘，一边傲娇吐槽一边盯紧额度。
  - **🌙 温柔守护娘**：治愈安静的深夜陪伴猫娘，贴心提醒喝水护肝与休息。
  - **💻 赛博打工人**：懂 429、懂 OOM、懂切 Flash 省额度、更懂准点下班的资深码农猫娘。
- **智能不打扰机制**：桌面悬浮窗对话气泡采用 VPet/Live2D 风格——平常静默隐藏，仅在表情切换、工具状态变更或用户互动时柔顺弹出，按文案长度动态停留（可自定义秒数或常驻），鼠标悬停暂停计时、点击即收起。
- **表情收藏、锁定、喊话与台词工坊**：支持收藏常用表情、📌 锁定当前表情不被待机覆盖、快捷喊话同步到桌面气泡，以及自定义台词添加/试听/JSON 导入导出。

### 3. 🍅 番茄钟专注伴学、健康提醒 & 今日编码战报
- **内嵌番茄钟**：支持 `25/5 经典`、`45/10 深度`、`15/3 快冲` 及自定义时长与专注目标；运行期间 **WPF 桌面悬浮窗标题栏同步展示平滑每秒跳动的 `🍅 mm:ss` 徽章**；完成一轮专注自动奖励 **+4 羁绊经验** 并切入课间休息。
- **定时健康关怀**：可独立设置 **💧 喝水提醒** 与 **🧘 伸懒腰提醒** 周期，支持一键试听体验。
- **AI 实时任务活动流 & 今日编码战报**：联动 `GetAllCascadeTrajectories` 与 `hooks.json`（`PreToolUse` / `PostToolUse` / `Stop`），实时展示运行中的 Cascade 任务耗时与最近 20 条动态，自动统计今日 AI 协作时长、完成任务数、抓虫破障数、专注番茄数与 5 类工具分布，支持 **一键复制 Markdown 战报**。

- **一键隐藏额度 & 精绘小猫头恢复开关**：点击额度胶囊右上角隐藏图标即可收起额度面板，进入极简桌面陪伴模式并在表情右下角浮现一只精绘 Q 版 Gemini 星眸猫头，点击小猫头即可恢复额度展示并自动隐藏猫头（本地 + 后端双重持久化，重启不丢失）。

### 4. 🌸 4 套二次元可爱/暗夜主题皮肤 & 全能设置管理
- **4 套网页↔桌面同步主题**：`✦ 星光云梦`（默认蓝紫粉彩柔雾玻璃）、`🌸 樱花奶雾`（GitHub 樱花个人站风）、`🍀 极光薄荷`（清新薄荷苏打玻璃）、`🌑 深空曜石`（Catppuccin 暗夜玻璃），在侧边栏设置弹窗或桌面挂件右键菜单均可一键切换。
- **可调扫描与同步频率**：内置 `⚡ 灵敏` / `✦ 均衡` / `🌿 省电` 预设，支持精细调节额度扫描间隔（10–300s）、工作状态检测间隔（1–30s）、界面同步间隔（1–15s）、待机切换频率与连续编码护肝提醒阈值。
- **外观、诊断与全量备份**：实时同步桌面挂件缩放（65%–180%）、透明度（45%–100%）、置顶、气泡停留时长、全屏隐藏与归位；内置 **连接诊断面板**（RPC 协议/延迟/挂件心跳）与 **全量 JSON 存档导出/导入**（完整保留设置、羁绊等级、收藏、自定义台词、战报与历史曲线）。

### 5. 🛡️ 零 ASAR 侵入 · 抗更新持久化
- **零主程序修改**：全部文件安装在官方插件目录 `%USERPROFILE%\.gemini\config\plugins\gemini-chan-widget`，Antigravity 更新替换主程序时完全不受影响。
- **数据独立落盘**：配置、好感度、自定义台词、每日战报与 7 天曲线统一持久化在 `%LOCALAPPDATA%\GeminiChanWidget`。
- **Sidecar 端口热交接**：反重力重启更新期间桌面挂件自动保活重连；新版 Sidecar 启动后通过本地令牌（`/api/internal/handoff`）无缝接管 `127.0.0.1:47920` 并自动唤醒桌面挂件，也支持一键配置 Windows 开机自启。

---

## 快速上手

### 环境要求
- **操作系统**：Windows 10 / 11（桌面透明悬浮窗使用系统自带 `.NET Framework 4.x`，无需额外安装 .NET SDK）
- **Node.js**：v18+（运行 Sidecar / 本地 Hub / MCP / Hooks，零外部 npm 依赖）
- **Google Antigravity**（可选，脱离 Antigravity 也可独立运行桌面悬浮窗与浏览器控制台）

### 方式 A：一键安装为 Antigravity 官方插件（推荐）
1. 克隆本仓库：
   ```bash
   git clone https://github.com/device666donk/gemini-chan-antigravity-widget.git
   cd gemini-chan-antigravity-widget
   ```
2. 双击 **`install-plugin.bat`**，或在 PowerShell 运行：
   ```powershell
   powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\install.ps1
   ```
3. 在 Antigravity 的 **Customizations / Plugins** 页面启用 **Gemini 娘反重力挂件**（更新重装后请在插件页关闭再重新开启一次以加载最新 Sidecar 后端）。
4. 打开侧边栏 **Gemini 娘挂件** 面板，或点击顶部 **「✨ 桌面挂件」** 唤醒桌面悬浮桌宠。

### 方式 B：独立运行 Windows 悬浮桌宠
1. 直接双击根目录下的 **`start-widget.vbs`**（无黑框静默启动）。
2. 如需本地重新编译 `app/GeminiWidget.exe`：
   ```powershell
   powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\build.ps1
   ```
3. 浏览器打开 `http://127.0.0.1:47920` 即可访问完整 3-Tab Web 控制台。

### 卸载
双击 **`uninstall-plugin.bat`**，或运行：
```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\uninstall.ps1
# 如需同时清除 %LOCALAPPDATA%\GeminiChanWidget 下的本地数据，追加 -PurgeData
```

---

## 桌面悬浮挂件操作说明

| 操作 | 效果 |
| :--- | :--- |
| **左键轻点 Gemini 娘** | 摸摸头（弹簧 Q 弹回弹 + 四角星粒子 + 好感度 +2）；连戳 4 次触发红温/晕乎乎彩蛋 |
| **按住拖拽** | 自由移动位置（支持仅吸附在 Antigravity 窗口内，或切换全局桌面悬浮） |
| **左键点击额度胶囊** | 展开 / 收起全部额度桶详情与快捷互动按钮 |
| **点击卡片右上角隐藏按钮 / 右下角小猫头** | 一键隐藏额度卡片并浮现精绘 Gemini 小猫头；再次点击小猫头恢复额度并隐藏猫头 |
| **左键点击气泡** | 立即轻柔收起当前对话气泡（鼠标悬停气泡可暂停自动收起） |
| **鼠标滚轮** | 无级缩放挂件大小（`65% ~ 180%`） |
| **右键挂件 / 托盘图标** | 切换 4 套星空主题、四大人设、互动、预览额度、2.5D/贴纸切换、置顶、归位、打开控制台 |
| **左键点击托盘图标** | 一键显示 / 隐藏桌面挂件（图标实时显示当前剩余额度百分比） |

---

## MCP 工具列表（供 Antigravity Agent 调用）

插件内置零依赖 stdio MCP Server（`scripts/mcp-server.mjs`），在对话中可直接自然语言触发：

| 工具名 | 说明 |
| :--- | :--- |
| `gemini_widget_status` | 读取实时剩余额度、重置倒计时、燃速预测、番茄钟进度、当前发言与羁绊等级 |
| `gemini_widget_say` | 让桌面与侧边栏的 Gemini 娘立刻说出指定台词并切换 100 款表情之一 |
| `gemini_widget_interact` | 摸头 (`pet`) / 随机换脸 (`random_sticker`) / 投喂 (`feed`) / 许愿 (`wish`) / 换一句 (`next_quote`) 或切换人设 |
| `gemini_widget_launch` | 启动或唤醒 Windows 原生悬浮桌面挂件（`GeminiWidget.exe`） |

---

## 测试与验证

项目内置 40 项后端/原子事务持久化/状态机/WPF 桌面回归测试与 Chromium 100 动作 Web 实机校验：

```powershell
# 运行全部 40 项后端 + 原生 WPF 桌面实机回归测试
node .\tests\verify.mjs --desktop

# 运行 Chromium 无头浏览器 100 骨骼姿态 + 3-Tab + 设置/换肤交互校验
node .\tests\verify-web.mjs
```

---

## 目录架构

```text
gemini-chan-antigravity-widget/
├── plugin.json                   # Antigravity 官方插件清单
├── hooks.json                    # Agent 生命周期钩子（PreToolUse / PostToolUse / Stop 等）
├── mcp_config.json               # 零依赖 MCP 服务器配置
├── build.ps1 / start-widget.vbs  # .NET 4.x csc.exe 零依赖编译与静默启动器
├── install.ps1 / uninstall.ps1   # 一键安装与卸载脚本（含 .bat 快捷入口）
├── docs/                         # README 界面预览截图与 1080p 60fps 演示视频
├── assets/
│   ├── logo.svg                  # 可爱异瞳猫娘头 + 四角星矢量徽标
│   ├── gemini-cat-head.png       # 隐藏额度模式右下角精绘 Q 版星眸猫头贴纸
│   ├── gemini-rig.svg            # 共用的 2.5D 分层矢量骨骼与 100 表情道具库
│   ├── levitate-portrait.png     # 反重力浮空半身静态图
│   ├── stickers/                 # 100 张高清透明 PNG 贴纸（48 哈基米 + 52 全场景限定）
│   └── stickers-meta.json        # 100 表情语义分类与检索索引
├── data/
│   ├── rig-poses.json            # 100 个姿态参数、表情槽位与手部抓握点
│   └── personas.json             # 4 大 Gemini 娘人设 × 31 类情境台词库
├── scripts/
│   ├── quota-service.mjs         # 多源额度采集、24h/7d 历史曲线、燃速预测与连接诊断
│   ├── persona-engine.mjs        # 情绪状态机、防复读、表情锁定、自定义台词与好感度
│   ├── widget-store.mjs          # 原子写入与多文件事务回滚持久化存储
│   ├── hook-bridge.mjs           # Antigravity hooks 轻量转发桥
│   └── mcp-server.mjs            # 零依赖 JSON-RPC stdio MCP 工具服务
├── sidecars/gemini-widget/
│   ├── sidecar.json              # Antigravity AUX_PANE Sidecar 配置
│   ├── server.mjs                # Sidecar + 127.0.0.1:47920 双模数据中心（含番茄钟/战报/备份/防缓存）
│   ├── gemini-rig-25d.js         # 原生 SVG + requestAnimationFrame 2.5D 骨骼引擎
│   └── index.html                # 二次元可爱粉彩 Bento 3-Tab 控制台、设置弹窗与 100 表情工坊
├── skills/gemini-chan-widget/
│   └── SKILL.md                  # Antigravity Agent 使用技能说明
├── app/
│   ├── GeminiRig25D.cs           # WPF 矢量绘制与 2.5D 骨骼物理
│   ├── ThemeAndVisuals.cs        # 4 套液态玻璃主题画刷、一体曲尾气泡与动态托盘图标
│   ├── AntigravityWindowTracker.cs # Antigravity 宿主窗口吸附追踪器
│   ├── Program.cs / Models.cs / WidgetWindow.cs
│   └── GeminiWidget.exe          # 预编译原生 Windows WPF 悬浮挂件
└── tests/
    ├── verify.mjs                # 主验证入口（清单、资源、状态机、热交接与桌面验收）
    ├── verify-backend.mjs        # 深度后端回归（降级、历史、燃速、番茄钟、战报、备份）
    ├── check-window.ps1          # WPF 离屏/实机窗口与气泡自动化测试
    ├── verify-web.mjs            # Chromium 100 姿态 + 3-Tab + 设置/皮肤实机校验
    └── render-rig.ps1            # WPF 离屏批量导出 100 款 PNG 贴纸
```

---

## 致谢与许可

- **[Oberitx/hajimi-meme](https://github.com/Oberitx/hajimi-meme)**（MIT）：提供 48 张精美的哈基米无字贴纸风格灵感与分类参考。
- 灵感参考自社区开源项目 `CodexBar`、`antigravity-usage-meter`、`agy-usage-winwidget`、`VPet` 与 `OpenPets`。
- 本项目基于 **[MIT License](LICENSE)** 开源，欢迎 Star、Issue 与 PR！
