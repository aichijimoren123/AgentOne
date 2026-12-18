# Agent Plugins 实现方案

状态：实现方案（2026-12），配套设计文档 `agent-plugins.md`。基于提交 `0e81b87`、pi 1.5.1（仓库锁定版本）、Agent Plugins 1.1.0。

本文写到函数和测试一级，按 AP0 → AP3 的顺序，每一步一个 PR，`bun run check` 全过，用例只增不减（AGENTS.md）。AP4、AP5 只列要点。

## 0. 采用的默认决定

`agent-plugins.md` §8 还没拍板的，先按推荐做，改起来都只动一两处：

| # | 问题 | 先按 | 改动点 |
|---|---|---|---|
| 1 | 插件目录 | `~/.agents/plugins/`，测试里用 `AGENT_PLUGINS_DIR` 指到临时目录（和 `PI_CODING_AGENT_DIR` 一样在 `test-preload.ts` 设） | `paths.ts` 的 `pluginsHome()` |
| 2 | Ask 档下 `allow` | 不跳过询问，卡片上标注 | `permissions.ts` 一个分支 |
| 3 | hook 失败 | 无意见（放行），记录并显示 | `hooks.ts` 的合并函数 |
| 4 | pi package 画廊 | 不做，pi package 留高级入口 | 只影响 AP3 界面 |
| 5 | 扩展命名空间 | `dev.agentdesk`（占位，发版前定） | 一个常量 |
| 6 | Bots 的插件范围 | 每个 Bot 显式启用；Bots 还没开工，这里只把接口留好（`enabled` 由调用方传） | — |

另外更正设计文档里的一处：定时任务在 desk 里走的是 wake（`wake/wake.ts` → `agent.runWake`），属于内部产生的回合，**不跑** `UserPromptSubmit`。只有用户从输入框发的消息（`agent.startTurn`）跑。

## 1. 先做的验证（AP0 之前，已验证）

已用 `@earendil-works/pi-coding-agent` 1.5.1 实测并确认以下 7 条，后面的实现按结论走：

| 编号 | 结论 | 实现采用 |
|---|---|---|
| V1 | `resources_discover` 给单个 skill 目录或 `SKILL.md` 文件路径时，都只加载该 `SKILL.md`，不会递归加载 `references/nested/SKILL.md` | 直接返回每个 skill 的 `file`（`SKILL.md` 真实路径）或 `dir`，选返回 `file` 更精确 |
| V2 | `pi.registerMcpServer` 注册的 stdio 服务器，`cwd` 给绝对路径、`env` 带 `PLUGIN_ROOT` / `PLUGIN_DATA` 能正常启动并生效 | 直接传解析后的绝对 `cwd` 和包含 `PLUGIN_ROOT`、`PLUGIN_DATA` 的 `env` |
| V3 | **成立**：pi 会对 `registerMcpServer` 传入的 `env` 展开 `${VAR}` 并执行 `!command`（实测 `EXP` 被替换、`BANG` 执行了 `echo`） | §3.2 的拦截规则必须上：转换时遇到 `env`/`headers` 含 `${` 或以 `!` 开头、或 `args`/`cwd` 以 `~/` 开头就跳过该 server 并报告 |
| V4 | **不成立**：`pi mcp list` 不接受 `-e` 参数（`Usage: pi mcp list [--json]`），只读 `mcp.json` | MCPs 标签里插件服务器单独列：状态优先从活动会话的 MCP 扩展/工具读取，或用 `@earendil-works/pi-mcp` 的 `McpClient` 探测，没有活动会话且未探测时显示“下次对话时连接” |
| V5 | 已从 `resource-loader.js` 源码确认：内联扩展排在磁盘扩展之后，所以 `agentPluginsExtension` 的 `tool_call` 在所有磁盘扩展之后、在 `approvalGate` 之前 | 直接按此顺序挂在 `openLive` |
| V6 | 已从 `core/tools/bash.js` 源码确认：`bash` 成功或非 0 退出都带 `structuredContent.exit_code`；超时或中止直接抛错，不走正常结果 | `postProfile` 从 `structuredContent.exit_code` 取值，拿不到则不给 `shell` profile |
| V7 | 已验证：`pi.getAllTools()` 只有净化后的工具名和 `namespace.aliases = [server]`，没有原始 MCP 工具名；`tool_result` 的 `details` 里有 `{ server, tool }` | 见 §5.3 的缓存 + 反算策略 |

## 2. 文件清单

