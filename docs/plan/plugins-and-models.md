# 插件系统与模型系统规划

状态：决策已定（2026-11-10），基于 pi `@earendil-works/pi-coding-agent` 1.5.1 和提交 `9d27195`。

2026-11-20 更新：设置页骨架、管理确认码、全局事件流、M1、输入框 `/` 命令菜单已完成；插件部分（P0–P4）还没开始。本次加入：按终端划分（原则 4、§1.5、D5）、Customize 页（§1.3）、现有审批的两处缺口（§1.2，P0 必须一起修）、MCP OAuth 以粘贴地址为主（D6）。

2026-12 更新：插件单位改为 Agent Plugins 1.1（skills + MCP + hooks 的跨客户端包），原 P3 的 Plugins 标签以它为主，pi package 降为高级入口。方案见 `agent-plugins.md`。

## 0. 现状与总原则

现在的 desk（2026-11-20）：服务端进程内跑 pi SDK，每个对话一个 pi session；工具是白名单 `TOOLS`（`read/bash/edit/write/grep/find/ls` 加上 desk 自己的消息、定时、后台任务工具）；`bash/edit/write` 和后台任务工具由内联扩展 `approvalGate` 拦下来等浏览器批准。已有设置页（General / Models / Background / Activity / Devices）、管理确认码、全局事件流。skills 和 prompt 模板已经由 `DefaultResourceLoader` 加载，输入框的 `/` 菜单能列出来（`GET /api/projects/:id/commands`）。MCP 还没接。已有中心 + 终端模式（见 `hub-and-terminals.md`）。

**原则 1：desk 不自造插件格式和模型配置格式，而是做 pi 配置的图形前端。**
pi 已经有完整的生态：packages（npm / git / 本地，pi.dev/packages 画廊）、Agent Skills 规范、MCP（stdio / streamable HTTP / OAuth）、`models.json`、`auth.json`、40+ 内置 provider。我们只要把这些能力接进 SDK 会话，再把"安装 / 配置 / 登录 / 授权"这些原本在终端里做的事搬进浏览器。好处：社区的东西直接能用；用户在 `pi` 命令行里装的插件、登录的账号，desk 里也能用，反过来也一样。

**原则 2：默认与 `pi` CLI 共用 `~/.pi/agent`。**
已经是这样（`getAgentDir()`）。要隔离出一套独立配置，用 pi 自带的 `PI_CODING_AGENT_DIR` 环境变量。（已定，见 D1）

**原则 3：装插件 = 在这台电脑上执行别人的代码。**
服务监听 `0.0.0.0`，任何配对过的手机都能调接口。一旦开放"安装插件 / 添加 MCP / 配置模型"，配对设备就等于拿到了本机的代码执行权和 API key 的使用权。所以管理类接口要单独加一道门（见 §3 和 D2），并且密钥只写不读。

**原则 4：插件配置跟着终端走。**
中心 + 终端模式下，MCP、skills、packages 配在哪台终端，就只有哪台终端能用。代理本来就跑在终端上，stdio MCP 也只能在那台机器上起进程。中心不存配置、不存密钥，只转发。（已定，见 §1.5 和 D5）

---

## 1. 插件系统

### 1.1 要接入的四类东西

| 类型 | pi 里的形态 | 来源 | desk 要做的 |
|---|---|---|---|
| pi package | 一个 npm/git/本地包，里面可含 extensions、skills、prompts、themes | pi.dev/packages（npm 关键字 `pi-package`）、任意 npm 包、git 仓库、本地目录 | 浏览、安装、更新、卸载、按资源开关 |
| Skill | 含 `SKILL.md` 的目录（Agent Skills 规范） | `~/.pi/agent/skills`、`~/.agents/skills`、项目 `.agents/skills`、packages 里带的、anthropics/skills 等仓库 | 列出、开关、从 git 导入、`/skill:name` 调用（加载和 `/skill:name` 已完成） |
| MCP server | `mcp.json` 里的条目，stdio 或 HTTP | 手填；从 Claude Desktop / Cursor / VS Code 配置导入；扩展注册 | 增删改、连接状态、工具列表、暴露方式、OAuth 登录 |
| Prompt template / 扩展命令 | `prompts/*.md`、扩展 `registerCommand` | packages | 输入框里的 `/` 菜单 |

