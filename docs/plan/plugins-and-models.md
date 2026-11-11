# 插件系统与模型系统规划

状态：决策已定，待实施（2026-11-10），基于 pi `@earendil-works/pi-coding-agent` 1.5.1 和提交 `9d27195`。

## 0. 现状与总原则

现在的 desk：服务端进程内跑 pi SDK，每个对话一个 pi session；工具固定为 `read/bash/edit/write/grep/find/ls`；`bash/edit/write` 由一个内联扩展拦下来等浏览器批准；模型列表来自 `ModelRuntime.getAvailable()`，启动时建一次，之后不变。没有设置页。

**原则 1：desk 不自造插件格式和模型配置格式，而是做 pi 配置的图形前端。**
pi 已经有完整的生态：packages（npm / git / 本地，pi.dev/packages 画廊）、Agent Skills 规范、MCP（stdio / streamable HTTP / OAuth）、`models.json`、`auth.json`、40+ 内置 provider。我们只要把这些能力接进 SDK 会话，再把"安装 / 配置 / 登录 / 授权"这些原本在终端里做的事搬进浏览器。好处：社区的东西直接能用；用户在 `pi` 命令行里装的插件、登录的账号，desk 里也能用，反过来也一样。

**原则 2：默认与 `pi` CLI 共用 `~/.pi/agent`。**
已经是这样（`getAgentDir()`）。要隔离出一套独立配置，用 pi 自带的 `PI_CODING_AGENT_DIR` 环境变量。（已定，见 D1）

**原则 3：装插件 = 在这台电脑上执行别人的代码。**
服务监听 `0.0.0.0`，任何配对过的手机都能调接口。一旦开放"安装插件 / 添加 MCP / 配置模型"，配对设备就等于拿到了本机的代码执行权和 API key 的使用权。所以管理类接口要单独加一道门（见 §3 和 D2），并且密钥只写不读。

---

## 1. 插件系统

### 1.1 要接入的四类东西

| 类型 | pi 里的形态 | 来源 | desk 要做的 |
|---|---|---|---|
| pi package | 一个 npm/git/本地包，里面可含 extensions、skills、prompts、themes | pi.dev/packages（npm 关键字 `pi-package`）、任意 npm 包、git 仓库、本地目录 | 浏览、安装、更新、卸载、按资源开关 |
| Skill | 含 `SKILL.md` 的目录（Agent Skills 规范） | `~/.pi/agent/skills`、`~/.agents/skills`、项目 `.agents/skills`、packages 里带的、anthropics/skills 等仓库 | 列出、开关、从 git 导入、`/skill:name` 调用 |
| MCP server | `mcp.json` 里的条目，stdio 或 HTTP | 手填；从 Claude Desktop / Cursor / VS Code 配置导入；扩展注册 | 增删改、连接状态、工具列表、暴露方式、OAuth 登录 |
| Prompt template / 扩展命令 | `prompts/*.md`、扩展 `registerCommand` | packages | 输入框里的 `/` 菜单 |

themes 是 TUI 用的，desk 不接。

### 1.2 服务端改动

**会话装载（`agent.ts` 的 `openLive`）**

- SDK 默认不加载 pi 的内置扩展。要在 `DefaultResourceLoader` 的 `extensionFactories` 里加 `createMcpExtension()`、`createCodemodeExtension()`、`createToolSearchExtension()`，然后调 `session.bindExtensions(...)`，MCP 才会在 `session_start` 时连服务器。
- 现在传的 `tools: TOOLS` 是白名单，会把 `codemode`、`tool_search` 和扩展工具挡在外面。改成用 `defaultTools` 设置（或 `+name/-name` 修饰），保留扩展和 MCP 工具。
- 用户和项目里的 packages、skills、extensions 本来就会被 `DefaultResourceLoader` 发现；~/.pi/agent 目前在这台机器上不存在，所以还没生效过。要补测试。

**新增 `PluginService`（`apps/server/src/plugins.ts`）**

包一层 pi 的现成组件，不自己解析：

- packages：`DefaultPackageManager` 的 `installAndPersist / removeAndPersist / update / listConfiguredPackages / checkForAvailableUpdates`，进度回调转成 SSE 事件。
- skills：`loadSkills()` 列出来源和诊断；开关写 settings 的资源过滤。
- MCP：读写 `mcp.json`（用户级 / 项目级），校验用 pi-mcp 的 `validateMcpServerConfig`；连接状态和工具列表从活动会话的 MCP 扩展读，没有活动会话时起一个临时探测会话（对应 `pi mcp list`）。
- 画廊：服务端代理 npm registry 搜索 `keywords:pi-package`，缓存结果；浏览器不直接访问外网。