```
apps/server/src/agent-plugins/          # Desk 和以后的 Bots 共用；不 import chat/、agent/、bots/
  spec.ts            # 版本常量、事件名、profile 名、限制值
  paths.ts           # pluginsHome / dataDirOf、containment、占位符展开、可执行文件解析
  manifest.ts        # plugin.json 校验
  mcp-config.ts      # mcp.json 校验 + 转成 pi 的 McpServerConfig
  hooks-config.ts    # hooks.json 校验
  load.ts            # loadPlugin(dir) → LoadedPlugin（组合上面三个 + skills 发现）
  registry.ts        # agent-plugins.json 读写；列出已安装、启用的插件
  run-hook.ts        # 起一个 handler 进程、收结果
  dispatch.ts        # 一个事件 → 所有 handler 并发跑 → 合并结果
  profiles.ts        # pi 的工具调用 / 结果 → tool_profile
  extension.ts       # pi 扩展工厂：skills、MCP、五个事件
  install.ts         # AP3：git / 本机目录安装、更新、哈希
  *.test.ts
  fixtures/          # 测试用插件目录（见 §3.4）
apps/server/src/plugins/agent-plugins-routes.ts   # AP3：HTTP 接口，挂在现有 plugins 路由旁边
apps/web/src/components/plugins/AgentPluginsTab.tsx 等                # AP3
```

## 3. AP0：加载与校验

纯函数，不碰 pi，不起进程。

### 3.1 类型（`load.ts` 导出）

```ts
type Diagnostic = {
  level: 'error' | 'warning'        // error = 这一部分没加载；warning = 报告后照常加载（未知字段等）
  scope: 'plugin' | 'skills' | 'mcp' | 'hooks'
  where?: string                    // 'mcpServers.foo'、'hooks.PreToolUse[1]'、'skills/bar'
  message: string
}

type PluginManifest = {
  name: string; displayName?: string; version?: string; description?: string
  author?: { name?: string; email?: string; url?: string }
  homepage?: string; repository?: string; license?: string
  privacyPolicyUrl?: string; termsOfServiceUrl?: string; keywords?: string[]
  extensions?: Record<string, Record<string, unknown>>
}

type PluginSkill = { name: string; dir: string; file: string }      // file = 真实路径的 SKILL.md

type PluginMcpServer =
  | { name: string; type: 'stdio'; command: string; args: string[]; env: Record<string, string>; cwd: string }
  | { name: string; type: 'streamable-http'; url: string; headers: Record<string, string> }
// 已展开占位符、已解析 command 与 cwd 的绝对路径

type HookEvent = 'SessionStart' | 'UserPromptSubmit' | 'PreToolUse' | 'PostToolUse' | 'Stop'
type HookHandler = { event: HookEvent; index: number; command: string; args: string[]; failClosed: boolean }
// command 已解析成绝对路径；args 已展开；failClosed 来自 extensions['dev.agentdesk']

type LoadedPlugin =
  | { ok: false; root: string; diagnostics: Diagnostic[] }           // 清单致命错误：整个插件不用
  | { ok: true; root: string; dataDir: string; specVersion: '1.1.0'
      manifest: PluginManifest; icon: string | null
      skills: PluginSkill[]; mcpServers: PluginMcpServer[]; hooks: HookHandler[]
      diagnostics: Diagnostic[] }

function loadPlugin(root: string, options: { dataDir: string }): LoadedPlugin
```

### 3.2 规则（逐条对应规范，测试名用条款号）

**`paths.ts`**

- `realRoot = realpathSync(root)`；`contained(realRoot, p)`：`realpathSync(p)` 后用 `relative()` 判断，不以 `..` 开头且不是绝对路径。文件不存在时对其父目录 `realpath` 再拼回去（`cwd` 指向尚未创建的 `${PLUGIN_DATA}/x` 时要用）。
- `expandPlaceholders(s, { root, data })`：只替换 `${PLUGIN_ROOT}`、`${PLUGIN_DATA}` 的精确出现，单次、不递归（用 `split/join` 或一次 `replace(/\$\{PLUGIN_(ROOT|DATA)\}/g)`，替换进来的文本不再扫）。其他 `${...}` 原样保留。
- `resolveCommand(token, realRoot)`：`./` 开头 → `join` 后做包含检查，必须是可执行的普通文件；不含 `/` → `Bun.which(token)`，找不到算无效（规范说裸命令走平台搜索）；其余形式（绝对路径、`../`、`foo/bar`）都无效。**`command` 不做占位符展开**。
- `pluginsHome()`：`process.env.AGENT_PLUGINS_DIR ?? ~/.agents/plugins`；`dataDirOf(name)`：`~/.agents/plugin-data/<name>`（跟着同一个环境变量的兄弟目录）。

**`manifest.ts`**（§5）

- 不是 JSON / 不是对象 / `plugin.json` 不存在或逃出根 → 致命。
- `$schema` 只认 `https://agent-plugins.org/schemas/1.1.0/plugin.schema.json`；1.0.0 先**不**映射，规范要求显式声明兼容，等读过 1.0 → 1.1 的差异再加。
- `name`：1–64，`^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$`，且不含 `--`、`..`。
- 每个已知字段按类型校验，类型错 → 致命；`author` 只允许三个字符串字段；`keywords` 字符串数组；`extensions` 对象且每个值是对象（不看内容）。
- 未知顶层字段 → warning，忽略。URL、semver、SPDX、email 都不校验格式（§5.4 明确禁止因此拒绝）。
- 图标：`assets/` 下名字正好是 `icon.<小写扩展名>` 的普通文件，优先 `icon.png`，其次 `icon.svg`、`icon.webp`；不合格就当没有，不报错。