themes 是 TUI 用的，desk 不接。

### 1.2 服务端改动

**会话装载（`agent.ts` 的 `openLive`）**

- SDK 默认不加载 pi 的内置扩展。要在 `DefaultResourceLoader` 的 `extensionFactories` 里加 `createMcpExtension()`、`createCodemodeExtension()`、`createToolSearchExtension()`，然后调 `session.bindExtensions(...)`，MCP 才会在 `session_start` 时连服务器。
  - MCP 工具默认的暴露方式是 `codemode`：不直接声明给模型，只能在 codemode 脚本里调用。所以 codemode 扩展必须一起装，否则这些工具谁都调不到。
  - `createMcpExtension({ openUrl })` 默认在服务端本机打开浏览器，要换成 desk 的实现：把授权链接推给发起操作的浏览器（D6）。
  - SSH 远程项目先不装 MCP 扩展（见 §1.5）。
- 现在传的 `tools: TOOLS` 是白名单，会把 `codemode`、`tool_search` 和扩展工具挡在外面。改成用 `defaultTools` 设置（或 `+name/-name` 修饰），保留扩展和 MCP 工具；desk 自己的消息、定时、后台任务工具必须仍然启用。
- 用户和项目里的 packages、skills、extensions 本来就会被 `DefaultResourceLoader` 发现。skills 已经在生效（`/` 菜单能列出 `/skill:name`），这一项只剩补测试。

**新增 `PluginService`（`apps/server/src/plugins.ts`）**

包一层 pi 的现成组件，不自己解析。这些接口都跑在终端（或单机 desk）上，写在 `/api/...` 下；前端用 `node()` 拼路径，到了中心上自动变成 `/api/terminals/<id>/...` 转发，中心不用改（§1.5）：

- packages：`DefaultPackageManager` 的 `installAndPersist / removeAndPersist / update / listConfiguredPackages / checkForAvailableUpdates`，进度回调转成 SSE 事件。
- skills：`loadSkills()` 列出来源和诊断；开关写 settings 的资源过滤。
- MCP：读写 `mcp.json`（用户级 / 项目级），校验用 pi-mcp 的 `validateMcpServerConfig`；连接状态和工具列表从活动会话的 MCP 扩展读，没有活动会话时起一个临时探测会话（对应 `pi mcp list`）。每个服务器返回：来源（用户 `mcp.json` / 项目 `mcp.json` / 扩展注册）、状态（已连接 / 连接中 / 需要登录 / 出错 / 已停用）、报错原文、工具数和 resource 数、暴露方式、各工具的 annotations（`readOnlyHint` 等）。密钥（`env`、`headers`）只写不读，返回掩码。
- MCP OAuth：登录、登出、重连。登录时把授权链接经事件推给浏览器，同时接收粘贴回来的跳转地址（D6）。
- 画廊：服务端代理 npm registry 搜索 `keywords:pi-package`，缓存结果；浏览器不直接访问外网。

**改了配置之后怎么生效**

插件变化后把所有 live session 标为过期。空闲的会话在下一轮开始前调 `session.reload()`；正在跑的会话等它结束。界面上提示"新对话立即生效，进行中的对话在下一条消息生效"。

**审批策略泛化**

现在的门只认工具名，而且有两处缺口，接 MCP 之前必须修（和 P0 放在同一批提交里）：

- `shouldAskApproval`（`permissions.ts`）只拦 `GATED_TOOLS`（`bash/edit/write` 和后台任务工具），**不认识的工具一律放行**。MCP 和扩展工具接进来后会不经询问直接运行。
- 后台唤醒（wake）回合用的是黑名单 `WAKE_BLOCKED_TOOLS`（`agent.ts`），MCP 工具不在里面，**无人值守时也能调用会写东西的 MCP 工具**。要改成白名单：只放行内置只读工具、desk 的消息工具、MCP resource 工具和 `readOnlyHint: true` 的 MCP 工具，其余全部拦下。

插件进来后工具会多很多，改成按策略决定。下表是 **Ask for approval** 档的行为；**Full access** 全放行；**Approve for me** 只对工作区内的普通修改、安全的校验命令和只读工具免询问，MCP 和扩展的其他工具照样询问（desk 判断不了它们是否安全）。`readOnlyHint` 等 annotations 从 `pi.getAllTools()` 读。

