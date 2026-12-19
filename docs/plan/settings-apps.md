# Settings → Apps：在设置里连接应用

状态：已实现并走查（2026-12-18），在 `feat/settings-apps`，走查记录见 §12.1。§10 的四个默认都按文档走了：入口叫 Apps，搜索在顶部，推荐插件清单先空着，手机和桌面一起做。基于 `main` 的 `957cf55`（#78 合并后）、`agent-plugins.md`（AP0–AP3 已落地）、`plugins-and-models.md` 的 MCP 目录（P2b）和 OAuth 登录（D6）。实现时按 `.agents/skills/phone-adaptation/SKILL.md` 的流程走，规格同步到 `DESIGN.md` → Phone。

## 0. 结论

在设置里加一页 **Apps**：一个地方看到这台主机能连接的应用，一点就连上。手机上它是设置 sheet 里的一页，桌面上是设置弹窗里的一个 section，两边用同一份数据。

- **连接的是什么**：三类东西放在一个列表里，用户不需要知道它们的区别：
  - MCP 目录里的服务（Notion、Linear、Figma……，`mcp-catalog.ts`）；
  - 推荐的 Agent Plugin（`agent-plugins.md`，例如 skills 库）；
  - 已经装好的 Agent Plugin 和用户自己加的 MCP 服务。
- **"连接"做的事**：还是现有的写入和登录流程，只是换一个入口：
  - MCP：写进用户级 `mcp.json`，需要的话再走 OAuth 登录；
  - Agent Plugin：先预览，再安装。
- **Plugins 页保留**，作为高级管理：手写 MCP JSON、项目级服务器、诊断、Skills 开关。Apps 页只管"这台机器、我自己"的连接。
- **参照的界面**：用户给的截图（"连接应用"抽屉：分类标签、"为你推荐"、"团队插件"、每行一个"连接"按钮、底部搜索）。我们取它的信息结构，形式按我们的手机规范来，取舍见 §2。

## 1. 为什么放在设置里

- **低频操作**：连接应用是"装一次、偶尔管"的事，不该占首页底部的位置。`DESIGN.md` → Phone 也明确写了手机上"no four-grid"。
- **同类产品都这么放**：ChatGPT 是 Settings → Apps & Connectors，Claude 是 Settings → Connectors，用户会去设置里找它。
- **在设置里的位置**：连接器装在主机上，和 Models、GitHub 一样是"这台主机的 Agent 配置"，放进设置的 Agent 组。
- **入口变深的补偿**：在用到它的地方加就近入口（§6.3）。最主要的一处是输入框"+"抽屉里，MCP 服务"需要登录"那一项的 Connect 直接打开这一页。

## 2. 和参照截图的取舍

| 截图里的 | 我们怎么做 | 原因 |
|---|---|---|
| 首页左下角按钮，点开弹抽屉 | 设置 → Agent → **Apps** 一行，点进去在设置 sheet 里推一页 | 用户已确定放设置里。手机上设置本身就是 sheet，在 sheet 上再叠一个抽屉，违反 HIG `sheets.md`，返回手势也会乱 |
| 左上关闭，右上"已连接 7 个" | 左边 Back，右边 Done（和设置里其它页一致）；"已连接"做成第一个分类标签 **Connected 2** | 标题栏放不下 Done 和计数两个按钮；做成标签后点它就能筛选，功能不少 |
| 分类标签（全部、iPhone、效率、通信……） | **All · Connected · Developer · Docs & Search · Productivity · Design · Data** | 按我们目录的实际内容分（§5.2）；没有内容的分类不显示 |
| "为你推荐" | **Recommended**：MCP 目录加推荐插件 | 同一个意思 |
| "团队插件" | **Installed**：本机装好的 Agent Plugin；**Your Servers**：用户自己加的 MCP 服务 | 我们没有团队或组织的插件库，"团队插件"的位置用本机已装的代替。团队库列在 §11 后续 |
| "2203 位团队成员正在使用" | 不显示；第三行改成提供方，例如 "Notion · mcp.notion.com" | 本地优先，没有也不收集使用数据 |
| 底部悬浮搜索框 | 页面顶部放 `PhoneSearchField` | 和设置首页、Models 列表一致；底部悬浮框遇到键盘要单独抬升，DESIGN.md 也没有这种悬浮控件 |
| 右侧"连接 / 已连接"按钮 | 保留：**Connect** 是灰底按钮，已连接显示 **Connected**（灰字、无底色） | 对应截图 |
| 应用图标 | 打包进来的 SVG logo；Agent Plugin 用它自己的 `assets/icon.*` | 不在运行时去拉别人网站的图标，避免向第三方泄露（§5.3） |

