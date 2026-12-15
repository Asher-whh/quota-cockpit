# Quota Cockpit · 反重力额度与会话可视化看板

专为 **Google Antigravity App（桌面版）** 打造的原生 **MCP App UI 插件**，支持在**右侧辅助面板（Side Panel）**、**左侧栏全屏页（Sidebar Plugins）** 以及**对话流内联卡片（Inline Card）** 中实时可视化查看各模型组的额度剩余、秒级重置倒计时、消耗配速健康度、历史趋势曲线及本地会话空间占用。

## 核心功能

- **高精度双窗口环形仪表盘**：实时读取官方 `agy usage --json` 接口，精确到小数点后两位展示 **Gemini 模型组**与 **Claude / GPT 模型组**的 **5 小时滚动冲刺限额**及**每周基线总额**。
- **秒级动态重置倒计时**：每秒自动刷新的倒计时与本地重置时刻（如 `今日 15:47`），直观掌握满额恢复时间。
- **窗口消耗配速比（Burn-Rate Pace）**：自动对比「额度消耗百分比」与「时间窗口流逝百分比」，智能标记 `配速充裕` / `配速均衡` / `消耗偏快` / `额度预警`，并生成跨模型组省流切换建议。
- **本地额度变化趋势图**：后台持久化记录采样快照，自动绘制平滑的多模型组 SVG 历史趋势折线图。
- **本地会话与存储空间洞察**：统计 `~/.gemini/antigravity/brain` 与 `scratch` 下的会话数量、产物文件及磁盘占用明细。
- **与当前对话一键联动**：支持一键将实时额度快照作为上下文胶囊附加到输入框，或一键让 AI 根据当前剩余额度推荐模型搭配策略。
- **原生深浅色主题自适应**：基于官方 `@modelcontextprotocol/ext-apps` SDK 构建，自动跟随客户端深色 / 浅色主题切换。

## 环境要求

1. **Google Antigravity App**（`v2.34.0+`）
2. **Python 3.10+**（零第三方 Python 依赖，开箱即用）
3. **官方 Antigravity CLI (`agy` `v1.5.22+`)**（与桌面客户端自动共享登录态）：
   - Windows (PowerShell):
     ```powershell
     irm https://antigravity.google/cli/install.ps1 | iex
     ```
   - macOS / Linux:
     ```bash
     curl -fsSL https://antigravity.google/cli/install.sh | bash
     ```

## 安装方法

### 方式一：通过 `agy plugin` 命令安装（推荐）

克隆或下载本仓库后执行：

```bash
# 严格校验插件结构
agy plugin validate --strict ./quota-cockpit

# 安装到本地 Antigravity 客户端
agy plugin install ./quota-cockpit
```

### 方式二：手动放入全局插件目录

将 `quota-cockpit` 文件夹直接复制到：
- **Windows**: `%USERPROFILE%\.gemini\config\plugins\quota-cockpit`
- **macOS / Linux**: `~/.gemini/config/plugins/quota-cockpit`

## 使用入口

安装后无需复杂的命令行配置，可在 Antigravity 客户端中通过以下任意方式打开：

1. **右侧面板常驻（推荐）**：点击会话右上角 `Overview -> Plugins -> 额度与会话看板`（或右侧分栏顶部的 `+` 新建标签页），打开后右键标签页选择 **Pin Tab** 即可固定常驻。
2. **左侧栏全屏大屏**：点击左侧导航栏 **Plugins（或 Customizations）** 中的 **额度与会话看板**。
3. **对话内直接唤起**：输入 `/quota-cockpit`，或直接对 AI 说「打开额度与会话可视化看板」/「展示我的实时额度卡片」。

## 目录结构

```text
quota-cockpit/
├── plugin.json                     # Antigravity 插件清单
├── mcp_config.json                 # 本地 stdio MCP 服务配置
├── README.md                       # 使用与安装文档
├── assets/
│   ├── logo.svg                    # 插件图标
│   └── dashboard.html              # 单文件自包含 MCP App 前端视图
├── scripts/
│   ├── server.py                   # 纯 Python 零依赖 MCP App 服务端
│   └── ui_src/                     # 前端源码与 esbuild 打包脚本
│       ├── ui.js
│       ├── styles.css
│       └── build_ui.py
└── skills/
    └── quota-cockpit/
        └── SKILL.md                # /quota-cockpit 技能指令
```