| 工具 | 默认 |
|---|---|
| 内置只读（read/grep/find/ls）、MCP resource 工具 | 直接运行 |
| `bash/edit/write` | 询问 |
| MCP 工具，`readOnlyHint: true` | 直接运行 |
| MCP 工具，其他 | 询问 |
| 扩展注册的工具 | 询问 |
| `codemode` | 不单独询问，脚本里发起的每个子调用（带 `parentToolCallId`）按上面规则逐个询问 |
| 不认识的工具（以上都不匹配） | 询问；wake 回合拦下 |

批准卡片加"本项目内始终允许此工具"，记在 SQLite（按项目 + 工具名，`bash` 可按命令前缀）。设置页能撤销。

**扩展 UI 桥**

很多扩展会调 `ctx.ui.select/confirm/input/editor/notify`。SDK 模式下没有 UI，这些调用会直接失败或拿到默认值。通过 `bindExtensions({ uiContext })` 接一个浏览器实现：

- `select / confirm / input / editor` → 对话里出一张"代理在问你"卡片（新的消息类型，和批准卡片同一套等待机制），带超时。
- `notify` → toast；`setStatus` → 输入框下方状态行。
- `custom()`、页脚、编辑器替换等 TUI 专属能力不支持，返回 pi RPC 模式同样的降级值（参考 `docs/rpc-extension-ui.md`）。

**`/` 命令**（已完成，提交 `4fffce6`）

输入框输入 `/` 弹出菜单：skills（`/skill:name`）、prompt templates。`session.prompt()` 会展开它们，列表接口是 `GET /api/projects/:id/commands`。还没列出扩展命令，等 P1 的扩展 UI 桥做完再加。

**项目信任**

项目里的 `.pi/settings.json`、`.pi/mcp.json`、`.pi/extensions` 需要用户信任该项目才加载。需要先确认 SDK 下 `DefaultResourceLoader` 遇到未决的信任会怎样（待验证），然后在 desk 里做成：第一次在某个项目开对话时弹一次"信任此项目？"，记录到 pi 的 `ProjectTrustStore`。

### 1.3 界面：Plugins 页

插件管理不放进设置页，单独做一个 **Plugins** 页（侧栏 New Chat、Code review 下面的现有入口），路由 `#/plugins/<tab>`，和对话在同一个框架里。理由：这些东西会经常看、经常处理（重新登录、重连），不是一次性的设置。

> 2026-12-01 决定：不另建 Customize 页。侧栏已经有 Plugins 入口，三个标签都放在这里；MCP 和 Skills 先做，扩展包（pi package）后做。对照 Lody 后确认：Lody 界面上只管理 MCP 和（只读的）Skills，远程装插件的能力被它自己撤掉了。

**页面结构**

- 顶部：当前终端的名字（中心模式）和一句范围说明“只对这台终端生效，也会影响它上面的 `pi` 命令行”；在侧栏切换终端时页面跟着切。终端离线时整页只显示“离线”。
- 搜索框：搜名称和描述。项目级的配置属于某一个项目，右上角可以切换当前项目（默认是正在看的对话所属项目）。
- 标签：**MCPs**、**Skills**（已做），**Plugins**（扩展包，P3）。Commands（prompt 模板）、Rules（AGENTS.md）以后再加，先不做。

**MCPs 标签**（已做）

- 分组：**Needs Attention**（需要登录、连接失败、配置错误）在最上面，然后是 **Connected**、**Off**。
- 每行：状态点、名称、来源标签（User / Project）、副标题（“2 tools”“Needs sign-in”“Disconnected; reconnects on the next call”或报错摘要）、右侧启用开关；右上角有 **Check**（让 pi 重新连一次）和 **New server**。
- 点开一行：配置文件路径、命令或 URL、工具怎么提供给模型（codemode / tool search / direct）、环境变量和 header 的**名字**（值不返回）、报错原文、工具列表、编辑、删除（要再点一次确认）。
- **New server**：stdio（命令 / 参数 / 环境变量）、HTTP（URL / headers），或粘贴 JSON（兼容 Claude Desktop / Cursor 的 `mcpServers`，也认 VS Code 的 `servers`）；选写入用户级还是当前项目。保存后立刻试连一次，状态直接显示在列表里。
- **还没做**：OAuth 登录按钮（现在显示 `pi mcp login <name>` 的提示）、按工具单独调暴露方式、需要更多字段的 OAuth 客户端配置。