**`mcp-config.ts`**（§7.2）

- 顶层：JSON 对象、`$schema` 是 1.1.0 的 mcp schema 且和清单同版本、有 `mcpServers` 对象、无其他字段；不满足 → 整个 MCP 组件 error。
- 每个 server 独立校验，失败只跳过它：
  - `type` 必须是 `stdio` / `streamable-http` / `sse`；字段集合是封闭的，多一个、或用了别的变体的字段就无效。
  - stdio：`command` 用 `resolveCommand`；`args` 字符串数组；`env` 字符串到字符串，不得有 `PLUGIN_ROOT` / `PLUGIN_DATA`；`cwd` 必须是 `./…`、`${PLUGIN_ROOT}[/…]`、`${PLUGIN_DATA}[/…]` 之一，展开后分别对插件根、数据目录做包含检查；缺省为插件根。
  - HTTP：`url` 绝对 http(s)，无 userinfo、无 fragment；非回环必须 https（回环 = `localhost` 或回环 IP 字面量）；`headers` 名字合法、大小写不同的重名算无效。**不展开任何东西**。
  - `sse`：校验通过后跳过，warning “pi 不支持 legacy SSE”。
  - `extensions` 必须是对象且值为对象，否则跳过该 server。
- 转成 pi 配置时的额外拦截（V3 成立的话）：展开后的 `env` 值、`headers` 值里有 `${`，或整值以 `!` 开头，或 `args` / `cwd` 以 `~/` 开头 → 跳过并报告“pi 会对这个值做规范不允许的展开”。
- pi 的服务器名：`<plugin>-<server>`，非 `[A-Za-z0-9_-]` 换成 `_`；和已注册的名字按 pi 的规则（`-`、`_` 视为相同）撞了 → 跳过后来的。

**`hooks-config.ts`**（§7.3.1–7.3.2）

- 顶层同上（`$schema`、同版本、`hooks` 对象、无其他字段）。
- 未知事件名、值不是非空数组 → 跳过该事件，报告。
- handler 封闭对象 `{ command, args?, extensions? }`；`command` 用 `resolveCommand`；`args` 展开占位符；`extensions` 结构错 → 跳过该 handler。
- `extensions['dev.agentdesk'].failClosed === true` → `failClosed`；该命名空间里其他键忽略（warning）。

**`load.ts`**

- 先清单；致命就返回 `ok: false`。
- `skills/`：存在但不是目录 → skills 组件 error。只看直接子目录里名为 `SKILL.md` 的普通文件（`lstat` 后 `realpath`，逃出根就跳过该 skill）；frontmatter 至少要有 `name`、`description`（Agent Skills 规范），不合格跳过并报告。复用 pi 的 frontmatter 解析（`skills.ts` 已在用的那个）。
- `mcp.json`、`hooks.json` 存在但不是普通文件 → 对应组件 error。
- 其他顶层目录（含扩展命名空间目录）一律不看。

### 3.3 `registry.ts`

```ts
// ~/.pi/agent/agent-plugins.json（getAgentDir()，测试里已被 test-preload 指到临时目录）
type RegistryFile = {
  version: 1
  plugins: Record<string, {                // 键 = manifest.name
    path: string                           // 插件根；AP3 前手写，指向 ~/.agents/plugins/<name>
    enabled: boolean
    disabledSkills?: string[]
    source?: { kind: 'git'; url: string; ref?: string; subdir?: string; commit: string } | { kind: 'local'; path: string }
    installedAt?: number
    approvedHash?: string                  // AP3：最近一次确认时 hooks/MCP 的哈希
  }>
}
function listEnabled(): { entry; plugin: LoadedPlugin }[]
```

用 `plugins/json-file.ts` 的原子写（带 `.bak`）。`listEnabled()` 每次重新 `loadPlugin`（插件小，不缓存；会话打开时调一次）。`approvedHash` 与当前哈希不一致的插件（AP3 起）不加载，诊断里写“更新后需要重新确认”。

### 3.4 测试（`load.test.ts`、`paths.test.ts`）

fixture 目录按用途建，测试里复制到临时目录再改（需要符号链接、权限的用例在测试里现造）：