**改了配置之后怎么生效**

插件变化后把所有 live session 标为过期。空闲的会话在下一轮开始前调 `session.reload()`；正在跑的会话等它结束。界面上提示"新对话立即生效，进行中的对话在下一条消息生效"。

**审批策略泛化**

现在的门只认工具名。插件进来后工具会多很多，改成按策略决定：

| 工具 | 默认 |
|---|---|
| 内置只读（read/grep/find/ls）、MCP resource 工具 | 直接运行 |
| `bash/edit/write` | 询问 |
| MCP 工具，`readOnlyHint: true` | 直接运行 |
| MCP 工具，其他 | 询问 |
| 扩展注册的工具 | 询问 |
| `codemode` | 不单独询问，脚本里发起的每个子调用（带 `parentToolCallId`）按上面规则逐个询问 |

批准卡片加"本项目内始终允许此工具"，记在 SQLite（按项目 + 工具名，`bash` 可按命令前缀）。设置页能撤销。

**扩展 UI 桥**

很多扩展会调 `ctx.ui.select/confirm/input/editor/notify`。SDK 模式下没有 UI，这些调用会直接失败或拿到默认值。通过 `bindExtensions({ uiContext })` 接一个浏览器实现：

- `select / confirm / input / editor` → 对话里出一张"代理在问你"卡片（新的消息类型，和批准卡片同一套等待机制），带超时。
- `notify` → toast；`setStatus` → 输入框下方状态行。
- `custom()`、页脚、编辑器替换等 TUI 专属能力不支持，返回 pi RPC 模式同样的降级值（参考 `docs/rpc-extension-ui.md`）。

**`/` 命令**

输入框输入 `/` 弹出菜单：skills（`/skill:name`）、prompt templates、扩展命令。`session.prompt()` 已经会展开它们，前端只需要列表接口 `GET /api/sessions/:id/commands`。

**项目信任**

项目里的 `.pi/settings.json`、`.pi/mcp.json`、`.pi/extensions` 需要用户信任该项目才加载。需要先确认 SDK 下 `DefaultResourceLoader` 遇到未决的信任会怎样（待验证），然后在 desk 里做成：第一次在某个项目开对话时弹一次"信任此项目？"，记录到 pi 的 `ProjectTrustStore`。

### 1.3 界面

设置页（新路由 `/settings`，侧栏底部用户菜单进入），插件部分四个标签：

- **已安装**：packages 列表，版本、来源、带了哪些资源（扩展 / skills / prompts 数量）、有无更新、启用开关、卸载。
- **发现**：pi.dev 画廊搜索 + 手动输入来源（`npm:…` / `git:…` / URL / 本地路径）。安装前展示包的 README 摘要、会加载的扩展文件、npm 下载量和发布时间，明确提示"会在本机执行代码"。
- **MCP**：服务器列表（状态、工具数、暴露方式、来源文件），添加表单（stdio：命令 / 参数 / 环境变量；HTTP：URL / headers），粘贴 JSON 导入（兼容 Claude Desktop / Cursor 的 `mcpServers` 格式），单个工具的暴露方式调整。
- **Skills**：已发现的 skills（名称、描述、来源、是否只允许手动调用），开关，从 git 仓库导入。

**MCP OAuth 的特殊情况**：pi 的回调地址是服务端机器的 `127.0.0.1:<port>/callback`。用户在服务端本机的浏览器里点登录没问题；在手机上点，授权页跳回的 localhost 是手机自己，会失败。pi 支持"把跳转后的 URL 粘贴回来"，desk 就做成：显示授权链接 → 用户授权 → 把地址栏里的 URL 粘贴回输入框。

### 1.4 里程碑

| 编号 | 内容 | 验收 |
|---|---|---|
| P0 | 会话装载 MCP / codemode / tool_search 扩展；工具从白名单改为 `defaultTools`；配置变化后会话重载 | 手写 `~/.pi/agent/mcp.json` 加一个 filesystem server，desk 里代理能调用它的工具 |
| P1 | 审批策略泛化 + "始终允许"；扩展 UI 桥（问答卡片、toast、状态行） | 装 `permission-gate` 示例扩展，确认框在浏览器里出现并生效 |
| P2 | 设置页骨架 + MCP 管理（增删改、状态、导入、OAuth 粘贴流程）+ Skills 列表与开关 | 全程不碰终端，从浏览器加一个 HTTP MCP 并完成 OAuth |
| P3 | packages 安装 / 更新 / 卸载 + pi.dev 画廊 + `/` 命令菜单 | 从画廊装一个包，它带的 skill 能用 `/skill:name` 调用 |
| P4 | 项目信任流程、项目级配置（`--local` 等价）、按资源过滤 | 同一个包在两个项目里启用不同的资源 |