**Skills 标签**（已做）

- 列表：名称、描述、来源标签（User / Project / Package）、是否只允许手动调用（Manual）、启用开关；加载出错的（重名、frontmatter 不对）放在最上面。
- 点开：渲染 `SKILL.md` 正文，显示目录位置。
- 开关写的是 pi 自己的资源过滤（`+skills/x/SKILL.md` / `-skills/x/SKILL.md`），包里的 skill 写进那个包的 `skills` 列表；和 `pi` 的 `/resources` 界面改的是同一处，命令行看到的结果一样。
- 只读：不新建、不编辑、不同步 skill 文件（和 Lody 一样，第一版不做）。
- 从 git 仓库导入（P3）。

**Plugins 标签**（P3）

- **已安装**：packages 列表，版本、来源、带了哪些资源（扩展 / skills / prompts 数量）、有无更新、启用开关、卸载。
- **发现**：pi.dev 画廊搜索 + 手动输入来源（`npm:…` / `git:…` / URL / 本地路径）。安装前展示包的 README 摘要、会加载的扩展文件、npm 下载量和发布时间，明确提示“会在这台终端上执行代码”。

增、删、改、开关、登录都算管理操作，走现有的确认码（D2）。只读的列表和详情不用。

**MCP OAuth**（D6，已做）：pi 的回调地址是终端自己的 `127.0.0.1:<port>/callback`。终端可能没有屏幕，也可能在另一台机器上；用户在手机或别的电脑上授权时，跳回的 localhost 是自己的设备，会失败。所以点 **Sign in** → 新标签页打开授权链接，原页面显示粘贴框 → 用户授权后把地址栏里的 URL 粘贴回来；浏览器恰好就在终端本机上时，回调自己完成，弹窗随即关闭。服务器详情里还有 **Sign out**（删掉 `mcp-auth.json` 里的那一份）。

### 1.4 里程碑

| 编号 | 内容 | 验收 |
|---|---|---|
| P0 ✅ | 会话装载 MCP / codemode / tool_search 扩展（`openUrl` 换成 desk 的实现，SSH 远程项目不装）；工具从白名单改为 `defaultTools`；**修审批的两处缺口**（不认识的工具默认询问、MCP 按 `readOnlyHint` 判断、wake 改白名单）；配置变化后会话重载 | 手写 `~/.pi/agent/mcp.json` 加一个 filesystem server，desk 里代理能调用它的工具；写类工具在 Ask 和 Approve for me 档都弹批准；wake 回合调不到写类 MCP 工具；都有测试 |
| P1 | "始终允许"（D4）；扩展 UI 桥（问答卡片、toast、状态行）；`/` 菜单加扩展命令 | 装 `permission-gate` 示例扩展，确认框在浏览器里出现并生效 |
| P2 ✅ | Plugins 页（侧栏入口、按终端、离线状态）+ MCPs 标签（增删改、开关、状态分组、工具列表与暴露方式、JSON 导入）+ Skills 标签（列表、开关、详情） | 在浏览器里加一个 MCP 并看到它的工具；开关一个 skill 之后 `/` 菜单里跟着变；切到另一台终端看不到这些 |
| P2b ✅ | MCP OAuth 登录（授权链接推给浏览器 + 粘贴跳转地址 + 本机回调）、登出、常用服务器清单 | 在浏览器里给一个 OAuth 服务器（Sentry）登录：点 Sign in，授权，粘贴地址，列表里变成已登录；`pi mcp list` 用同一份凭据连得上；都有测试 |
| P2c | 按工具单独调暴露方式（`toolExposure`）、MCP 服务器的逐个工具只读标记展示 | — |
| P3 | Plugins 标签：packages 安装 / 更新 / 卸载 + pi.dev 画廊；Skills 从 git 导入 | 从画廊装一个包，它带的 skill 能用 `/skill:name` 调用 |
| P4 | 项目信任流程、项目级配置（`--local` 等价）、按资源过滤；MCP 配置导出成 JSON（不含密钥）、在另一台终端导入 | 同一个包在两个项目里启用不同的资源 |