- 清单：最小合法；完整字段；缺 `$schema`；错版本；名字非法（大写、首尾 `-`、`--`、`..`、65 字符）；未知字段只 warning；`author` 多字段致命；`extensions` 值不是对象致命；`plugin.json` 是指向根外的符号链接。
- skills：没有 `skills/` 不报错；`skills` 是文件 → 组件 error；嵌套的 `a/b/SKILL.md` 不发现；`SKILL.md` 符号链接到根外被跳过；frontmatter 缺 `description` 被跳过，兄弟照常。
- MCP：版本和清单不一致 → 组件 error；未知字段跳过该 server、兄弟照常；`../bin` 和 `bin`（不带 `./`）无效；`cwd: 'data'` 无效；`${PLUGIN_DATA}/x` 合法且解析到数据目录；`env.PLUGIN_ROOT` 无效；http 非回环 → 无效、`http://127.0.0.1` 合法；header 大小写重名无效；`sse` 跳过并 warning；`!cmd` / `${HOME}` 值被拦。
- hooks：未知事件跳过；空数组跳过；`command: './hooks/x'` 不可执行 → 跳过；`args` 里 `${PLUGIN_ROOT}/${PLUGIN_DATA}` 展开、`${PLUGIN_ROOTX}` 和 `${HOME}` 原样；替换进来的文本含 `${PLUGIN_DATA}` 不再展开（根目录名本身含这个串的用例）。
- registry：读写往返、坏 JSON 报错不崩、`disabledSkills` 生效。

预计 40 个左右的用例。

## 4. AP1：skills 和 MCP 接进会话

### 4.1 `extension.ts`

```ts
type AgentPluginsOptions = {
  sessionId: string                          // hook 的 session_id
  plugins: () => LoadedPluginOk[]            // 调用方决定启用哪些（Desk：registry 全部启用的；Bots：Bot 自己的）
  // AP2 起：
  hooks?: HookHost
}
export function agentPluginsExtension(options): (pi: ExtensionAPI) => void
```

- 工厂执行时（扩展加载阶段）：对每个插件的每个 `mcpServers` 调 `pi.registerMcpServer(piName, config)`。注册失败（pi 抛错）→ 记诊断，继续。pi 文档：加载期间注册的服务器和 `mcp.json` 的一起在 `session_start` 连接。
- `pi.on('resources_discover')`：返回所有启用插件、未被 `disabledSkills` 关掉的 skill 的 `dir`（V1 不成立就给 `file`）。
- 诊断通过 `options.onDiagnostics?.(list)` 交给调用方（Desk 存在内存里给 Plugins 页用）。

### 4.2 Desk 接入（`agent/agent.ts`）

- `openLive` 的 `extensionFactories` 里，在 `builtInExtensions()` 之后、`approvalGate` **之前**加 `agentPluginsExtension({ sessionId, plugins: () => registry.listEnabled() })`。
- `configFiles()` 加两项：`join(getAgentDir(), 'agent-plugins.json')`、`pluginsHome()`。插件目录里文件改了，目录的 mtime 不一定变，所以 `filesMark` 对 `pluginsHome()` 额外取每个已启用插件根下 `plugin.json`、`mcp.json`、`hooks.json` 和 `skills/` 的 mark。
- 和现在的 MCP 一样，SSH 远程项目（如果还存在这条路径）不装。

### 4.3 `listCommands` 和 Skills 标签

- `listCommands`（`/` 菜单）用的是 `noExtensions: true` 的 `DefaultResourceLoader`，看不到 `resources_discover`。改成把启用插件的 skill 路径通过 `DefaultResourceLoader` 的 `additionalSkillPaths` 选项加进去。
- `plugins/skills.ts` 的列表同理：插件的 skill 作为第四种来源，`origin: 'plugin'`、`source: <plugin name>`。开关写 `agent-plugins.json` 的 `disabledSkills`，不写 pi 的过滤条目（pi 看不到这些路径）。`SkillDTO` 加 `origin: 'plugin'`，前端来源标签显示 Plugin。

### 4.4 MCPs 标签

`plugins/mcp.ts` 的列表来自 `pi mcp list --json`，看不到扩展注册的服务器。

- V4 成立：子进程命令加 `-e <extension.ts 的 CLI 入口>`（一个小文件，默认导出 `agentPluginsExtension({ sessionId: 'probe', plugins: listEnabled })`），pi 自己就会把它们和 `mcp.json` 的一起列出，来源标成该扩展。
- V4 不成立：插件服务器单独列，状态取最近一个活动会话里 MCP 扩展的状态；没有活动会话时显示“下次对话时连接”。
- 两种情况下插件服务器都是只读的：编辑、删除按钮换成“来自插件 X”。登录 / 登出照常（凭据按 `mcp__<name>|<url>` 存在 `mcp-auth.json`，和手配的一样）。

### 4.5 测试

- `agent-plugins/extension.test.ts`：用真实 pi 会话（沿用 `plugins.test.ts` 的搭法）——启用一个带 `fixtures/mcp-notes-server.ts` 的插件，代理能调到它的工具；`PLUGIN_ROOT`、`PLUGIN_DATA` 在服务器进程环境里（让 notes server 增加一个回显环境变量的工具，或另写一个极小的 fixture server）；数据目录在启动前已创建。
- 插件的 skill：`/skill:name` 出现在 `listCommands`；`disabledSkills` 后消失；Skills 标签列出来源 Plugin，开关写 `agent-plugins.json`。
- 关掉插件（`enabled: false`）→ 下一条消息前会话重开，工具和 skill 都不见。
- 插件服务器的写类工具在 Ask / Approve for me 档都弹批准、wake 回合被拦——复用 P0 的断言，只换服务器来源。
- 改插件的 `mcp.json` → 下一条消息前重开会话（`configFiles` 的新 mark）。