文案用英文，和 App 其它界面一致（Remote Control、Plugins、Settings）。整体中文化是另一件事，不在这里做。

## 3. 入口

### 3.1 手机

- **设置首页**：Agent 组第一行（Models 上面）加 **Apps**。
  - 左边 `20px` 图标，用 lucide `Blocks`，和 Plugins 标签里 MCPs 的图标一致；
  - 右边的值显示已连接数量，例如 "2 Connected"，Muted Stone；没有连接时值为空。
  - 搜索词：`apps connectors connect mcp servers plugins integrations notion linear figma github skills`。
- **section 定义**：`settings-sections.tsx` 加 `{ id: 'apps', label: 'Apps', hostScoped: true, … }`，在 `PHONE_SECTIONS` 里注册 `PhoneApps`。
- **链接**：`#/settings/apps` 在手机上打开设置 sheet 并直接停在 Apps 页（复用 `PhoneSettingsRoute`）；`#/settings/apps/<itemId>` 直接打开某一项的详情页，给就近入口用（§6.3）。现在 `parseHashRoute` 只取 `#/settings/` 后的第一段，`sheetPageFor` 也只认 section，所以要扩展成支持一段子路径（`section:apps/<itemId>`）。
- **没有主机时**：hub 上没选主机，或主机离线，按 `hostScoped` 的现有规则：不选主机时这一行不出现；主机离线时页面显示 `HostOfflineNotice`。

### 3.2 桌面

设置弹窗左侧栏多一个 **Apps** section，位置在 Models 上面。用同一个数据 hook（§7.1），桌面自己的布局见 §8。`#/settings/apps/<name>` 在桌面上打开这个应用的对话框，`#/settings/apps/sign-in/<name>` 直接打开登录（section 的 `render(subpath)` 拿到 section id 后面的部分）。

## 4. 手机页面

都在设置 sheet 里（`PhoneSheet` 的 `surface="grouped"`，约 92% 高），用 `usePhoneSheetNav()` 往里推页面，每页一个历史记录。

### 4.1 Apps 首页（`section:apps`）

自上而下：

1. **搜索框**：`PhoneSearchField`，占位 "Search apps"，Body `17px`。
   - 搜索范围是名称、描述、提供方，以及 Agent Plugin 里的 skill 名称；
   - 有关键词时，分类标签不生效，结果按 §4.1 的分组显示；
   - 软键盘回车键用 `enterKeyHint="search"`；输入时不关键盘，滚动列表时关键盘（`blur`）。
2. **分类标签**：一行可横向滚动（`overflow-x-auto`、`snap-x`，隐藏滚动条），左右各留 `16px` 和卡片对齐。
   - 每个标签高 `36px`（实现时比 `32px` 好点一些，读起来也不挤），点击区 `44px`，Subhead `15px`；
   - 选中的：`bg-foreground text-background`（截图里的黑底白字，深色模式自动反过来）；没选中的：`bg-control-fill`；
   - 标签依次是：All、**Connected** *n*（数量用 Muted Stone，选中时用反色）、然后是有内容的分类；
   - 选择只在本次打开内记住，关掉设置后回到 All，不存 `localStorage`。
3. **分组卡片**（`PhoneGroup`，标题 Subhead）：
   - **Recommended**：MCP 目录的条目和推荐插件，按目录里定好的顺序。已经连接的仍留在原位，按钮显示 Connected。
   - **Installed**：本机注册表里的 Agent Plugin，包括停用的和等待确认的。没有就不显示这一组。
   - **Your Servers**：用户级 `mcp.json` 里不属于目录的服务。没有就不显示。
   - 分类标签只筛 Recommended 这一组；选 Connected 时，三组都只留已连接的。
4. **底部两行**（`PhoneGroup`，没有标题）：
   - **Add from Git or Folder…**：进入 §4.4 的安装页，来源为空，自己填；
   - **More in Plugins**：关掉设置 sheet 去 `#/plugins/agent`。先调用 `leave(then)` 再跳转，按 skill 的陷阱 1 处理历史记录。