**P0 实施记录（2026-11-20）**

- `agent.ts`：三个内置扩展按 CLI 的方式装（`builtin: true`、`replaceable: true`），所以 settings 里的 `-builtin:mcp` 能关掉，装了 `pi-mcp-adapter` 这类扩展会替换内置的。工具改成 `+name` 修饰（`TOOLS`），追加在 pi 的 `defaultTools` 设置上。`session.bindExtensions()` 发出 `session_start`，MCP 在这里开始连接。
- 关闭会话前先发 `session_shutdown`：pi 的 `dispose()` 不通知扩展，不发的话 MCP 子进程会一直留着。
- `mcp.json`（用户级和项目级）的大小或修改时间变了，下一条消息开始前会重开会话。
- `openUrl` 暂时只把链接打印到控制台，P2 再把它推给浏览器。
- `permissions.ts`：`shouldAskApproval` 对不认识的工具默认询问；新增 `allowedInWake`（白名单）。
- **发现**：pi 的 MCP 扩展从 `getAgentDir()`（`PI_CODING_AGENT_DIR`）读 `mcp.json`、`mcp-auth.json` 和 `mcp.log`，不用资源加载器收到的 `agentDir`，`loadMcpConfig` 也没有导出。正式运行时两者是同一个目录（`index.ts` 用的就是 `getAgentDir()`）。测试里由 `test-preload.ts`（`bunfig.toml`）把 `PI_CODING_AGENT_DIR` 指到临时目录，所以测试不会读到开发者真实的 `~/.pi/agent`。
- 测试用一个真实的 stdio MCP 服务器（`fixtures/mcp-notes-server.ts`），写了五个集成测试：只读工具直接运行而写类工具等批准（Approve for me 档也一样）；codemode 脚本里的子调用逐个审批；wake 回合拦下写类工具；改了 `mcp.json` 后，下一条消息就能用上新服务器；SSH 远程对话不加载 MCP。另有三个审批规则的单元测试。

### 1.5 中心与终端

插件配置配在哪台终端，就只有哪台终端能用（D5）。单机 desk 可以看作只有自己一台终端，不用特殊处理。

| 东西 | 放在哪 | 谁能用 |
|---|---|---|
| 用户级 MCP（`mcp.json`）、OAuth 凭据（`mcp-auth.json`）、skills、packages | 终端的 `~/.pi/agent`、`~/.agents/skills` | 这台终端上的所有对话，以及它上面的 `pi` 命令行 |
| 项目级 MCP、skills | 终端上项目目录的 `.pi/`、`.agents/` | 这个项目里的对话（项目信任后，P4） |
| stdio MCP 子进程 | 终端本机 | — |
| 以上任何东西 | **不在中心** | — |

- **接口**：都写在终端的 `/api/...` 下，前端用 `node()` 拼路径。中心已经会把 `/api/terminals/:id/*` 转发给终端的 `/api/*`，不用改。
- **确认码**：打印在那台终端的控制台里（和现在加 API key 一样）。界面文案要写出终端名字；没有屏幕的终端建议开个人模式。
- **离线**：Customize 页显示“终端离线”。中心不缓存 MCP 列表，和对话一致。
- **SSH 远程项目**：stdio MCP 跑在终端上，不在远程主机上，文件系统类的 MCP 会碰到错的机器。P0 先不给远程项目装 MCP 扩展，对话里和 Customize 页都写明。
- **不做**：跨终端同步、中心级别的“全局 MCP”。要在多台终端上装同一组 MCP，用 P4 的导出 / 导入，密钥不跟着导出。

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

- **设置页骨架** ✅：路由、布局、窄屏适配。插件管理放在单独的 Plugins 页（§1.3），复用同一套布局。
- **管理权限**（D2）✅：安装插件、改 MCP、改模型源、填密钥都算"管理操作"。做法：来自本机回环地址的管理请求直接放行；从手机发起时，服务端终端打印一次性确认码，用户在手机上输入后放行这一次操作（和配对同一套机制）。已有个人模式（Trust paired devices）。
- **配置文件写入** ✅：统一的"读 → 校验 → 原子写 → 通知刷新"工具函数在 `apps/server/src/plugins/json-file.ts`，`mcp.json` 用它；写之前备份一份 `.bak`。`models.json` / `settings.json` 目前还是各自经 pi 的 `SettingsManager` / `ModelRuntime` 写。
- **事件通道** ✅：全局通道 `GET /api/events`（中心上是当前终端的）。新增 `plugins` 事件：MCP 或 skill 变了就广播，各标签重新读一次。

