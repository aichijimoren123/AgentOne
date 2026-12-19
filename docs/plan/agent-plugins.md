# 用 Agent Plugins 1.1 做插件系统

状态：方案草稿（2026-12），§8 先按推荐默认做（见 `agent-plugins-impl.md` §0）。

**1.0.0 兼容（2026-12-19）**：1.1.0 相对 1.0.0 只有新增和放宽（manifest 多了 `displayName`、`privacyPolicyUrl`、`termsOfServiceUrl`；MCP 服务器多了 `extensions`，`cwd` 放宽；新增 hooks 组件），合法的 1.0.0 插件一定是合法的 1.1.0 插件。按规范 §5.2"客户端可以把明确认为兼容的版本映射到同一实现"，`spec.ts` 把 1.0.0 的 `plugin` / `mcp` schema 登记为兼容，用同一套 1.1 规则加载。`mcp.json` / `hooks.json` 的版本必须和 `plugin.json` 一致；1.0.0 没有 hooks，1.0.0 插件里的 `hooks.json` 按版本不匹配处理（忽略 hooks，报诊断，其余组件照常）。社区里 Cloudflare、Sentry、Microsoft、RevenueCat、Upwork、Vuetify、K-Dense 的插件都是 1.0.0，原样即可安装。实现方案：`agent-plugins-impl.md`。依据：[Agent Plugins 1.1.0 规范](https://agent-plugins.org)（2026-12-16 发布，带 portable hooks）、pi `@earendil-works/pi-coding-agent` 1.5.1（npm 上最新 1.10.0 也还不认 Agent Plugins）、`plugins-and-models.md` 的 P0–P2b。

## 0. 结论

把 **Agent Plugin** 定为 desk 的“插件”单位：一个目录，`plugin.json` + 可选的 `skills/`、`mcp.json`、`hooks.json`。同一个插件不改就能在 Codex、Copilot、Antigravity、Kiro 等客户端里用，社区写的插件 desk 也能直接装。

这和 `plugins-and-models.md` 的原则 1（不自造格式）一致：Agent Plugins 是开放标准，不是我们的格式。和原则 2（与 `pi` CLI 共用）有张力：pi 还不支持它，所以适配层要写成**一个不依赖 desk 的 pi 扩展**，desk 先内联加载；以后单独发成 pi package，`pi` 命令行装上同一个扩展就能看到同一批插件（§7 AP5）。

desk 已经有的 MCP、Skills、审批都不推倒：插件里的 skills 和 MCP 交给 pi 现成的机制，desk 只新增 hooks 运行时，以及“安装 / 开关 / 信任”这层。

### 0.1 参照的客户端

[兼容客户端列表](https://agent-plugins.org/compatible-clients)（2026-12）里和我们最像的两个：

| 客户端 | 支持 | 对我们的意义 |
|---|---|---|
| Cursor（现名 Grok Build，SpaceXSI） | Skills、MCP（含 legacy SSE）、Hooks；同时保留自己的插件格式（rules、agents、commands 只在自有格式里） | Desk 的对标：编码代理 + Customize 页 + 官方市场。我们只认标准格式，Cursor 自有格式的插件不支持（rules / agents / commands 不可移植） |
| Grok Bot（x.ai） | Skills、MCP（含 legacy SSE），**没有 Hooks** | Bots 的对标（`bot-model.md`）：长期存在的 Bot、定时与自动化。skill 按 Bot 单独启用 |

其他支持 Hooks 的：GitHub Copilot、ChatGPT & Codex、Kiro、Google Antigravity。只做 Skills + MCP 的也算兼容（VS Code、Hermes、OpenClaw、OpenHands、Devin 等），所以我们可以分步上：AP1 之后和 Grok Bot / VS Code 同档，AP2 之后和 Cursor / Codex 同档。

### 0.2 Desk 和 Bots 共用

`bot-model.md` 规定 Bots 和 Desk 共用 pi 运行时（MCP、skills、packages），但互不调用对方的业务代码。所以适配层（§6 的 `extension.ts`、`load.ts`、`hooks.ts`）放在两边之外的共用位置，不 import Desk 或 Bots 的任何东西；各自只在装扩展时传选项：

- **Desk**：按对话的审批档位解释 `allow`（§2.2），被拦的调用显示在对话里。
- **Bots**：按 Bot 选启用哪些插件（参照 Grok Bot 按 Bot 开 skill）；`allow` 按 Bot 的权限档位解释；Bot 被唤醒的回合和 Desk 的 wake 一样，`allow` 不能越过只读白名单；`Stop` 续跑计入 Bot 自己的回合预算。

## 1. 规范要点（只列和我们相关的）

- **包**：目录，`plugin.json` 必须有（`$schema` 选版本，`name` 小写字母数字 `-` `.`，1–64 字符），清单是封闭 schema：未知字段报告后忽略，其他违规整个插件拒绝。
- **固定位置**：`skills/<x>/SKILL.md`（只看一层）、`mcp.json`、`hooks.json`；三个文件的 `$schema` 版本必须一致，不一致只禁用那一类组件。
- **路径**：插件提供的文件解析后（含符号链接）必须留在插件根里；`./` 开头才算插件内路径。失败按最小范围处理（一个 handler、一个 server、一个 skill、一类组件）。
- **子进程**：`command` 是单个可执行名或 `./` 路径，不是 shell 字符串；`args`（MCP 还有 `env`、`cwd`）只展开 `${PLUGIN_ROOT}` / `${PLUGIN_DATA}`，**别的展开一律不做**；环境里必须给 `PLUGIN_ROOT`、`PLUGIN_DATA`（客户端管理、跨更新保留的数据目录）。
- **hooks**：5 个事件 `SessionStart`、`UserPromptSubmit`、`PreToolUse`、`PostToolUse`、`Stop`。每次调用起一个新进程，工作目录是插件根，stdin 写一个 JSON 后关闭；退出码 0 且 stdout 为空 = 无意见，0 且一个合法 JSON = 结果，其他都是失败（失败 = 无意见，客户端可以选择更严）。
- **tool profiles**：给 hook 一个跨客户端的工具视图：`mcp`、`shell`、`file.read`、`file.modify`、`web.fetch`、`web.search`。判断不了就不给，不能只凭工具名猜。
- **不管**：安装来源、市场、开关和更新体验、权限界面、信任策略、沙箱——都由客户端决定。

## 2. 映射到 pi 和 desk

pi 1.5.1 的扩展事件够用，不需要改 pi：

| 规范 | 接在哪 | 怎么做 |
|---|---|---|
| `skills/` | `resources_discover` 返回 `skillPaths` | 每个启用插件的 `skills/` 目录；`/skill:name`、Skills 标签、开关都沿用现有逻辑，来源标签显示 Plugin |
| `mcp.json` | `pi.registerMcpServer(name, config)` | 名字 `<plugin>-<server>`（`.` 换成 `_`）；`cwd` 缺省填插件根的绝对路径；`env` 里加 `PLUGIN_ROOT` / `PLUGIN_DATA`；`sse` 类型跳过并报告（pi 不支持）。`mcp.json` 里同名条目优先，这是 pi 的规则，保留 |
| `SessionStart` | `before_agent_start`，仅当会话里还没有任何消息 | 返回的 `additional_context` 作为一条 `display: false` 的 custom message 存进 transcript。重开对话不会再跑（规范：同一 `session_id` 的恢复不算新会话） |
| `UserPromptSubmit` | desk 收到用户消息、交给 pi 之前（空闲时的 `runTurn`、排队时的 `enqueue`） | 见 §2.1 |
| `PreToolUse` | `tool_call`，排在 `approvalGate` **之前** | 见 §2.2 |
| `PostToolUse` | `tool_result` | 把每条 `additional_context` 追加成结果末尾的一个 text 块（`<plugin_context plugin="x">…</plugin_context>`），模型在下一轮请求里看到。被拦下的调用不走 `tool_result`，和规范一致 |
| `Stop` | `agent_before_settle` | 任一 handler 返回 `continue`：追加一条 custom message（所有 reason），`continue: true`。连续续跑上限 3 次，超了在对话里提示“插件要求继续，已达上限”。`continuation_active` 由扩展自己记 |

`session_id` 用 desk 的 sessionId（同一对话恒定），`cwd` 用对话的工作目录。子代理目前没有，规范里子代理相关的条款暂不涉及。

### 2.1 UserPromptSubmit 为什么放在 desk 层

规范要求：被拒绝的请求要把 reason 告诉提交者，并且这条消息和同一次产生的 context **以后也不能自动送给模型**。desk 有自己的消息队列和气泡显示，在 pi 的 `input` 事件里拦已经晚了（气泡已经显示成“已发送”，排队的消息也已进了 desk 的队列）。所以：

- 收到消息先跑 handlers（有超时，期间气泡显示“插件检查中”）；
- 有 `deny`：气泡标成“被插件 X 拦下：reason”，不进 pi，不进队列；
- 通过：`additional_context` 随这条消息一起交给 pi。空闲时由 `before_agent_start` 作为隐藏 custom message 注入；排队 / steer 的消息把 context 作为隐藏块附在发给 pi 的文本后面，界面显示原文。
- wake 回合（后台事件）不跑：规范说内部产生的续跑不应触发。定时任务在 desk 里也走 wake（`wake/wake.ts` → `runWake`），同样不跑。

### 2.2 PreToolUse 与 desk 的审批怎么叠

- 所有 handler 并发跑；任一 `deny` → `block`（不 `terminate`，模型看到 reason，可以换做法），工具行标成 denied，显示“被插件 X 拦下：reason”。
- `allow` 只是“可以免掉 desk 的询问”，按审批档位解释：
  - **Ask for approval**：用户明确要求逐个确认，算规范里的“要求确认的客户端策略”，`allow` 不跳过询问（卡片上标一句“插件 X 认为可以放行”）。
  - **Approve for me**：`allow` 等同于 desk 的自动放行规则命中，不再询问。
  - **Full access**：本来就不问，没区别。
  - **wake 回合**：白名单是能力边界，`allow` 不能越过。
- codemode 脚本里的子调用（带 `parentToolCallId`）也走 `tool_call`，逐个跑 PreToolUse，和现在逐个审批一致。
- 规范要求 hook 看到的是“最终会执行的调用”。desk 自己的扩展不改 `input`；用户装的 pi 扩展可能改，所以 hooks 扩展要排在所有会改输入的扩展之后（加载顺序待验证，见 §9）。

### 2.3 tool profile 对照

| pi 工具 | profile | input | PostToolUse result |
|---|---|---|---|
| `bash` | `shell` | `{ command }` | `{ output, exit_code }`；拿不到退出码就整个不给 |
| `read` | `file.read` | `{ path }`（按会话 cwd 解析成绝对路径） | `{ content: [{type:'text'}|{type:'binary', media_type, data}] }`，失败为 `{ error }` |
| `edit` | `file.modify` | `{ operations: [{ kind: 'edit', path }] }` | `{}` / `{ error }` |
| `write` | `file.modify` | `{ operations: [{ kind: 'write', path }] }` | 同上 |
| `mcp__<server>__<tool>` | `mcp` | `{ name: 原始 MCP 工具名, arguments }` | 返回给模型的 `CallToolResult` |
| `codemode`、`grep`、`find`、`ls`、desk 的消息 / 定时 / 后台任务工具 | 不给 | — | — |

pi 没有内置 web fetch / search，`web.*` 暂时用不上；以后装了这类扩展，要它声明自己符合哪个 profile 才给。

## 3. hooks 运行时

- `spawn(command, args, { cwd: pluginRoot, shell: false })`；`./` 命令解析后做包含检查，裸命令走 PATH。
- 环境：继承 desk 进程的环境，去掉 desk 自己的敏感变量（管理确认码、GitHub token 之类），最后设 `PLUGIN_ROOT` / `PLUGIN_DATA`。
- 超时：`PreToolUse`、`UserPromptSubmit` 10 秒（挡着用户），其余 30 秒；stdout 上限 1 MB；stderr 照收但只进日志。超时、非 0、输出不合法 = 失败。
- 失败策略：按规范默认**放行**（无意见），但每次失败都记下来：Plugins 页显示“最近失败”，对话里的工具行带一个小警告。以后可按插件加“失败即拦”（`extensions` 里的 desk 命名空间，§4）。
- 每个插件有一个并发上限，避免一个 PreToolUse 很慢的插件在并行工具调用时起一堆进程。
- 日志：每次调用的事件名、插件、耗时、结果摘要写进 `~/.pi/agent/agent-plugins.log`，Activity 页可以看。

## 4. 安装、存储、信任

规范不管这些，desk 自己定：

| 东西 | 位置 |
|---|---|
| 用户级插件 | `~/.agents/plugins/<name>/`（和 `~/.agents/skills` 同一棵树，别的客户端也可能读） |
| 项目级插件 | `<project>/.agents/plugins/<name>/`，要项目信任后才加载（随 P4） |
| `PLUGIN_DATA` | `~/.agents/plugin-data/<name>/`，更新时保留，卸载时问是否删除 |
| 来源、版本、启用状态、内容哈希 | `~/.pi/agent/agent-plugins.json`（desk 和以后的 pi 扩展共用） |

- **来源**：第一版只做 git 仓库（可带子目录、tag / commit）和本机目录。市场、npm、zip 以后再说。
- **安装是管理操作**：走确认码（D2）。和 `plugins-and-models.md` 里对 pi package 的收紧一样，**hooks 等于每次工具调用都执行插件代码**：带 `hooks.json` 或 stdio MCP 的插件不吃个人模式的豁免，每次都要确认码或在本机浏览器操作。
- **安装前展示**：`displayName`、版本、作者、仓库、发布者的隐私政策 / 服务条款链接（标明是发布者的）、会加载的 skills、MCP 服务器（命令或 URL）、hooks（事件 + 命令 + 参数）。hooks 单独一块，写清楚“每次 X 时在这台终端执行”。
- **更新**（D3）：能运行的代码变了 → 暂停加载，要求再确认一次。哈希覆盖插件里除 `skills/`、`assets/`、`plugin.json` 和根目录文档（README、CHANGELOG、LICENSE、`*.md`）以外的所有文件，外加 hook / MCP 在命令、参数、环境里点名的插件文件（哪怕在 `skills/` 下）。只算 `./` 命令不够：`node ${PLUGIN_ROOT}/server.js` 这类写法、脚本再加载的邻居文件都会漏掉。只改 skills、文档、版本号的更新直接生效。
- **目录冲突**：`~/.agents/plugins/<name>` 已有一个不是这里装的目录（别的客户端或手放的）→ 409，不覆盖。
- **desk 扩展命名空间**：`extensions` 里我们自己的键用 `dev.agentdesk`（或我们控制的域名，待定），第一批只放 handler 级的 `failClosed: true`。别的命名空间按规范忽略、不校验。

## 5. 界面

Plugins 页现在的标签是 MCPs、Skills；原计划 P3 的 Plugins 标签（pi package）改成以 Agent Plugins 为主：

- **Plugins 标签**：已安装列表（图标——只认 `assets/icon.png`，SVG 用 `<img>` 渲染不执行脚本——、`displayName`、版本、带了几个 skill / MCP / hook、启用开关、有无更新、最近 hook 失败）。点开看组件清单、诊断（未知字段、被跳过的 handler / server / skill 和原因）、卸载。**Add plugin**：粘 git 地址或本机路径 → 预览（§4）→ 确认码 → 安装。
- **MCPs 标签**：插件带来的服务器显示来源 “Plugin: x”，只读（改要去插件里改），登录 / 登出照常可用。
- **Skills 标签**：插件带来的 skill 来源标签 Plugin，开关照常。
- pi package 降为“高级”入口，放到 Plugins 标签底部，不再是主路径。
- 对话里：被插件拦下的工具调用 / 消息显示插件名和 reason；`Stop` 续跑显示一行“插件 X 要求继续：reason”。

## 6. 代码结构

```
apps/server/src/agent-plugins/
  schema.ts        # 1.1.0 的三份 schema 本地内置（规范禁止加载时联网取 schema）
  load.ts          # 读目录 → 校验清单 → 发现组件 → 诊断列表；纯函数，不碰 pi
  paths.ts         # 包含检查、占位符展开
  hooks.ts         # 起进程、超时、解析结果、合并决策
  profiles.ts      # pi 工具调用 → tool_profile
  extension.ts     # pi 扩展：resources_discover / registerMcpServer / 五个事件；不 import desk 的任何东西
  store.ts         # agent-plugins.json、安装、更新、哈希
  routes.ts        # /api/plugins/agent-plugins…，走 admin.require
```

desk 和扩展之间只通过 `extension.ts` 的选项交互：`onAllow(toolCallId)`（给 `approvalGate` 看）、`onHookFailure`、`onDenied`。以后发成 pi package 时，这些选项换成 CLI 的默认实现（`ctx.ui.notify` 等）。

会话重开：`configFiles()` 加上 `agent-plugins.json`、`~/.agents/plugins`，和现在 skills 目录一样，下一条消息前重开。

## 7. 里程碑

| 编号 | 内容 | 验收 |
|---|---|---|
| AP0 ✅ | `load.ts` + `paths.ts`：清单 / mcp.json / hooks.json 校验、失败边界、路径包含、占位符 | 一组 fixture 插件覆盖规范附录 A 里加载相关的每一条；`bun test` 全过 |
| AP1 ✅ | 插件的 skills 和 MCP 接进会话；`agent-plugins.json` 手写即可启用 | 放一个带 stdio MCP 的插件进 `~/.agents/plugins`，对话里能调它的工具；`/skill:x` 能用；Skills / MCPs 标签显示来源 Plugin |
| AP2 ✅ | hooks：五个事件、tool profiles、与审批的叠加（§2.2）、失败记录 | 用规范文章里的 lint 例子：edit 之后 lint 结果进上下文；PreToolUse `deny` 拦下 `bash`；Ask 档下 `allow` 仍弹卡片、Approve for me 档不弹；wake 回合 `allow` 无效；Stop 续跑有上限 |
| AP3 ✅ | Plugins 标签：列表、详情、诊断、开关、从 git / 本机安装、卸载、更新与再确认 | 从 git 装一个公开的 Agent Plugin，三类组件都生效；更新后 hooks 变了会暂停并要求确认 |
| AP4 | 项目级插件（随 P4 项目信任）、`dev.agentdesk` 扩展（`failClosed`）、图标 | — |
| AP5 | `extension.ts` 发成 pi package，`pi` 命令行装上后读同一份 `agent-plugins.json` | 在 desk 装的插件，`pi` 里 hooks 和 skills 也生效 |

**实施记录（AP0–AP3）**：
- 核心与运行时落在 `apps/server/src/agent-plugins/`（`spec.ts` / `paths.ts` / `manifest.ts` / `mcp-config.ts` / `hooks-config.ts` / `load.ts` / `registry.ts` / `run-hook.ts` / `dispatch.ts` / `profiles.ts` / `monitor.ts` / `context-block.ts` / `extension.ts` / `install.ts`），不依赖 `chat/`、`agent/` 或 `bots/`。
- `apps/server/src/plugins/agent-plugins-routes.ts` 暴露列表、详情、SVG CSP 图标、预览、安装、更新、重审、启用开关与卸载接口；安装含 hooks/stdio MCP 及更新后批准均走 `admin.require(..., { strict: true })`。
- `apps/web/src/components/plugins/` 新增 `AgentPluginsTab.tsx`、`AgentPluginDetail.tsx`、`AddAgentPlugin.tsx` 与 `AgentPluginIcon.tsx`，支持桌面弹窗与手机端 `PhoneSheet` 分组页；对话视图展示 `UserPromptSubmit` 拦截提示、`allowedBy` 注释及 `PostToolUse` 插件反馈。

AP0–AP2 是一个可发布的版本：手放目录就能用，没有界面也能验证 hooks 的正确性。

## 8. 待拍板

1. **插件目录**：`~/.agents/plugins/` 还是放 `~/.pi/agent/plugins/`？前者和 `~/.agents/skills` 一致、可能被别的客户端共用；后者跟着 `PI_CODING_AGENT_DIR` 走，测试隔离更省事。
2. **`allow` 在 Ask 档是否生效**：方案是不生效（§2.2）。另一种是在审批设置里加一个“信任插件的放行”开关。
3. **hook 失败默认放行还是拦下**：规范默认放行，方案照办并给插件作者 `failClosed`。如果更想偏安全，可以改成“PreToolUse 失败 = 询问用户”。
4. **pi package 是否还做画廊**：方案把它降为高级入口；如果 Agent Plugins 生态起来了，P3 的 pi.dev 画廊可以不做。
5. **desk 的扩展命名空间**用哪个域名。
6. **Bots 的插件范围**：一个 Bot 只能用自己启用的插件（Grok Bot 的做法），还是默认继承这台终端上的全部插件？方案倾向前者：Bot 无人值守，插件越少越安全。

## 9. 风险与待验证

- **pi 会对 MCP 配置做额外展开**：`env` / `headers` 里的 `${VAR}` 和整值 `!command` 会被 pi 展开或执行，`command` / `args` / `cwd` 里的 `~/` 会被当成家目录。规范禁止这些，而且 `!command` 等于插件能在 header 里塞命令。第一版：转换时发现这类值就跳过该 server 并报告；同时看 pi 有没有转义写法，或给 pi 提 issue 要一个“不展开”的注册选项。
- 服务器名：pi 认为 `-` 和 `_` 相同，`<plugin>-<server>` 可能撞名，撞了就跳过后来的那个并报告。
- `tool_call` 的加载顺序：内联扩展和磁盘上的 pi 扩展谁先谁后，决定 PreToolUse 能否看到最终输入；要写测试确认。
- `bash` 的 `tool_result` 里能否拿到退出码（`details`），拿不到 PostToolUse 的 `shell` profile 只能不给。
- hooks 是同步挡在工具调用前的子进程，多个插件 × 并行工具调用会放大延迟；并发上限和超时要在真实插件上调。
- 中心 + 终端：插件按终端划分（D5），和 MCP 一样，中心不存不转存。
- SSH 远程项目（如果还在）：hooks 和 stdio MCP 都跑在终端本机，路径对不上远程主机，先不给远程项目加载插件。
- 规范还在快速演进（8 月 1.0、12 月 1.1）：`schema.ts` 按 `$schema` 分版本，1.0 的插件明确映射成兼容再接受。