空状态：主机上目录也拿不到时（比如接口出错），显示一张卡片，写原因，下面一个 Try Again。

### 4.2 一行（`AppRow`）

实现时 `AppRow` 留在 `PhoneApps.tsx` 里：目前只有这一处用，等第二处要用再挪到 `components/mobile/`。

- 高度至少 `64px`，有描述时随内容长高。左右边距和 `PhoneNavRow` 一致，分隔线从名字下方开始。
- **图标**：`40px` 圆角方块（`squircleStyle`，半径 `10px`，详情页 `64px` 用 `14px`），白底加 `--border-subtle` 描边，里面是 `28px` 的 logo；深色模式下底色不变，保证 logo 看得清。Agent Plugin 用同一个 `AppIcon`，图走 `/api/plugins/agent/:name/icon`。
- **文字**：
  - 名称：Body `17px`。如果是 Agent Plugin 且带 hook，名称后面加一个 `14px` 的 Faint `ShieldAlert`，对应截图里名字后面那个小图标；
  - 描述：Footnote `13px`，Muted Stone，最多两行；
  - 提供方：Footnote，Faint，一行，例如 "Notion · mcp.notion.com"、"github:obra/superpowers"。
- **右边按钮**：高 `32px`、点击区 `44px`、圆角 pill、Subhead `15px`。按钮会根据状态变化（状态定义见 §5.4）：

| 状态 | 按钮 |
|---|---|
| 没连 | **Connect**（`bg-control-fill`，正文色） |
| 已连接 | **Connected**（没有底色，Muted Stone，点了等于点整行） |
| 已添加但要登录 | **Sign In**（`bg-control-fill`，前面一个 `6px` 红点） |
| 进行中 | 按钮宽度不变，里面换成 `Spinner` |
| 出错 | **Retry**，行里再加一行红色 Footnote 写原因 |
| 插件等待确认 | **Review**，加 warning 色 |
| 已停用 | **Off**（Muted Stone） |

- **点击**：点按钮执行上表的动作；点整行打开详情页（§4.3），整行按下时有 `active:bg-foreground/12` 的反馈。两个点击区分开，按钮的事件 `stopPropagation`。

### 4.3 详情页（`section:apps/<itemId>`）

页面标题是这一项的名字。详情页回答"连上以后 agent 能做什么"：目录里的 MCP 服务和装好的插件用同一套部件（`app-detail-parts.tsx`），先讲它是什么，再列它带来的东西。

- **头部**：居中 `64px` 图标，名字 Title 2，提供方（插件加版本号）Footnote，描述 Subhead，下面一行 Faint 的数量（"1 MCP server · 25 skills · 1 hook"）。
- **还没连的**：最上面一行蓝色 Connect，脚注说明点了会怎样（接下来登录 / 粘贴 token / 不需要账户）。推荐插件是 Install。
- **Account**（要登录或要 token 的）：Signed In / Not Signed In，下面 Sign In 或红色 Sign Out（`PhoneConfirmSheet` 确认）；token 类是 Replace Token。
- **MCP Server**（插件是 MCP Servers · n）：每个服务器一行，写 URL 或命令和状态（彩色圆点 + Connected / Needs Sign-In / Failed / Off）；下面一行 Tools 带数量，点开在原地列出工具名（monospace），不另推一页。脚注："只读的工具不问，其余按聊天的权限设置"。插件的服务器状态和工具来自 `GET /api/connectors` 里的 `plugin.servers`（MCP 探测结果）。
- **Skills · n**（插件）：名字加两行描述，每个一个开关；先显示 5 个，再 Show All n Skills。
- **Hooks · n**（插件）：事件名加 monospace 的命令，不折叠，脚注说明它们以你的权限在这台主机上运行。
- **之后**：Turn On（插件另有 Check for Updates）、About（许可证、仓库、主页、隐私政策链接），最底下红色 Remove，或者 Keep Plugin Data + Uninstall，都用 `PhoneConfirmSheet` 确认。插件等待确认时，最上面先显示 Needs Review 和 Approve Changes。
- **暂不做的**：
  - 截图里每组工具的权限选择（始终允许 / 先询问）：现在权限按聊天设，改成按插件设涉及审批逻辑，单独做；
  - 工具按读取 / 写入分组：pi 列工具时只给名字，`readOnlyHint` 要到调用时才有；
  - 插件自带的 MCP 服务器登录：插件服务器的 OAuth 还没接上，需要登录时页面直接说明"暂不支持"，不留一个点不动的红点。