## 5. AP2：hooks

### 5.1 `run-hook.ts`

```ts
type HookRun =
  | { status: 'ok'; output: unknown | null }          // null = 无意见（stdout 为空或只有空白）
  | { status: 'failed'; reason: 'spawn' | 'timeout' | 'exit' | 'output' | 'too-large'; detail: string; ms: number }

function runHook(handler: HookHandler, plugin: LoadedPluginOk, input: object, opts: { timeoutMs: number; signal?: AbortSignal }): Promise<HookRun>
```

- `Bun.spawn([handler.command, ...handler.args], { cwd: plugin.root, stdin: 'pipe', stdout: 'pipe', stderr: 'pipe', env })`；不经 shell。Windows 的 `.cmd` / `.bat` 先不管（desk 目前只在 macOS / Linux 跑）。
- `env = { ...process.env, PLUGIN_ROOT: plugin.root, PLUGIN_DATA: plugin.dataDir }`。和 `bash` 工具一样继承环境，不另做清洗（模型能跑的 `bash` 本来就看得到这些）。`mkdirSync(dataDir, { recursive: true })` 在启动前做。
- stdin 写 `JSON.stringify(input)` 后关闭。stdout 边读边计数，超过 1 MB 杀进程算 `too-large`；stderr 读掉丢弃（只留最后 4 KB 给诊断）。
- 超时（`setTimeout` + `proc.kill()`，再给 2 秒后 `SIGKILL`）或 `signal` 中止 → `timeout`。
- 退出码非 0 → `exit`。0 时：去掉首尾 JSON 空白，空 → `output: null`；否则 `JSON.parse`，必须是对象，再按事件的输出 schema 校验（`spec.ts` 里每个事件一个小校验函数，封闭对象，字符串非空），不合格 → `output`。注意 `{}` 是**不合格**，不是无意见。

### 5.2 `dispatch.ts`

```ts
type HookHost = {
  plugins: () => LoadedPluginOk[]
  onRun?: (record: { plugin: string; event: HookEvent; run: HookRun }) => void   // 记日志、失败列表
}
dispatch(host, event, input, opts) → Promise<{ plugin: string; handler: HookHandler; run: HookRun }[]>
```

- 同一事件的所有 handler 并发跑，所有插件共享一个并发上限 8，每个插件再限 2（简单的信号量）。
- 每个事件一个合并函数，返回该事件的决定：

| 事件 | 合并结果 | 超时 |
|---|---|---|
| SessionStart | `contexts: { plugin, text }[]` | 30 s |
| UserPromptSubmit | `{ deny: { plugin, reason }[] } \| { contexts }`；有 deny 就不要 context | 10 s |
| PreToolUse | `deny[]`、`allow: plugin[]`；`failClosed` 的 handler 失败算 deny（reason “插件 X 的检查没有完成”） | 10 s |
| PostToolUse | `contexts[]` | 30 s |
| Stop | `continue: { plugin, reason }[]` | 30 s |

### 5.3 `profiles.ts`

```ts
preProfile(toolName, input, cwd, tools: ToolInfo[]): ToolProfile | undefined
postProfile(event: ToolResultEvent, pre: ToolProfile | undefined): ToolProfile & { result } | undefined
```

- `bash` → `shell`：`{ command: input.command }`。结果：`output` 取返回给模型的 `content` 里的文本拼接（规范说的是“返回给 agent 的输出”），`exit_code` 取 `structuredContent.exit_code`；没有（超时、中止、被拦）→ 整个 profile 不给。
- `read` → `file.read`：`path` 按会话 cwd 解析成绝对路径（pi 内部用 `core/tools/path-utils` 的 `resolveReadPath` / `resolveToCwd`，包入口没有导出，照它的规则重写一份并用测试和 pi 的行为对齐：`~/`、相对路径、macOS 截图文件名里的窄空格）。结果：`content` 里的 text → `{type:'text'}`，image → `{type:'binary', media_type, data}`；`isError` → `{ error: 文本 }`。
- `edit` → `file.modify` `[{ kind: 'edit', path }]`；`write` → `[{ kind: 'write', path }]`。结果 `{}` 或 `{ error }`。
- MCP（工具名以 `mcp__` 开头且 `getAllTools()` 里它的 `namespace.name` 以 `mcp__` 开头）→ `mcp`。`name` 必须是**原始** MCP 工具名（V7）：
  - 先查本会话的缓存 `piName → { server, tool }`，缓存由 `tool_result` 的 `details.{server, tool}` 填，以及 V4 / `pi mcp list --json` 返回的工具名表按 pi 的净化规则（非 `[A-Za-z0-9_]` 换 `_`）反算后一对一的条目填；
  - 查不到（第一次调用、名字有哈希后缀、反算不唯一）→ 不给 profile。规范允许“判断不了就不给”，不允许猜。
  - `arguments` 用 `input`（pi 原样传给 `callTool`），结果用 `structuredContent`（`convertMcpResult` 放进去的就是去掉 `_meta` 的 `CallToolResult`）。
  - 顺手给 pi 提一个 issue：在 `ToolInfo` 里带上 MCP 的 `{ server, tool }`，有了就删掉缓存这套。
