---
name: gemini-chan-widget
description: 查看 Antigravity 剩余额度、与 Gemini 娘反重力挂件互动、切换人设发言、启动悬浮桌面挂件或打开侧边栏控制台。
---

# Gemini 娘反重力挂件 (Gemini-chan Antigravity Widget)

当用户想查看当前 Antigravity 剩余额度、让 Gemini 娘换表情/发言、摸头投喂、切换人设（元气哈基米 / 傲娇Gemini娘 / 温柔守护娘 / 赛博打工人）或启动桌面悬浮挂件时，请按以下步骤执行：

1. **查看实时额度与状态**：调用 MCP 工具 `gemini_widget_status`（如需最新采样传入 `{"refresh": true}`），以清晰简洁的中文汇报剩余额度百分比、重置倒计时和 Gemini 娘当前的吐槽/发言。
2. **互动与切换人设**：调用 `gemini_widget_interact`，传入 `action` (`pet` / `feed` / `wish` / `next_quote`) 或 `persona` (`energetic` / `tsundere` / `gentle` / `worker`)。
3. **指定表情与发言**：调用 `gemini_widget_say`，传入 `text` 与 100 张表情 ID（48 张哈基米 + 52 张 Gemini 娘全场景限定，例如 `working`、`git_merge`、`terminal_cmd`、`deploy_cloud`、`ai_brain`、`peek_code`、`crown_queen`、`sunglasses_cool`、`trophy_win`、`cake_party`、`drink_water`、`ramen_night`、`star_jar`、`starry_eyes`、`clap`、`gaming`、`nap_bubble`、`sparkle_tea`、`levitate`）。
4. **唤醒 Windows 悬浮桌宠**：调用 `gemini_widget_launch`。
5. **打开侧边栏控制台**：如果插件已启用运行，可以在回复中附带侧边栏快捷胶囊 `[Gemini 娘反重力挂件](sidecar://gemini-chan-widget/gemini-widget/)`。