### 4.4 连接流程

所有写操作都走现有接口。需要终端确认码（`AdminConfirmProvider`）的只剩会在本机跑代码或挪动凭据的操作：stdio MCP、带 `${VAR}` / `!command` 的配置、把已有凭据的服务器改到别的地址、安装或重新打开带 hooks / stdio MCP 的插件、更新后的重新批准。连接纯 HTTP 服务器和登录不要码；只减不增的操作（关掉、移除、退出登录、卸载插件、关掉插件的技能）也不要码，页面上用确认弹窗代替。

1. **不需要登录的 MCP**（Context7、DeepWiki、Microsoft Learn、Cloudflare Docs）：
   - 点 Connect，调 `PUT /api/plugins/mcp/:name`，`scope: 'user'`，不带 `projectId`（§7.2）；
   - 名字用目录 id，重名时加 `-2`（和 `McpCatalog` 一样）；
   - 服务端写完会马上探测状态，行内按钮从进行中变成 Connected 或 Retry。不推新页面。
2. **OAuth 的 MCP**（Linear、Sentry、Notion、Supabase、Figma、Stripe）：
   - 点 Connect 先写入（同第 1 步），然后推入 **Sign In to <Name>** 页（新组件 `PhoneMcpSignIn`，逻辑从桌面 `McpSignIn` 里抽到 `mcp-sign-in-data.ts` 共用）。页面分两步：
     1. **Open <Name>**：蓝色按钮，`window.open(authorizationUrl)`。下面的 Footnote 写："Approve access on <Name>. If this browser runs on the host, you come back here on your own."
     2. **Paste the Address**：一个 `PhoneWideFieldRow`，monospace，`type="url"`，`autocapitalize="off"`，`enterKeyHint="done"`；标题栏放 **Finish**（`PhoneBarAction`），没粘贴时是灰的。上面的 Footnote 写："After approving, the page may fail to load. Copy its address and paste it here."
   - 服务端推流（`mcpSignInStreamUrl`）报 `done` 时，页面自己返回 Apps 首页，那一行显示 Connected，标题下方出现一行绿色 Footnote "Connected to Notion."；
   - 取消就是 Back，会调 `cancelMcpSignIn`。写入的那条不删，行状态变成 Sign In，之后可以再登录。
3. **要填 token 的 MCP**（GitHub）：
   - 点 Connect 推入 **Add Token** 页：一个密码类型的 `PhoneWideFieldRow`，标题栏 **Connect**，Footnote 放目录里的 `hint` 和一个"Create a token"外链；
   - 写入的是 `headers: { Authorization: 'Bearer <token>' }`。值不回显，界面上照旧打码。不再用 `${GITHUB_TOKEN}` 环境变量那种写法，因为手机上改不了主机的环境变量。
4. **要填 key 的 MCP**（Exa）：同第 3 步，填的是 API key，拼进 URL 的查询参数（目录里给出参数名）。
5. **推荐插件**：
   - 点 Connect（或详情页的 Install），先调 `POST /api/plugins/agent/preview`，行内转圈；
   - 预览好了推入 **Install <Name>** 页，内容复用 `AddAgentPlugin` 预览部分（拆成 `AgentPluginPreviewBody`）：组件数量、hook 的醒目提示（"Runs on this terminal before every tool call"）、MCP 命令、skills 列表；
   - 标题栏放 **Install**，调 `POST /api/plugins/agent/install`。带 hook 或 stdio MCP 时，确认码不受"信任已配对设备"豁免（AP3 的 strict 规则）；
   - 装好后返回 Apps 首页，这一项移到 Installed 组，按钮显示 Connected。
6. **Add from Git or Folder…**：同第 5 步，只是第一页先填来源（`PhoneFieldRow`，`autocapitalize="off"`，`enterKeyHint="go"`），标题栏 **Preview**。

### 4.5 历史、键盘、portal（skill 的三个陷阱）