- 其余工具（`codemode`、`grep`、`find`、`ls`、`tool_search`、desk 的消息 / 定时 / 任务工具、MCP resource 工具）不给。

### 5.4 五个事件怎么接

全部在 `extension.ts` 里，`options.hooks` 没给就不注册（Bots 或测试可以只用 skills + MCP）。`session_id = options.sessionId`，`cwd = ctx.cwd`。

**SessionStart**：`pi.on('before_agent_start')`。条件：`ctx.sessionManager.getEntries()` 里还没有任何 `message` / `custom_message` 条目（即新会话的第一次请求），且本扩展实例还没跑过。有 context → 返回 `{ message: { customType: 'agent-plugins.context', content: <拼好的块>, display: false, details: { event: 'SessionStart', plugins } } }`。存进 transcript，重开不会再跑（条件不成立）。

**UserPromptSubmit**：不在扩展里接，扩展导出 `runUserPromptSubmit(text)` 给 Desk 调（§5.5）。

**PreToolUse**：`pi.on('tool_call')`（本扩展排在 `approvalGate` 前，§4.2）。

```
profile = preProfile(...)
result = dispatch('PreToolUse', { hook_event_name, session_id, cwd, tool_use_id: event.toolCallId, tool_name, tool_input: event.input, ...(profile && { tool_profile: profile }) })
deny → hooks.onDenied(toolCallId, deny)；return { block: true, reason: '<plugin>: <reason>'（多个用换行拼）}
allow → hooks.onAllowed(toolCallId, plugins)（Desk 记进 Map，approvalGate 读）
```

`event.input` 在本扩展之后还可能被改吗？内联扩展里排在我们后面的只有 `approvalGate` 和 `toolResultImagesExtension`，都不改输入；磁盘扩展都在前面（V5）。所以 `allow` 对应的就是要执行的调用，不用再比对。

**PostToolUse**：`pi.on('tool_result')`。`tool_input` = `event.input`，`tool_result` = `{ content, structuredContent?, isError }`（pi 的原生结果，规范说原生结果不透明）。有 context → 返回 `{ content: [...event.content, { type: 'text', text: <块> }], structuredContent: event.structuredContent }`（要显式带回 `structuredContent`，否则 pi 会丢掉它）。块的格式：

```
<plugin_context plugin="lint">
src/app.ts failed lint: ...
</plugin_context>
```

**Stop**：`pi.on('agent_before_settle')`。`event.outcome !== 'completed'` 或 `!event.context.canContinue` → 不跑。跑完有 `continue` 且连续续跑次数 < 3 → 返回 `{ entries: [...event.entries, { type: 'custom_message', customType: 'agent-plugins.stop', content: <reasons 块>, display: true, details: { plugins } }], continue: true }`，计数 +1；达到上限 → `hooks.onContinuationRefused(plugins)`。`continuation_active` = 计数 > 0；`before_agent_start` 收到 `messageType: 'user'` 时计数清零。

### 5.5 Desk 侧

**审批（`agent.ts` 的 `approvalGate`、`permissions.ts`）**

- `Live` 加 `pluginAllowed: Map<toolCallId, string[]>`，`onAllowed` 写入，`approvalGate` 读后删除。
- `shouldAskApproval(mode, workspace, tool, input, hints)` 的结果为 true 时：`mode === 'auto'` 且有插件放行 → 不问；`mode === 'ask'` → 照问，批准卡片的 `ToolInput` 加 `allowedBy: string[]` 字段，前端显示一行“插件 X 认为可以放行”。wake 分支在最前面，不看放行。
- `onDenied`：`ensureToolMessage` 后 `updateToolMessage(db, id, 'denied', '<plugin>: <reason>')`，工具行显示原因。

**UserPromptSubmit（`agent.ts`）**

- 只在 `startTurn` 这条路径跑；wake、compaction 不跑。
- `startTurn` 仍然同步返回，行照常先显示；检查放进异步部分，按会话串行（`Live` 外面另开一个 `Map<sessionId, Promise>` 链，保证排队消息的顺序不因 hook 快慢颠倒）：
  - 空闲路径：`runTurn` 里 `getLive` 之后、`session.prompt` 之前；
  - 排队路径：`enqueue` 里 `handToPi` / 放进 `held` 之前。
- deny：
  - 这条消息不交给 pi、不进队列，context 丢弃；
  - 用户行写上 `blocked: { plugin, reason }`（`MessageDTO` 新字段，`messages` 表加一列 `blocked TEXT`，迁移写在 `db/` 现有迁移里），发 `message` 事件；
  - 空闲路径：本次 turn 结束，不发 “finished” 通知，`settle`；
  - 前端：气泡置灰，下面一行“被插件 X 拦下：reason”和“编辑后重发”（把原文放回输入框，原行保留作记录）。
