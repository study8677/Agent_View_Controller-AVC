<p align="center">
  <strong>🎉 本项目登上了 <a href="https://www.ruanyifeng.com/blog/2026/05/weekly-issue-397.html">阮一峰《科技爱好者周刊》第 397 期</a>，感谢推荐！🙏</strong>
</p>

<p align="center">
  <h1 align="center">👁️ AVC — Agent View Controller</h1>
  <p align="center">
    <strong>执行前先审阅 Agent 的计划</strong><br/>
    <em>输入 JSON，打开窗口审阅，返回修改后的 JSON</em>
  </p>
  <p align="center">
    <a href="./README.md">🇬🇧 English</a> · <strong>🇨🇳 中文</strong>
  </p>
  <p align="center">
    <sub><em>欢迎贡献更多 README 翻译 —— 详见 CONTRIBUTING。</em></sub>
  </p>
</p>

---

## 🚀 快速开始

AVC 把命令行里的计划或依赖图放进可编辑窗口。你可以调换顺序、改写步骤或跳过某一项。确认后，调用方从标准输出读回 JSON。AVC 本身不会执行这些步骤。

### 在 macOS 上试一次

Homebrew 的 [avc 配方](https://github.com/study8677/homebrew-tap/blob/main/Formula/avc.rb) 提供 Apple 芯片和 Intel 的 macOS 预编译包。下面的命令可以在任意目录运行，无需下载仓库。

```bash
brew install study8677/tap/avc
avc --version
avc demo            # 直接打开内置计划示例，无需标准输入
avc demo graph      # 直接打开内置依赖图示例
```

或者通过标准输入管道传入 JSON：

```bash
printf '%s\n' '{"view":"plan","title":"文档检查","lang":"zh","editable":true,"data":{"steps":[{"id":1,"label":"检查安装命令","status":"pending"},{"id":2,"label":"添加截图","status":"pending"}]}}' | avc --no-threshold
```

点击第二步的「跳过」，再点击「确认执行」。返回的 JSON 中，第二步会带有 `"skipped":true`。取消或关闭窗口会退出并返回状态码 `130`，没有结果输出。

**需要本人确认时，请保留 `--no-threshold`。** 默认模式下，估算值不超过 3000 token 的内容会原样输出并返回 `0`。仅凭默认模式的成功退出码，无法判断是否有人看过计划。

<p align="center">
  <img src="docs/avc-demo.gif" width="720" alt="AVC plan 与 graph 视图 30 秒交互演示" />
</p>

<p align="center">
  <img src="docs/plan-view-demo-cn.png" width="600" alt="AVC 可编辑的步骤列表" />
</p>

### 从源码构建（可选）

macOS 上需要 Go 1.25.6 或更新版本及 Xcode 命令行工具。

```bash
git clone https://github.com/study8677/Agent_View_Controller-AVC.git
cd Agent_View_Controller-AVC
CGO_ENABLED=1 go build -o avc .
./avc demo --print    # 只打印示例输入，不打开窗口
```

[可执行脚本](examples/review-plan.sh) 演示如何保留取消状态。用本地构建的版本试运行 `AVC_BIN=./avc ./examples/review-plan.sh`。其他安装方式见 [install.sh](install.sh)，该脚本会同时安装 Agent 技能，可能覆盖已有的同名文件。

## 📖 使用示例

### 示例 1：数据库迁移计划

```bash
echo '{
  "view": "plan",
  "title": "数据库迁移 v3 → v4",
  "editable": true,
  "data": {
    "steps": [
      {"id": 1, "label": "备份生产数据库", "status": "pending"},
      {"id": 2, "label": "在 staging 环境执行迁移脚本", "status": "pending"},
      {"id": 3, "label": "验证数据完整性", "status": "pending"},
      {"id": 4, "label": "切换 DNS 到维护页面", "status": "pending"},
      {"id": 5, "label": "执行生产环境迁移", "status": "pending"},
      {"id": 6, "label": "运行冒烟测试", "status": "pending"},
      {"id": 7, "label": "撤除维护页面", "status": "pending"}
    ]
  }
}' | avc --no-threshold
```

> 💡 人类可以：重排步骤顺序（比如把冒烟测试提前）、跳过已完成的备份、或者添加一个「在 Slack 通知团队」的新步骤。

### 示例 2：API 重构计划

```bash
echo '{
  "view": "plan",
  "title": "REST → GraphQL 迁移",
  "editable": true,
  "data": {
    "steps": [
      {"id": 1, "label": "搭建 Apollo GraphQL 服务", "status": "pending"},
      {"id": 2, "label": "定义 User/Post/Comment Schema", "status": "pending"},
      {"id": 3, "label": "实现 Resolver 对接现有服务层", "status": "pending"},
      {"id": 4, "label": "添加认证中间件", "status": "pending"},
      {"id": 5, "label": "配置 DataLoader 解决 N+1 问题", "status": "pending"},
      {"id": 6, "label": "编写集成测试", "status": "pending"},
      {"id": 7, "label": "部署并保留 REST 降级路由", "status": "pending"},
      {"id": 8, "label": "废弃 REST 端点", "status": "pending"}
    ]
  }
}' | avc --no-threshold
```

### 示例 3：捕获人类修改后的结果

```bash
# 在仓库目录中运行，需要 avc 和 jq
if RESULT=$(avc --no-threshold < examples/execution-plan.json); then
  echo "✅ 人类已批准："
  printf '%s\n' "$RESULT" | jq '.data.steps[] | select(.skipped != true) | .label'
  # Agent 只执行批准的、未跳过的步骤
else
  printf '审阅已停止（退出码 %s）\n' "$?" >&2
fi
```

### 更多示例

[示例目录](examples/README.md) 提供 9 个 JSON 文件，涵盖计划和依赖图两种视图。在仓库目录中运行以下命令。

```bash
avc --no-threshold < examples/incident-response.json
avc --no-threshold < examples/graph-microservices.json
```

## 📊 支持的视图

| 视图类型 | 描述 | 交互方式 | 状态 |
|---------|------|---------|------|
| `plan` | 执行计划 / 步骤列表 | 拖拽排序、编辑内容、跳过/删除、添加新步骤 | ✅ 可用 |
| `graph` | 架构拓扑图 / 依赖关系图 | 拖拽节点、连接/删除边、编辑标签、键盘操作 | ✅ 可用 |
| `diff` | 代码 Diff 审查 | 逐行 Accept/Reject | 🚧 计划中 |
| `table` | 数据表格 | 编辑单元格、排序 | 🚧 计划中 |

## 📐 JSON Schema

### 计划输入（`view: "plan"`）

```json
{
  "view": "plan",
  "title": "微服务重构计划",
  "lang": "zh",
  "editable": true,
  "token_count": 4500,
  "data": {
    "steps": [
      { "id": 1, "label": "拆分用户服务", "status": "pending" },
      { "id": 2, "label": "创建 API Gateway", "status": "pending" },
      { "id": 3, "label": "配置服务发现", "status": "pending" }
    ]
  },
  "actions": ["confirm", "cancel"]
}
```

### 依赖图输入（`view: "graph"`）

```json
{
  "view": "graph",
  "title": "最小微服务依赖图",
  "lang": "zh",
  "editable": true,
  "token_count": 4500,
  "data": {
    "nodes": [
      { "id": "gateway", "label": "API Gateway", "type": "gateway", "x": 800, "y": 120 },
      { "id": "auth", "label": "Auth Service", "type": "service", "x": 400, "y": 280 }
    ],
    "edges": [
      { "from": "gateway", "to": "auth", "label": "REST" }
    ]
  },
  "actions": ["confirm", "cancel"]
}
```

在 `data.edges` 中，`from` 和 `to` 引用 `data.nodes` 中节点的 `id`。完整图示例请参见 [`examples/graph-microservices.json`](examples/graph-microservices.json)。

> 说明：
> - `token_count` 是可选字段。如果省略，AVC 会根据 JSON 字节长度自动估算。
> - `lang` 是可选字段（默认 `"en"`），用于本地化 UI 文案 —— 完整支持的 7 种语言见下一节。

## 🌍 UI 语言

AVC 的 WebView UI（按钮、状态栏、提示）已翻译为 **7 种语言**。在 JSON 输入的顶层 `lang` 字段中设置即可：

| `lang` | 语言         | 确认按钮         | 取消按钮       | 状态：「pending」     |
|--------|-------------|----------------|---------------|---------------------|
| `en`   | English     | Confirm        | Cancel        | pending             |
| `zh`   | 中文         | 确认执行        | 取消           | 待执行               |
| `ja`   | 日本語       | 実行を確定      | キャンセル      | 保留中               |
| `ko`   | 한국어       | 실행 확인       | 취소          | 대기 중               |
| `es`   | Español     | Confirmar      | Cancelar      | pendiente           |
| `fr`   | Français    | Confirmer      | Annuler       | en attente          |
| `de`   | Deutsch     | Bestätigen     | Abbrechen     | ausstehend          |

示例 —— 把 UI 渲染为中文：

```json
{
  "view": "plan",
  "title": "重构用户认证模块",
  "lang": "zh",
  "editable": true,
  "data": {
    "steps": [
      { "id": 1, "label": "抽取认证中间件", "status": "pending" },
      { "id": 2, "label": "创建 JWT 服务", "status": "pending" },
      { "id": 3, "label": "更新路由处理器", "status": "pending" }
    ]
  }
}
```

> `lang` 字段默认为 `"en"`，仅影响 UI 文案（按钮、状态标签、提示），**不会**翻译步骤内容 —— `label` 文本请按你的目标读者使用对应语言。

## 🎚️ Token 阈值

AVC 内置**智能过滤机制**：仅当内容超过 token 阈值（默认：**3000 token**）时，才会弹出 WebView 窗口。短内容直接透传，不打断人类工作流。

### 工作原理

```
stdin JSON ──→ AVC 读取 ──→ 判断 token 数
                              │
                   ≤ 3K token │ > 3K token
                      ↓               ↓
               直接输出到 stdout    弹出 WebView
               （pass-through）     交互式审查
```

- 如果 JSON 包含 `token_count` 字段 → 使用该值
- 未提供或为零时，分别估算 ASCII 和多字节文本
- 如果 token 数 ≤ 阈值 → 透传模式（退出码 `0`，原始 JSON 输出到 stdout）

### CLI 参数

```bash
# 强制弹窗（跳过阈值判断）
echo '<json>' | avc --no-threshold

# 自定义阈值
echo '<json>' | avc --threshold=5000
```

### 在 JSON 中包含 Token 数（推荐）

为了精确控制，让 Agent 在 JSON 中传入 `token_count`：

```json
{
  "view": "plan",
  "title": "你的计划",
  "token_count": 4500,
  "data": { "steps": [...] }
}
```


## 🤖 与 AI Agent 集成

AVC 是 **Agent-agnostic（不绑定任何 Agent）** 的工具。任何能执行 shell 命令的 AI Agent 都能用它。

### ⭐ 方式一：安装为 Skill（推荐）

最简单的方式。使用内置命令将 `SKILL.md` 安装到你的 Agent skills 目录——全局生效，无需每个项目单独配置：

```bash
# 自动检测已安装的 Agent（~/.codex, ~/.claude, ~/.gemini, ~/.copilot）
avc install-skill

# 或显式指定 Agent
avc install-skill claude codex
```

安装后，Agent **自动知道**何时以及如何使用 AVC。无需额外配置。

### 方式二：真实 CLI 调用与项目级配置

完整集成说明见 [docs/agent-integrations.md](docs/agent-integrations.md)。

### 🔧 OpenAI Codex CLI

在项目根目录放入 `AGENTS.md`（本仓库已提供），或运行 `avc install-skill codex` 安装全局技能：

```bash
# 交互式 Codex 会话
codex "设计账单与 Webhook 微服务拓扑图（AVC graph JSON），通过 avc --no-threshold 管道让人类确认后再继续。"

# 可运行脚本示例（默认离线回放 graph-microservices.json；设置 RUN_CODEX=1 调用真实 codex exec）
./examples/codex-review.sh
```

> 说明：在 macOS 的 Codex 沙箱中打开原生 WKWebView 窗口需要访问 WindowServer，请在弹出授权时允许主机执行。

### 💬 Claude Code

安装技能（`avc install-skill claude`）或在项目 `CLAUDE.md` 中配置 AVC 规则，并在调用时放行 `Bash(avc *)`：

```bash
# 非交互式 Claude Code 调用并经由 AVC 审阅
claude -p \
  --allowedTools "Bash(avc *)" \
  "生成一个 4 步数据库迁移计划的 AVC JSON，通过 avc --no-threshold 管道审阅，并只汇总未跳过步骤；若退出码为 130 则中止。"

# 可运行脚本示例（默认离线回放 code-refactor.json；设置 RUN_CLAUDE=1 调用真实 claude -p）
./examples/claude-code-plan.sh
```

### 🖱️ Cursor（AI IDE）

在 Cursor 的终端中，AVC 作为标准 Unix 管道工具使用。在 `.cursorrules` 中配置：

```markdown
## 可视化计划

生成多步骤计划时，使用 `avc` 进行可视化人类审查：
1. 构造符合 view:"plan" schema 的 JSON
2. 运行: echo '<json>' | avc --no-threshold
3. 读取 stdout 获取人类批准的计划
4. 执行批准的步骤
```

### 🌐 通用模式

核心模式非常简单 —— **任何**能做到以下三点的工具都能使用 AVC：

1. 把 JSON 写入一个进程的 stdin
2. 读取该进程的 stdout
3. 等待进程退出

它就是一个 Unix 管道工具。

## 💎 设计哲学

```
┌──────────────────────────────────────────────────────────────┐
│                                                              │
│   Agent 是 CPU ── 负责高速思考、生成、执行                     │
│   AVC 是显示器 ── 负责将信息升维为视觉，供人类直觉判断           │
│                                                              │
│   暗线（机器的归机器）：Agent 在终端里高速处理 JSON/代码          │
│   明线（人类的归人类）：AVC 将复杂信息瞬间升维为可交互图形         │
│                                                              │
│   终端负责「动手的极速执行」                                    │
│   AVC 负责「动脑的极速降维」                                    │
│                                                              │
└──────────────────────────────────────────────────────────────┘
```

| 原则 | 说明 |
|------|------|
| **Agent 是 CPU，AVC 是显示器** | Agent 负责思考，AVC 负责展示 |
| **Agent-agnostic** | 不绑定任何 Agent，Codex / Claude / Gemini / Cursor 都能用 |
| **Unix 哲学** | stdin 进、stdout 出，可与任何管道工具组合 |
| **零依赖** | 单二进制，使用系统原生 WebView |
| **< 100ms 启动** | 原生二进制，无 Node.js / npm 开销 |

## 🏗️ 架构

```
        ┌──────────┐     stdin      ┌──────────┐     render     ┌──────────┐
        │ AI Agent │ ──── JSON ───→ │   AVC    │ ────────────→  │ WebView  │
        │ (Codex,  │                │ (3MB Go  │                │ (Native  │
        │  Claude, │ ←── JSON ────  │  Binary) │ ←── confirm ─  │  Window) │
        │  Cursor) │     stdout     └──────────┘     callback   └──────────┘
        └──────────┘                                              ↕ 人类
```

## 🛠️ 技术栈

- **Go** + [webview/webview_go](https://github.com/webview/webview_go) — 系统原生 WebView 绑定
- **Vanilla JS** — 通过 `go:embed` 嵌入，零前端依赖

## 🖥️ 平台支持

| 平台 | WebView 后端 | 状态 |
|------|------------|------|
| **macOS**   | WKWebView   | ✅ CI 持续验证 |
| **Linux**   | WebKitGTK   | ⚠ 理论支持，尚未验证。欢迎反馈结果。 |
| **Windows** | WebView2    | ⚠ 理论支持，尚未验证。欢迎反馈结果。 |

> 如果你在 Linux 或 Windows 上成功运行了 AVC，欢迎开 Issue / PR
> 帮我们把对应平台标为 ✅。

## 🗺️ 路线图

AVC 的愿景是成为所有 CLI Agent 的**通用视觉层**。Agent 产出的每一种结构化数据，都应该有对应的美观交互视图。

### Phase 1 — 基础 ✅

| 视图 | Agent 输出什么 | 人类看到什么 | 状态 |
|------|--------------|------------|------|
| `plan` | 步骤列表 + 状态 | 可拖拽排序的步骤卡片，支持编辑/跳过/删除 | ✅ 完成 |

### Phase 2 — 核心视图 🚧

| 视图 | Agent 输出什么 | 人类看到什么 |
|------|--------------|------------|
| `graph` | 节点 + 连线（服务、模块） | 交互式拓扑图 — 拖拽节点、编辑标签、增删连线 |
| `diff` | 文件路径 + 代码块 | 并排 Diff — 逐行 Accept / Reject / 编辑 |
| `table` | 行 + 列数据 | 可排序、可过滤、可编辑的数据表格 |

### Phase 3 — 丰富视觉内容 🔮

| 视图 | Agent 输出什么 | 人类看到什么 |
|------|--------------|------------|
| `tree` | 文件/目录结构 | 交互式文件树 — 重命名、移动、创建、删除 |
| `timeline` | 事件 + 时间戳 | 甘特图式时间线 — 拖拽调整排期 |
| `kanban` | 卡片 + 列 | 看板 — 在列之间拖拽卡片 |
| `form` | 字段 + 校验规则 | 多步向导表单 — 填写配置、选择选项 |
| `mindmap` | 层级化想法 | 可展开的思维导图 — 拖拽分支重组结构 |

### Phase 4 — 高级可视化 🌟

| 视图 | Agent 输出什么 | 人类看到什么 |
|------|--------------|------------|
| `metrics` | 数值 + 时序数据 | 实时仪表盘 — 图表、仪表、指标卡 |
| `flow` | 流水线阶段 + 条件 | CI/CD 流程图 — 重排阶段、切换开关 |
| `compare` | 多个方案 + 优劣分析 | 并排对比卡片 — 投票 & 排名 |
| `3d-graph` | 复杂依赖关系图 | 3D 力导向图 — 旋转、缩放、过滤 |

> **终极目标**：任何结构化 JSON → 一个 `| avc` → 瞬间获得视觉交互。不再阅读大段终端文字。

## 🤝 贡献

欢迎贡献！我们特别需要：

- **新视图类型** — 从上面路线图中选一个实现
- **UI 打磨** — 动画、主题、无障碍访问
- **平台验证** — Linux（WebKitGTK）和 Windows（WebView2）尚未验证；你的成功运行报告（或修复 PR）可以把 ⚠ 变成 ✅
- **Agent 集成示例** — 展示 AVC 如何与不同 Agent 配合

## 📄 License

Apache 2.0