- **历史记录**：首页、详情页、登录页、token 页、安装页，每推一页就加一条历史，系统返回手势逐层回退。安装或连接完成后，先用 `back()` 回到首页，再更新状态，避免返回手势又回到已完成的安装页。
- **键盘**：搜索框不自动聚焦（进页面就弹键盘会挡住列表）。token、粘贴地址、来源这三页，进入时自动聚焦唯一的输入框（`entering-data.md`：一页一件事）。
- **portal 冒泡**：所有 `<form>` 的 submit 处理里先 `event.stopPropagation()`，因为设置 sheet 可能是从输入框里打开的（§6.3）。

## 5. 数据

### 5.1 统一的条目（`ConnectorDTO`，前后端 `types.ts`）

```ts
type ConnectorKind = 'mcp-catalog' | 'mcp-custom' | 'plugin-featured' | 'plugin-installed'

type ConnectorDTO = {
  id: string                     // 'mcp:notion'、'plugin:superpowers'、'server:my-thing'
  kind: ConnectorKind
  name: string
  description: string | null
  publisher: string | null       // "Notion · mcp.notion.com"
  category: ConnectorCategory | null
  icon: { kind: 'bundled'; key: string } | { kind: 'plugin'; name: string } | null
  state: ConnectorState          // §5.4
  error: string | null
  // 动作需要的引用
  mcp?: { name: string; url: string | null; auth: 'none' | 'oauth' | 'token' | 'key'; toolCount: number }
  plugin?: { name: string; source?: string; hasHooks: boolean; pendingApproval: boolean }
  keywords: string[]             // 搜索用：skill 名、工具名
}
```

### 5.2 分类与目录元数据

`mcp-catalog.ts` 每条加 `category`、`publisher`、`icon`、`auth`（替代 `oauth` 和 `header` 两个布尔判断，旧字段保留给 `McpCatalog` 用）：

| 分类 | 条目 |
|---|---|
| Developer | GitHub、Sentry、Supabase、Cloudflare（API，OAuth）、Cloudflare Docs |
| Docs & Search | Context7、DeepWiki、Microsoft Learn、Exa |
| Productivity | Notion、Linear |
| Design | Figma |
| Data | Stripe |

推荐插件放在新文件 `apps/server/src/agent-plugins/featured.ts`：`{ id, name, description, category, publisher, source }`。

- 每一条进列表之前，要人工确认它在当前版本能按 Agent Plugins 1.1 加载（`loadPlugin` 返回 `ok`），在注释里记下确认时的 commit；
- CI 不联网，测试只检查这份清单本身的格式；
- **第一版这份清单是空的**，等有实测能加载的仓库再加。

### 5.3 图标

- **打包**：`apps/web/src/assets/apps/<key>.svg`。来源是 Simple Icons（CC0），没有的用官方媒体包，许可证在 `apps/web/src/assets/apps/README.md` 里逐个写明。
- **加载**：`app-icons.ts` 逐个 `import` 这些 SVG 建一张表，key 找不到就显示 `Puzzle`。最初用的是 `import.meta.glob`，但 `bun test` 不认它，浏览器里也拿不到图（走查时全是拼图块），所以改成静态 import。小于 4KB 的图会被 Vite 内联成 data URL，打进主包，仍然不向第三方发请求。
- **不用运行时 favicon**：手机打开设置不应该让 Notion、Linear 的服务器知道这件事；离线时图标也要能显示。
- **Agent Plugin**：继续走 `/api/plugins/agent/:name/icon`（SVG 带 CSP，只用 `<img>` 显示，AP3 已经这样做）。

### 5.4 状态

| `ConnectorState` | 怎么判断 |
|---|---|
| `available` | 目录里的条目，用户级 `mcp.json` 里没有 URL 相同的服务；推荐插件没装 |
| `connected` | MCP：探测结果是 `connected`。插件：已启用、`ok`、不在等待确认 |
| `needs-auth` | MCP：`needs-auth`，或者支持 OAuth 却没有 `signedIn` |
| `failed` | MCP：`failed`。插件：加载失败（`ok: false`） |
| `disabled` | MCP：`enabled: false`。插件：`enabled: false` |
| `pending-approval` | 插件更新后等待重新确认 |
| `checking` | 前端在等探测结果时用（服务端返回 `unknown`） |