- 通过且有 context：像附件 footer 一样附在交给 pi 的文本后面（`promptText` + `\n\n<plugin_context …>…</plugin_context>`），显示的行不变。`pi-session-sync.ts` 的 `splitFooter` 旁边加 `splitPluginContext`，从 pi 文件重建时去掉这个块（只认消息末尾的整块，和 footer 同样的严格度）。
- hook 失败：无意见，照常发送；每次失败经 `onRun` 记下。

**显示**

- `pi-session-sync.ts`：`custom_message` 里 `agent-plugins.stop` 投影成一行小字“插件 X 要求继续：reason”（和 wake 条目同一种处理）；`agent-plugins.context` 不显示。
- 工具行里 PostToolUse 追加的 `<plugin_context>` 块：工具输出显示时拆出来，单独显示成“插件反馈”，不混在命令输出里。

**日志与失败**

- `onRun` 写 `~/.pi/agent/agent-plugins.log`（一行一个 JSON：时间、会话、插件、事件、耗时、结果摘要，不含输入正文），超过 5 MB 轮转一次。
- 内存里每个插件留最近 20 次失败，给 Plugins 页（AP3）。

### 5.6 测试

fixture 插件用 shell 脚本写 handler（`#!/bin/sh` + `cat` 读 stdin，按环境变量 / 输入里的字段决定输出），比再起 Bun 快。

- `run-hook.test.ts`：无输出 = 无意见；空白 = 无意见；`{}` = 失败；两个 JSON 对象 = 失败；非 0 = 失败；超时被杀；输出超限；`PLUGIN_ROOT` / `PLUGIN_DATA` 在环境里、工作目录是插件根；stdin 是一个 JSON 对象。
- `profiles.test.ts`：`bash` / `read` / `edit` / `write` 的 pre 和 post；`bash` 没有 `exit_code` 时不给；相对路径变绝对；MCP 缓存命中才给 `mcp`；`grep`、`codemode` 不给。
- 集成（真实 pi 会话 + 假模型，沿用现有测试里驱动工具调用的方式）：
  - PreToolUse deny 拦下 `bash`，模型收到 reason，工具行 denied 且带原因，回合没有被终止；
  - Ask 档：插件 allow，`write` 仍弹卡片且卡片带 `allowedBy`；Approve for me 档：插件 allow 的 `bash`（本来要问的命令）不弹；
  - wake 回合：插件 allow 的写类工具仍被拦；
  - `failClosed` 的 handler 超时 → 被拦；普通 handler 超时 → 照常走审批；
  - codemode 脚本里的子调用每个都跑 PreToolUse；
  - PostToolUse：`edit` 之后 context 进了下一次模型请求（假模型断言它收到的消息里有这段）；
  - SessionStart：只在第一次请求前跑一次；关掉会话再开，不再跑；context 在第一次请求里；
  - UserPromptSubmit：deny → 行带 `blocked`、pi 的 transcript 里没有这条；排队中的消息被拦，后面的消息顺序不变；context 进了 pi 但界面行文本不变，从 pi 文件重建后也不变；
  - Stop：返回 continue → 多跑一轮，`continuation_active` 第二次是 true；连续 3 次后停，显示上限提示；用户中止的回合不跑 Stop。

## 6. AP3：Plugins 标签与安装

### 6.1 接口（`plugins/agent-plugins-routes.ts`）

| 接口 | 说明 | 管理操作 |
|---|---|---|
| `GET /api/plugins/agent` | 已安装：清单摘要、组件数、启用、诊断、最近失败、是否待确认 | 否 |
| `GET /api/plugins/agent/:name` | 详情：skills、MCP（命令 / URL，env 和 header 只给名字）、hooks（事件、命令、参数）、诊断 | 否 |
| `GET /api/plugins/agent/:name/icon` | 图标；SVG 加 `Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'` 和 `Content-Type: image/svg+xml`，前端只用 `<img>` 显示 | 否 |
| `POST /api/plugins/agent/preview` | `{ source }` → 克隆到临时目录、`loadPlugin`、返回和详情相同的结构 + `previewId` | 否（只读远端，但会下载；限大小 50 MB、超时 60 s） |
| `POST /api/plugins/agent/install` | `{ previewId }` → 移到 `pluginsHome()/<name>`，写 registry（含 `approvedHash`） | 是；带 hooks 或 stdio MCP 时不吃个人模式豁免 |
| `PATCH /api/plugins/agent/:name` | `{ enabled }`、`{ disabledSkills }` | 是 |
| `POST /api/plugins/agent/:name/update` | 重新拉取 → 若 hooks / MCP 哈希变了，状态变“待确认”，返回差异；否则直接换 | 是 |
| `POST /api/plugins/agent/:name/approve` | 确认更新后的 hooks / MCP | 是，同 install |
| `DELETE /api/plugins/agent/:name` | `?keepData=1` 保留 `PLUGIN_DATA` | 是 |