## 4. 建议顺序

1. ✅ 设置页骨架 + 管理权限 + 全局事件通道
2. ✅ **M1**
3. ✅ **P0**（MCP 能用，审批缺口一起修）
4. ✅ **P2**（Plugins 页：MCPs、Skills）
5. ✅ **P2b**（MCP OAuth、常用服务器清单）
6. **P1**、**M2**
7. **P3**、**M3**、**M4**
8. **P4**、**M5**

3–4 已经是一个可发布的版本：在浏览器里给任意一台终端配好 MCP 和 skills，代理能用，审批不会被绕过。

2026-12-01 决定，对照 Lody 之后：先 MCP 和 Skills，都放进 Plugins 标签页，之后再做扩展包。Lody 界面上只有 MCP（含它自选的一批官方服务器）和只读的 Skills，没有给用户的插件安装；它做过一版 DSH 插件管理界面又撤了，改成只能在本机终端敲命令。所以扩展包（P3）要收紧：只在本机浏览器上装，或者每次都要输确认码，不开个人模式的豁免。

## 5. 已定决策（D1–D4：2026-11-10；D5–D6：2026-11-20）

- **D1 配置目录：与 `pi` CLI 共用 `~/.pi/agent`。** 终端里装的插件、登录的账号 desk 直接能用，反之亦然。逃生口是 pi 自带的 `PI_CODING_AGENT_DIR` 环境变量（SDK 的默认路径都跟着它走），不另设变量，也不做界面切换。设置页要写明"这里的改动也会影响 `pi` 命令行"。
- **D2 管理权限：终端确认码。** 来自本机回环地址的管理请求直接放行；来自其他设备的，服务端终端打印一次性确认码，手机上输入后只放行这一次操作。复用配对码的生成、哈希、过期和失败次数限制。
- **D3 扩展信任：安装时确认一次。** 安装页列出来源、版本、发布时间、会加载的扩展文件，确认后自动加载。更新后如果扩展文件列表或内容哈希变了，暂停加载并要求再确认一次。
- **D4 "始终允许"粒度：工具名 + shell 按命令开头。** `edit/write`、MCP 工具、扩展工具按工具名记；`bash` 按命令开头记（取第一个命令的可执行文件和子命令，如 `bun test`、`git status`），含 `&&`、`;`、`|`、`$(...)` 的复合命令不自动放行。按项目存在 SQLite，设置页可查看和撤销。
- **D5 插件配置按终端划分。** MCP、skills、packages 配在哪台终端，就只有哪台终端能用；中心不存配置和密钥，只转发；Plugins 页跟着侧栏当前选中的终端走。不做跨终端同步，也不做中心级别的全局 MCP；以后用导出 / 导入（不含密钥）在终端之间搬配置。见 §1.5。
- **D6 MCP OAuth 以粘贴跳转地址为主。** 终端可能没有屏幕或在别处，不用 pi 默认的在服务端本机开浏览器；授权链接推给发起操作的浏览器，用户授权后粘贴跳转地址。本机回调仍然保留，浏览器恰好在终端本机时自动完成。

## 6. 风险与待验证