- **目录条目和已有服务的对应**：按 URL 判断，忽略末尾的 `/` 和查询参数，不按名字。用户可能改过名，也可能手动加过同一个服务。
- **Connected 数量**：`connected` 状态的条目个数。插件带来的 MCP 不单独计数。

## 6. 和现有页面的关系

### 6.1 Plugins 页

不变，继续作为高级管理：
- MCPs 标签：用户级和项目级都在，可以手写 JSON、查看诊断；
- Skills 标签；
- Plugins 标签：完整的安装和管理。

Apps 页底部的 "More in Plugins" 链过去。Plugins 页顶部也加一行提示 "Connect common apps in Settings → Apps"（桌面和手机都加）。

### 6.2 项目级 MCP

Apps 页只管用户级（`~/.pi/agent/mcp.json`）：设置页里没有"当前项目"这个概念，连接器本来也是"我在这台机器上的账号"。项目级服务器继续在 Plugins → MCPs 里管理。

### 6.3 就近入口

| 位置 | 现在 | 改成 |
|---|---|---|
| 输入框"+"抽屉 → MCP Servers → Needs Attention → **Connect** | 打开 Plugins 页 | 关掉抽屉，打开设置 sheet 并停在 `apps/<name>`；这个服务用 OAuth 且要登录时，直接停在 `apps/sign-in/<name>`。标题按应用名取（"Sign In to Notion"）。登录完成后停在 Apps 首页，显示 "Connected to Notion."；Back 和别的设置链接一样回到设置列表，系统返回直接关掉 sheet。项目级的服务、插件带来的服务不在 Apps 里，仍然打开 Plugins → MCPs（`appsPathForServer`） |
| 输入框"+"抽屉 → MCP Servers 页底部 | 没有 | 加一行 **Connect Apps…**，打开 `#/settings/apps` |
| 对话里工具报 `needs-auth` 的错误 | 只有文字 | 以后再做：提示里带一个 "Connect" 链接，同样打开详情页 |

前两条和本方案一起做，第三条放进 §11 后续。`ContextSheet` 只是换了 `onConnectMcp` 回调的实现，它的测试断言不受影响。

## 7. 服务端

### 7.1 前端数据 hook

`components/settings/apps-data.ts`，按 skill 的"`*-data.ts` 共用"做法：
- `useApps()` 返回列表、Connected 数量、刷新方法和各种动作（connect、signIn、setEnabled、remove、install）；
- 模块级缓存上次结果（`let lastApps`），推进详情页时能马上显示；
- 收到 `plugins` 服务端事件时重新加载（MCP 和插件的写操作已经会 `hub.broadcast({ type: 'plugins' })`）。

### 7.2 用户级 MCP 不再需要 projectId

现在 `/api/plugins/mcp*` 的读写都要求 `projectId`，用来找项目目录，但用户级的条目用不到它。改成：
- **scope 是 user 且没传 `projectId` 时**：用一个中立目录当 cwd，即 `agentDir`。`agentDir/.pi/mcp.json` 不存在，所以探测结果里只有用户级的服务；
- **影响范围**：`GET`/`PUT`/`PATCH`/`DELETE /api/plugins/mcp*`，以及 sign-in、credentials 这几个路由；
- **传了 `projectId` 的调用**：行为完全不变，现有测试不改。

### 7.3 新接口 `GET /api/connectors`

只读，任何已配对设备都能调用。服务端合并以下几处来源，返回 `{ items: ConnectorDTO[], connectedCount, categories, errors }`：
- `MCP_CATALOG`；
- `mcp.list(agentDir)` 里 `scope === 'user'` 的服务（不含来自插件的）；
- `pluginRegistry.listInstalled()`；
- `FEATURED_PLUGINS` 中还没安装的。

规则：
- **`?refresh=1`**：重新探测 MCP，和现有的 `refresh` 一样；
- **不新增写接口**：连接、登录、安装全部用现有接口，管理确认的规则因此不变；
- **代码位置**：`apps/server/src/plugins/connectors.ts`（纯函数 `mergeConnectors`，方便测试），路由挂在 `plugins/routes.ts` 旁边。它不 import `chat/`、`agent/`，Bots 以后也能用。

### 7.4 GitHub / Exa 的 token