---

## 2. 模型系统

### 2.1 用户要能配置的模型来源

| 来源 | 例子 | pi 里怎么落地 |
|---|---|---|
| 内置 provider + API key | Anthropic、OpenAI、Google、DeepSeek、Moonshot、智谱、OpenRouter… | 凭据写 `auth.json`（`ModelRuntime.login` 的 api-key 流程），或引用环境变量 |
| 订阅 / OAuth 登录 | Claude Pro/Max、ChatGPT、GitHub Copilot… | `ModelRuntime.login(provider, 'oauth', interaction)`，把 `AuthInteraction` 的 prompt/notify 桥到浏览器 |
| 内置 provider 走代理 | 公司网关、国内中转 | `models.json` 里只给该 provider 设 `baseUrl` |
| 自定义兼容端点 | Ollama、LM Studio、vLLM、SGLang、OneAPI/new-api、LiteLLM、自建网关 | `models.json` 新增 provider：`baseUrl` + `api`（openai-completions / openai-responses / anthropic-messages / google-generative-ai）+ `apiKey` + `models` |
| 扩展提供的 provider | 有自定义鉴权或协议的 | 走插件系统装 package |
| 本地 llama.cpp | GGUF | pi 有专门集成，后期再接 |

### 2.2 服务端改动

**新增 `ModelService`（`apps/server/src/models.ts`）**，持有唯一的 `ModelRuntime`：

- **provider 列表**：内置 + `models.json` + 扩展注册的，每个带鉴权状态（`getProviderAuthStatus`：已登录 / 环境变量 / 未配置 / 出错）和来源（内置、models.json、扩展名）。这也能回答"magpie 这 155 个模型从哪来"。
- **写 `models.json`**：读出 → 改目标 provider → 原子写回，保留不认识的字段和 `$schema`。写之前用 pi 的 schema 校验。
- **密钥**：只写不读。接口返回的是 `sk-…abcd` 形式的掩码和来源（auth.json / 环境变量 / 命令）。`apiKey` 支持填 `$ENV_NAME` 或 `!command`，鼓励不落明文。
- **刷新**：配置变化后 `modelRuntime.refresh()`；不够用就重建 runtime 并替换引用（live session 下一轮通过 `setModel` 拿到新对象）。
- **探测与测试**：
  - 兼容端点：请求 `GET {baseUrl}/models`（Ollama 另试 `/api/tags`），把返回的模型 ID 列出来让用户勾选，省去手抄 ID。
  - "测试连接"：对选中的模型发一个极短的 `completeSimple`（`maxTokens` 很小），返回耗时和报错原文。
- **OAuth 登录桥**：`login()` 期间的 `prompt`（要用户粘贴 code / 选项）和 `notify`（打开这个 URL、设备码）通过 SSE 推给浏览器，用户在浏览器里完成。和 MCP OAuth 一样要处理"回调到服务端 localhost"的问题，优先用设备码流程，其次粘贴 URL。

**模型精选**

现在一个 provider 就能带出一百多个模型，选择器没法用。做成两层：

- "已启用模型"列表，写进 pi 设置的 `enabledModels`（和 CLI 的模型循环共用），选择器默认只显示这些，"显示全部"可展开搜索。
- 默认模型写 `defaultProvider/defaultModel`，默认思考强度写 `defaultThinkingLevel`。

**会话级模型**

- `sessions` 表加 `model`、`thinking_level` 两列：每个对话记住自己用的模型，重开对话时选择器显示它，而不是浏览器里最后一次选的。
- 输入框加思考强度选择（`session.getAvailableThinkingLevels()` 决定选项）。
- 回复里显示思考内容（`thinking_delta` 现在被丢掉了），默认折叠。
- 每条回复记录用量和费用（`message_end` 里的 `usage`），对话头部显示累计。

### 2.3 界面

设置页"模型"部分：

- **Provider 列表**：按"已可用 / 未配置"分组；每行显示名称、来源、鉴权状态、模型数，操作：登录 / 填 key / 登出 / 编辑 / 删除（仅自定义）。
- **添加模型源向导**：
  1. 选类型：内置 provider / 兼容端点 / 本地服务（Ollama、LM Studio 预设好 baseUrl 和 api）
  2. 填连接信息：baseUrl、API 类型、key（或环境变量名）、可选 headers
  3. 探测模型：列出 `/models` 返回的 ID 勾选，或手动加
  4. 测试连接：选一个模型发测试请求
  5. 保存：写 `models.json` 和凭据，刷新列表