“不吃个人模式豁免”：`admin.require(describe)`（`auth/admin.ts`）加第二个参数 `{ strict: true }`——本机回环直接放行，其他设备必须输确认码，即使开了 Trust paired devices。

### 6.2 `install.ts`

- 来源解析：`https://…`、`git@…`、`github:owner/repo[/subdir][#ref]` → git；绝对路径或 `~/` → 本机目录（复制，不链接，避免原目录变化绕过确认）。
- git：`git clone --depth 1 [--branch ref]`，不带 `--recurse-submodules`；记录 `commit`。子目录必须在克隆根内。
- 安装前 `loadPlugin` 必须 `ok`；名字和已装的重名 → 409（更新走 update）；`pluginsHome()/<name>` 已有不在注册表里的目录 → 409，不删。
- 哈希（`registry.ts` 的 `computeApprovalHash`）：插件根下除 `skills/`、`assets/`、`plugin.json`、根目录文档以外的所有文件（软链接按链接文本，并跟进它在插件内指向的目标），加上 hook / stdio MCP 在 `command`、`args`、`env` 里点名的插件文件，按相对路径排序后 sha256。只改 skills、文档、版本号不影响哈希。
- `listInstalled()` 的结果按注册表、各插件根目录与几个固定文件、以及 hook / MCP 点名的文件的 stat 缓存；经注册表的写入都会清掉缓存，所以每次工具调用不再重新加载、重新哈希。
- 卸载：删插件目录、registry 条目；`keepData` 为假时删数据目录。

### 6.3 前端

- `PluginsPage` 加标签 **Plugins**（`#/plugins/agent`），放在 MCPs、Skills 前面。
- `AgentPluginsTab.tsx`：列表（图标、`displayName ?? name`、版本、组件数、开关、待确认 / 有失败的徽标，待确认的排最上面）；`AgentPluginDetail.tsx`：组件清单、诊断、最近失败、发布者链接（写明“发布者的隐私政策”）、更新、卸载；`AddAgentPlugin.tsx`：输入来源 → 预览 → hooks 单独成块、写明“每次 X 时会在这台终端运行” → 确认（走 `AdminConfirmProvider`）。
- MCPs、Skills 标签里来源为插件的行：来源标签 Plugin，点进去有“在插件里查看”的链接。
- 手机：按 `.agents/skills/phone-adaptation/SKILL.md` 走，列表用分组设置页样式，详情是推入页，添加是 sheet；`DESIGN.md` → Phone 同步。

### 6.4 测试

- `install.test.ts`：本机目录安装 → registry 和目录都对；重名 409；坏插件预览返回诊断、不能安装；用本地 git 仓库（`fixtures/git-repo.ts` 已有）装、更新、hooks 改了之后变待确认且不加载、确认后加载、只改 skill 不需要确认；卸载保留 / 删除数据目录。
- 路由：跨设备安装要确认码，开了个人模式仍然要（strict）；只读接口不要；SVG 图标带 CSP 头。
- 前端：`AgentPluginsTab` 渲染列表、待确认排序、开关调用接口（沿用 `apps/web` 现有组件测试写法）。

## 7. AP4 / AP5 要点

- AP4：项目级 `<project>/.agents/plugins/`（项目信任之后，随 P4）；`registry` 加 `scope`；图标以外的 `assets/` 内容忽略。
- AP5：`extension.ts` 加一个 CLI 入口文件（V4 已经需要它），发成 pi package；CLI 下 `HookHost` 的回调用 `ctx.ui.notify`，审批由 pi 自己的（没有）——`allow` 在 CLI 下等于无意见。命名为 builtin + replaceable，避免 desk 内置的和用户装的同时加载。

## 8. 提交顺序

| PR | 内容 | 新增用例（约） |
|---|---|---|
| 1 | §1 验证结论写回本文 + `spec.ts`、`paths.ts`、`manifest.ts`、`mcp-config.ts`、`hooks-config.ts`、`load.ts`、`registry.ts` + 测试 | 40 |
| 2 | `extension.ts`（skills + MCP）+ Desk 接入 + `listCommands` / Skills / MCPs 标签的插件来源 | 10 |
| 3 | `run-hook.ts`、`dispatch.ts`、`profiles.ts` + 单元测试 | 25 |
| 4 | 五个事件 + Desk 审批 / 用户消息 / 显示 / 日志 + 集成测试 + `messages.blocked` 迁移 | 15 |
| 5 | AP3 后端（安装、更新、确认、路由） | 12 |
| 6 | AP3 前端（桌面 + 手机） | 若干 |

每个 PR：`bunx prettier --write` 改过的文件、`bun run check` 全过、用例数只增。PR 4 之后在 `agent-plugins.md` §7 的表里把 AP0–AP2 标 ✅，补一段实施记录（和 `plugins-and-models.md` §7 的写法一样）。