目录条目的 `auth: 'token'` 和 `auth: 'key'` 会告诉前端要显示哪种表单：
- **token**：`header: { name, prefix: 'Bearer ' }`，前端拼好整个 header 值后写入；
- **key**：`urlParam: 'exaApiKey'`，前端拼进 URL 的查询参数后写入。

服务端不需要改，`mcp.save` 已经支持 headers、URL 和密钥打码。

## 8. 桌面

设置弹窗里的 **Apps** section（`AppsSection.tsx`），复用 `useApps()`：
- **顶部**：搜索框（`InputGroup`），右边一个 "2 Connected" 的切换按钮；下面一行分类标签（用 `Toggle` 组，样式同手机，只是小一号）；
- **列表**：每组一个 `SettingsGroup` 卡片，每行左边 `32px` 图标，接着是名字和一行描述，右边一个 `Button variant="outline" size="sm"`（Connect / Connected / Sign In / Retry / Review）；
- **连接流程**：直接复用现有对话框——OAuth 用 `McpSignIn`，填 token 用一个小对话框（`TokenDialog`，只有一个字段），推荐插件和 Git 来源用 `AddAgentPlugin`（加一个 `initialSource` 参数，预填后自动预览）。token / key 类的 Connect 直接打开填写框，和手机一致；OAuth 的 Sign In 先显示应用对话框再登录，因为桌面上一点 Sign In 就会直接弹出服务商的窗口，先让人看清在登录哪个应用；
- **点整行**：打开 `AgentPluginDetail`（插件），或者一个 MCP 详情对话框（状态、工具、开关、登录或退出、移除）；
- **其它**：Plugins 页不改，只加 §6.1 那行提示。

## 9. 测试

按 `AGENTS.md`：不删测试、不跳过、不改已有断言，用例数只增不减。

| 文件 | 内容 |
|---|---|
| `apps/server/src/plugins/connectors.test.ts`（新） | `mergeConnectors`：按 URL 匹配目录条目（末尾 `/`、查询参数、改过名都算同一个）；状态对应规则；Connected 数量；推荐插件装了以后不再出现在推荐里；插件带来的 MCP 不单独出现；分类只返回有内容的 |
| `apps/server/src/plugins/plugins.test.ts`（加用例） | 用户级 MCP 不带 `projectId` 能读、能写、能删；带 `projectId` 的行为不变；非本机设备写入时仍然要确认码 |
| `apps/server/src/plugins/mcp-catalog.test.ts`（新） | 每条都有分类、提供方、图标 key 和合法的 `auth`；`featured.ts` 的格式检查 |
| `apps/web/src/components/settings/PhoneApps.test.tsx`（新） | 设置首页的 Apps 行显示数量；分类和 Connected 标签的筛选；搜索能搜到 skill 名；不需登录的 Connect 发出的请求体正确（`scope: 'user'`、不带 `projectId`）；OAuth 流程（打开链接、粘贴、Finish、推流报 done 后自动返回）；token 页（Connect 一直是灰的，直到填了内容）；插件安装流程（预览、hook 提示、Install、strict 时弹确认码）；系统返回手势逐层回退、Done 关闭；表单提交不冒泡 |
| `apps/web/src/components/settings/AppsSection.test.tsx`（新） | 桌面列表、筛选、Connect 打开对应的对话框 |
| `apps/web/src/components/settings/PhoneSettings.test.tsx` | 只新增用例：Agent 组出现 Apps 行，搜索 "notion" 能找到它。已有断言不改 |
| `apps/web/src/hooks/use-hash-route.test.ts`（加用例） | `#/settings/apps/mcp:notion` 能正确解析 |

假手机环境、假 `fetch`、假返回手势的写法照 `reference.md` → Test scaffolding。

## 10. 待拍板

1. **推荐插件放哪些**：截图里的 Superpowers（`obra/superpowers`）现在是 Claude Code 插件格式，不一定符合 Agent Plugins 1.1。方案是第一版只放实测能加载的；没有就先空着，Recommended 里只放 MCP 目录。你有想放的仓库可以列给我。
2. **搜索框放顶部**（§2）。如果一定要像截图那样悬浮在底部，需要处理键盘抬升，还要在 DESIGN.md 里新增这类控件的规范。
3. **入口行叫什么**："Apps"（和 ChatGPT 一致）还是 "Connectors"（和 Claude 一致）。方案用 Apps。
4. **桌面要不要一起做**：方案是一起做，两端共用数据，桌面工作量不大。如果想先只做手机，桌面那一步可以往后放。