- SDK 模式下项目信任未决时 `DefaultResourceLoader` 的行为（静默跳过还是报错）。
- `ModelRuntime.refresh()` 是否会重新读 `models.json`；如果不会，需要重建 runtime。
- MCP 扩展在多个 live session 里各自连接同一批 stdio 服务器，会起多份子进程。对话多了以后可能需要共享连接或空闲时断开。
- 插件里的扩展跑在 desk 服务进程里，崩溃或死循环会拖垮整个服务。长期看可能要把 pi 移到子进程（pi 的 RPC 模式），现阶段先接受。
- 打开过的对话会一直留在内存里，而每个对话都各自起一套 stdio MCP 子进程。MCP 服务器多、对话多的时候进程数会上去。下一步可以让空闲一段时间的对话自动关闭（重开很便宜，上下文都在 transcript 里）。
- codemode 子调用在 desk 里各显示成一行工具记录，但它们不写进 pi 的 transcript（只记在父调用结果的 `nestedCalls` 里）。CLI 改动触发整份重建时，这些行会消失，只剩 `codemode` 那一行。
- npm 安装需要网络和 npm/bun 可用；当前锁文件指向腾讯镜像，插件安装应沿用用户的 npm 配置。
- 终端里的 SSH 远程项目：stdio MCP 只能在终端本机起进程，碰不到远程主机，项目里的 `.pi/mcp.json` 也不读（`resourceLoader` 用的是 `host.localDir`）。P0 先不给远程项目装 MCP 扩展，以后再考虑 HTTP 类 MCP 或在远程主机上起 stdio。
- OAuth 和探测这类耗时请求要经过中心转发（`/api/terminals/:id/*`），需要确认长时间等待和 SSE 推送在转发链路上不会超时。
- codemode 脚本发起的子调用会经过 `tool_call` 钩子（pi 文档写明 MCP 调用走同一条工具流水线），要用测试确认审批能逐个拦到。
- 没有屏幕的终端看不到确认码，只能在那台终端开个人模式，或者到它的控制台去看码。

## 7. P2 实施记录（2026-12-01）

**服务端**（`apps/server/src/plugins/`）

- `mcp.ts`：pi 只导出了 `createMcpExtension`，读配置、连接检查、读写 `mcp.json` 的函数都没导出。所以**连接检查跑子进程** `pi mcp list --json`（用这个包自带的 `dist/bundle/cli.js`，`PI_CODING_AGENT_DIR` 指到 desk 的 pi 目录），它返回的正是标签页要的：范围、来源文件、启用状态、暴露方式、状态、工具名、报错原文。结果缓存 15 秒（一个探针会把每个服务器都启一遍），文件一变或点 Check 就重跑。`mcp.json` 自己读写。
- **密钥**：`env` 和 `headers` 里的每个字面量都当作私密值，一律返回 `••••`；`${VAR}` 和 `!command` 原样返回。编辑时把 `••••` 原样发回来就保留库里那个值。不猜哪个字段名像密码——和 Lody 的做法一致。
- `skills.ts`：列表来自 `DefaultPackageManager.resolve()`（用户目录、`~/.agents/skills`、项目、包，同一次解析里带 `enabled`），名称和描述读每个 `SKILL.md` 的 frontmatter，诊断信息取自 `DefaultResourceLoader`（重名、frontmatter 不对）。开关写 pi 自己的过滤条目：`+skills/x/SKILL.md` / `-skills/x/SKILL.md`，包里的写进该包的 `skills` 列表；和 `pi` 的 `/resources` 改的是同一处，所以命令行看到的结果一样。
- `routes.ts`：`GET /api/plugins/mcp`、`PUT/PATCH/DELETE /api/plugins/mcp/:name`、`GET /api/plugins/skills`、`GET /api/plugins/skills/file`、`PATCH /api/plugins/skills`。读开放给已配对设备；写走 `admin.require`（本机直接放开，其他设备要那台终端的确认码）。
- `agent.ts`：会话重开的判据从"只有 `mcp.json`"扩到 `mcp.json`、`settings.json`（用户级和项目级）和四个 skills 目录。所以装包、开关 skill 之后，下一条消息就会重开会话。

**前端**（`apps/web/src/components/plugins/`）：`PluginsPage`（路由 `#/plugins/mcps|skills`，终端名、项目选择、搜索、离线状态）、`McpTab` + `McpForm`（分组、开关、详情、新建/编辑/删除、JSON 导入）、`SkillsTab`（开关、详情，渲染 `SKILL.md`）、`parts.tsx`（共用的小组件）。

**测试**：`apps/server/src/plugins/plugins.test.ts`，12 个用例，用真的 stdio 服务器（`fixtures/mcp-notes-server.ts`）和真的 `pi mcp list`：列表与掩码、新建与掩码回写、开关与删除保留其余字段、错误配置 400、跨设备要确认码（并验证码能用）、skill 列表覆盖三种来源、开关写出过滤条目且 `/` 菜单跟着变、项目级开关写项目文件、详情只读已加载的 skill、重名冲突上报、跨设备开关要确认码。