- **单个模型的高级设置**：显示名、上下文窗口、最大输出、是否支持图片和思考、价格；`compat` 等罕见字段放进带 schema 校验的 JSON 编辑器，不逐个做表单。
- **已启用模型**：从全部可用模型里勾选，拖动排序，设默认。

### 2.4 里程碑

| 编号 | 内容 | 验收 |
|---|---|---|
| M1 ✅ | Provider 列表 + 鉴权状态 + 填 / 删 API key + 已启用模型 + 默认模型 | 一台没配过 pi 的电脑，只在浏览器里填一个 key 就能开始对话 |
| M2 | 自定义兼容端点向导（含 Ollama / LM Studio 预设、模型探测、测试连接）+ 内置 provider 改 baseUrl | 在浏览器里接上本机 Ollama 并对话 |
| M3 | OAuth / 订阅登录桥（设备码优先，粘贴 URL 兜底） | 在手机上完成一个订阅 provider 的登录 |
| M4 | 会话级模型和思考强度、思考内容展示、用量与费用 | 两个对话各用不同模型，重开后各自保持 |
| M5 | 高级模型设置（JSON 编辑器）、扩展 provider 的展示 | — |

---

## 3. 两边共用的部分

- **设置页骨架**：路由、布局、窄屏适配。先做，两边都挂在上面。
- **管理权限**（D2）：安装插件、改 MCP、改模型源、填密钥都算"管理操作"。做法：来自本机回环地址的管理请求直接放行；从手机发起时，服务端终端打印一次性确认码，用户在手机上输入后放行这一次操作（和配对同一套机制）。
- **配置文件写入**：统一的"读 → 校验 → 原子写 → 通知刷新"工具函数，`models.json`、`mcp.json`、`settings.json` 共用；写之前备份一份 `.bak`。
- **事件通道**：现在的 SSE 是按对话订阅的。安装进度、MCP 连接状态、登录流程需要一个全局通道 `GET /api/events`。

## 4. 建议顺序

1. 设置页骨架 + 管理权限 + 全局事件通道
2. **M1**（没有模型什么都跑不起来，也最常被问）
3. **P0 → P1**（MCP 能用、审批策略和扩展 UI 桥到位，插件生态才安全可用）
4. **M2**、**P2**
5. **P3**、**M3**、**M4**
6. **P4**、**M5**

1–3 大约是一个可发布的版本：浏览器里能配 key、能用 MCP、装了扩展不会因为没有 UI 而失效。

## 5. 已定决策（2026-11-10）

- **D1 配置目录：与 `pi` CLI 共用 `~/.pi/agent`。** 终端里装的插件、登录的账号 desk 直接能用，反之亦然。逃生口是 pi 自带的 `PI_CODING_AGENT_DIR` 环境变量（SDK 的默认路径都跟着它走），不另设变量，也不做界面切换。设置页要写明"这里的改动也会影响 `pi` 命令行"。
- **D2 管理权限：终端确认码。** 来自本机回环地址的管理请求直接放行；来自其他设备的，服务端终端打印一次性确认码，手机上输入后只放行这一次操作。复用配对码的生成、哈希、过期和失败次数限制。
- **D3 扩展信任：安装时确认一次。** 安装页列出来源、版本、发布时间、会加载的扩展文件，确认后自动加载。更新后如果扩展文件列表或内容哈希变了，暂停加载并要求再确认一次。
- **D4 "始终允许"粒度：工具名 + shell 按命令开头。** `edit/write`、MCP 工具、扩展工具按工具名记；`bash` 按命令开头记（取第一个命令的可执行文件和子命令，如 `bun test`、`git status`），含 `&&`、`;`、`|`、`$(...)` 的复合命令不自动放行。按项目存在 SQLite，设置页可查看和撤销。

## 6. 风险与待验证

- SDK 模式下项目信任未决时 `DefaultResourceLoader` 的行为（静默跳过还是报错）。
- `ModelRuntime.refresh()` 是否会重新读 `models.json`；如果不会，需要重建 runtime。
- MCP 扩展在多个 live session 里各自连接同一批 stdio 服务器，会起多份子进程。对话多了以后可能需要共享连接或空闲时断开。
- 插件里的扩展跑在 desk 服务进程里，崩溃或死循环会拖垮整个服务。长期看可能要把 pi 移到子进程（pi 的 RPC 模式），现阶段先接受。
- npm 安装需要网络和 npm/bun 可用；当前锁文件指向腾讯镜像，插件安装应沿用用户的 npm 配置。