## 11. 不做 / 以后

- **团队插件**：hub 上按账号或团队共享的插件和连接器清单（截图里的"团队插件"），需要 hub 先有团队的概念。
- **使用人数**：不收集。
- **OAuth 回调走 hub**：现在手机上登录要手动粘贴地址。以后可以让 hub 的公网地址（`AGENT_DESK_PUBLIC_URL`）接收回调，再转给主机，免掉粘贴这一步。这需要在 pi 的客户端元数据文档里登记 hub 的回调地址，单独做。
- **对话里的 Connect 链接**（§6.3 第三条）。
- **Skills 管理**：Apps 页能搜到插件里的 skill，但开关 skill 仍然在 Plugins → Skills。

## 12. 里程碑

每一步一个 PR，从最新的 `main` 拉分支，每步都要求 `bun run check` 全过。

| 编号 | 内容 | 验收 |
|---|---|---|
| SA1 | 服务端：目录元数据、`featured.ts`、用户级 MCP 不要 `projectId`、`GET /api/connectors`；前端：图标资源和 `apps-data.ts` | 服务端测试通过；`curl /api/connectors` 返回合并后的列表，数量正确 |
| SA2 | 手机：Apps 行、首页、详情、各种连接流程、就近入口；更新 `DESIGN.md` → Phone | 在 iPhone 14 尺寸的 Playwright 里，浅色、深色各走一遍：连一个不需要登录的、登录一个 OAuth 的（用 `page.route` 伪造推流）、填一次 token、装一个本地目录的插件；每一层的系统返回、Back、Done、下滑关闭；拼成对照图 |
| SA3 | 桌面：Apps section 和各个对话框 | 桌面上同样的四个流程都走通 |

SA2 开始前，按 skill 第 2 步在 iPhone 尺寸下测一遍设置 sheet 现在的样子（行高、字号、Agent 组的位置），作为改动前的基准写进 PR。

### 12.1 走查记录（2026-12-18）

用 `demo-stack.sh`（插件装在 `/tmp/agent-desk-preview-plugins`，不碰本机 `~/.agents/plugins`）加 Playwright 走查，MCP 写入、探测和 OAuth 用 `page.route` 应答，本地插件的预览和安装走真实服务端。

- **改动前的基准**（`main` 的 `957cf55`，iPhone 14，浅色）：设置首页的行高 `48px`，Agent 组标题在 `711px`，组内依次是 Models、Worktrees、GitHub。改动后行高和 Agent 组的位置都没变，只是 Models 上面多了 Apps。
- **手机**（iPhone 14，浅色、深色各一遍，没有页面报错）：
  - 12 个图标全部加载；分类标签高 `36px`、Connect 高 `32px`，点击区都是 `44px`；
  - 系统返回从 Apps 回到设置列表，✕ 和下滑都能关掉 sheet；
  - 从 `#/settings/apps/sign-in/notion`（"+" 抽屉的 Connect）直接进登录页，标题是 "Sign In to Notion"，粘贴地址、Finish 之后停在 Apps，显示 "Connected to Notion."；
  - 详情页 → Tools → Back → 系统返回，逐层回退；
  - 填 GitHub token；从本地目录装插件，出现在 Installed；Done 关掉 sheet。
- **桌面**（1280 × 820，浅色、深色各一遍，没有页面报错）：Context7 原地连上；Notion 打开登录对话框；GitHub 的 Connect 直接打开 token 框，连上；本地插件预览、安装，出现在 Installed；页面停在 Apps 时换成 `#/settings/apps/sign-in/notion`，直接打开登录对话框。
- **走查中改掉的问题**：图标在浏览器里全是拼图块（`import.meta.glob` → 静态 import）；从链接进登录页时标题是 "Apps"、登录请求在列表加载前就发出（名字为空）；登录完成后回到设置列表而不是 Apps；桌面 token 类要点两次 Connect；桌面停在 Apps 时换链接不打开对话框；`demo-stack.sh` 把插件装进本机 `~/.agents/plugins`，`reset` 也不清插件注册表。