**已知缺口**：MCP OAuth 的登录按钮（现在只显示 `pi mcp login <name>` 的提示）；按工具单独调暴露方式；常用服务器清单（Lody 有一批内置的 HTTP 服务器，点一下就有）。

### 7.1 P2b 实施记录（2026-12-01）

**怎么做的**

pi 的 `signInMcpServer` 没有导出，但它是由 `@earendil-works/pi-mcp/oauth` 的公开函数拼起来的，所以 desk 用同一批函数、同一份客户端身份、同一个凭据文件重做了一遍（`apps/server/src/plugins/mcp-oauth.ts`）：

1. `listenForLoopbackSignIn`：在本机开 `127.0.0.1:<port>/callback`，和 `pi mcp login` 一样，所以在本机打开的浏览器不用粘贴；
2. `startMcpSignIn`：能刷新旧 token 就直接完成，否则返回授权链接；
3. 链接给发起操作的浏览器；用户授权后把地址栏粘回来（`responseFromRedirectUrl` 先校验），或者本机回调先到，谁先到算谁；
4. `completeMcpSignIn` 换 code、把 token 写进 `mcp-auth.json`。

客户端身份用的是 pi 自己的（`clientName: pi` + `https://pi.dev/oauth` 的 Client ID Metadata Document），所以同一个服务器上，desk 和 `pi` 看起来是同一个客户端——在一端做到一半的登录，另一端能接着做。

**文件里存了什么**：`mcp-auth.json` 的键是 `mcp__<name>|<url>`，值里是 discovery 结果、client registration、tokens。desk 没有自己解析它的语义，只是按 pi 的键格式读写，测试里用真的 `pi mcp list --json` 在同一目录上验证过：desk 登录完，命令行直接就是连上的。

**接口**

| 接口 | 说明 |
|---|---|
| `GET /api/plugins/mcp/catalog` | 常用服务器清单（`mcp-catalog.ts`，12 个 HTTP 服务器，逐个用 `initialize` 探过：谁现在要 OAuth、谁匿名可连） |
| `POST /api/plugins/mcp/:name/sign-in` | 开始登录。管理操作（存 token 等于存账号），走确认码；返回 `{ id, authorizationUrl, redirectUrl }`。还有登录在等时返回**同一个**，刷新页面或双击都能接着完成 |
| `POST /api/plugins/mcp/sign-in/:id/paste` | 粘贴地址栏 URL；先校验（origin、path、state、code），错了给一句人话，不算失败 |
| `GET /api/plugins/mcp/sign-in/:id` | 一次性的状态：`pending` / `done` / `failed` + 原因 |
| `GET /api/plugins/mcp/sign-in/:id/stream` | 同一个状态，SSE；服务里状态一变就推（`plugins` 事件），不轮询 |
| `DELETE /api/plugins/mcp/sign-in/:id` | 取消 |
| `DELETE /api/plugins/mcp/:name/credentials` | 登出，删 `mcp-auth.json` 的那一条。管理操作 |

**前端**：`McpSignIn.tsx`（开始 → 打开授权页 → 粘贴框 → 完成/失败），服务器详情里 `Sign in` / `Sign in again` / `Sign out`；`McpCatalog.tsx`（“New server”先打开常用清单，点 Add 就写进 `mcp.json`，也能切到空白表单）。

**测试**：`apps/server/src/plugins/sign-in.test.ts`，7 个用例，用一个真的 OAuth 服务器（`fixtures/oauth-mcp-server.ts`：保护资源元数据、动态注册、PKCE、token、401 的 `www-authenticate`）：粘贴地址完成并写进 `mcp-auth.json`、列表说已登录且响应里没有 token、登出删干净、取消、粘贴错的地址不算失败、stdio 和有固定 Authorization header 的服务器不能登录、重复点击返回同一个登录、desk 登录后 `pi mcp list` 连得上。

**已知缺口**

- 只支持 pi 的那套 OAuth：没有 `callbackUrl` 时走 loopback；要预注册 client、自定义 `authServerMetadataUrl` 的服务器读 `oauth` 配置块，但没有对应的表单字段（得手改 `mcp.json`）。
- `mcp-auth.json` 已加进会话重开的观察名单（`agent.ts`），所以登录完、下一轮开始前对话会重开，立刻用上新 token。
