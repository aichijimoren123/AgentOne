# Agent Desk

在自己的电脑上开一个控制台，用手机或浏览器驱动编码代理。代理底层是 [pi](https://pi.dev)（`@earendil-works/pi-coding-agent` SDK），在宿主机进程里运行。

浏览器 ↔ 中心 / 本机 Hono 服务 ↔ pi agent（read / bash / edit / write / grep / find / ls）

账号、会话、项目和宿主归属写在 `~/.agentone/` 的 SQLite 里（用 `AGENT_DESK_DATA` 可改；旧版本的 `<仓库>/data/` 会在第一次启动时自动复制过来，原目录保留作备份）；pi 的对话记录（JSONL）直接写在 `~/.pi/agent/sessions/`，与 `pi` 命令行共用并自动双向增量同步，服务重启后上下文还在。

## 环境

需要 [Bun](https://bun.sh) 1.1 或更新版本，以及 pi 能用的模型凭据。服务和 `pi` 命令行共用 `~/.pi/agent`，所以下面任选一种：

- 登录后在宿主机界面的 Settings → Models 里给某个服务商填 API key（保存在 `~/.pi/agent/auth.json`）
- 装好 pi 后运行 `pi`，在里面 `/login`（订阅类登录目前只能这样）
- 或者设置环境变量，例如 `ANTHROPIC_API_KEY`、`OPENAI_API_KEY`

机器上装了 [Codex](https://developers.openai.com/codex/cli) 并登录过（`codex login`），新建对话时就能选 Codex，用它自己的账号和模型；找不到命令时用 `AGENT_DESK_CODEX_BIN` 指定路径。两种 agent 的差别见 `docs/plan/codex-runtime.md`。

没有凭据时，可以用 `AGENT_DESK_DEMO=1 bun run dev` 打开一个离线演示模型，它会请求运行一次 `ls`。

## 启动与登录

```bash
bun install
bun run dev
```

- 界面：<http://127.0.0.1:3100>
- 服务：<http://127.0.0.1:3110>

端口统一放在仓库根目录的 `.env`（从 `.env.example` 复制，已被 git 忽略），前后端都读这一份：

```bash
cp .env.example .env
# AGENT_DESK_WEB_PORT=3100     界面（Vite）
# AGENT_DESK_SERVER_PORT=3110  服务（Vite 把 /api 与 /auth 代理到这里）
```

临时改用命令行变量也行，优先于 `.env`：`AGENT_DESK_WEB_PORT=4100 AGENT_DESK_SERVER_PORT=4110 bun run dev`。旧的 `PORT` 仍可用作服务端口。

如果这两个变量已经在当前环境里（比如这个终端是从另一个 Agent Desk 里打开、或者从它的 agent 里执行的），`bun run dev` 会优先用环境里的值，`.env` 就不生效了。这时用 `bun run dev:clean`：它先把 `AGENT_DESK_WEB_PORT`、`AGENT_DESK_SERVER_PORT` 去掉再启动，端口、数据目录等全部只按本仓库的 `.env`。

`AGENT_DESK_*`（以及用作服务端口的 `PORT`）只给 desk 自己用：服务启动时先把它们从环境变量里拿出来，agent 跑的命令、侧面板终端、后台任务和 MCP 服务器都继承不到。所以在 desk 里开发另一份 Agent Desk 时，那边的 `bun run dev` 读的是它自己的 `.env`，不会用到这边的端口和数据目录。

### 两条本地循环

`bun run dev` 是单机界面：Vite（3100）加本机服务（3110），带热更新，数据在 `~/.agentone`。它不启动中心，也不会把这台机器绑到 hub。

`bun run dev:local` 在同一个终端里起一套只属于本机的中心，用来验证 hub 和 terminal，不碰生产：

- 数据目录固定为 `~/.agentone-dev`（不读写 `~/.agentone`）
- 公开地址固定为 `http://127.0.0.1:3110`。Add host 打出来的 join 命令指向这里；不设置这个地址时，中心会把绑定命令打成 `https://xbots.now`
- Vite 仍在 `http://127.0.0.1:3100`，把 `/api` 和 `/auth` 代理到 3110。中心同时在 3110 托管已经构建的网页

第一次还没有 `~/.agentone-dev/link.json` 时，命令先起中心和 Vite，然后在**这个终端**里等你粘贴一次性 `--code`，或者整行 `terminal join … --code …`。浏览器打开上面任一地址，注册第一个 owner，点 **Add host**，把命令粘回来。绑定用的是现成的 `terminal join`，成功后才会拉起 terminal。三者一直跑到 Ctrl+C。

如果这份 `link.json` 指向别的 hub（包括 `https://xbots.now`），命令会直接拒绝，不会把 terminal 连过去。下次 `link.json` 已经指向 `http://127.0.0.1:3110` 时，再跑 `bun run dev:local` 会直接起 hub、terminal 和 Vite，不再询问。账号和绑定都留在 `~/.agentone-dev`。

只删掉这份本地数据（要输入 `yes`；没有 TTY 时再加 `--yes`）。不会动 `~/.agentone`，删完就退出，不启动服务：

```bash
bun run dev:local -- --reset
```

**账号登录（邮箱 + 密码）：**

- 第一次打开网页时没有账号，第一位注册者成为 `owner`（Hub 模式下会自动收编此前已经加入但尚未归属的宿主机），之后关闭自行注册。
- 登录后使用长期 HTTPS `HttpOnly; SameSite=Lax` Cookie 会话（约 30 天，活跃时自动滑动续期）。
- 换新手机或新浏览器时，直接打开网址用同一个邮箱和密码登录即可，不再需要每日配对码。
- 修改密码与查看/吊销已登录浏览器会话在 Settings → Account（修改密码需要当前密码）。

分开启动：

```bash
bun run dev:server
bun run dev:web
```

完整校验（格式、lint、类型与测试）：

```bash
bun run check
```

## 忘记密码与恢复

第一期不配置发信通道，忘记密码时在中心/服务端机器上通过命令或 journal 恢复：

1. 在服务端生成一次性短时重置码（单次有效、15 分钟过期，不要把重置码写进仓库）：
   ```bash
   bun apps/server/src/index.ts auth reset-code <email>
   ```
   也可以在登录页点击 **Forgot password?** → **Log reset code**，从中心服务日志（`journalctl` / stdout）查看刚打印的一次性重置码，然后在网页输入邮箱、重置码和新密码完成重置；重置后所有旧浏览器会话会自动失效。
2. 或者直接在服务端命令设置新密码：
   ```bash
   bun apps/server/src/index.ts auth set-password <email>
   ```
   数据库位于默认数据目录时会自动识别 `agent-desk-hub.sqlite` / `agent-desk.sqlite`，也可以显式传 `--hub` 或 `--desk`。

## 这一版有什么

- 账号与宿主机列表（Hub 模式默认首页）：登录后先看到名下绑定的宿主机，展示名称、在线/离线状态和最近心跳/上线时间；空列表提供添加宿主机引导；点进在线机器进入两栏聊天，离线机器进入后明确提示不可用（不会出现伪可发送输入框）
- 浅色两栏：左侧对话历史（Today / Last 30 Days / Older，可搜索、可折叠），右侧对话区。768px 以下不用侧栏抽屉盖住对话：会话列表、单个对话、以及还没有宿主机时的连接页各自占满一屏，返回回到列表。桌面仍是侧栏加主容器
- 界面是一块平的底板，上面放白色容器：侧栏直接放在底板上，对话、侧面板、设置内容是容器；字体为自带的 Google Sans Flex 和 Google Sans Code。输入框是两层的一个容器（项目、消息、控件都在里面），默认一行、随内容长高。设计规则见 `DESIGN.md`
- 新对话先显示居中的输入框，发出第一条消息时才创建会话
- 模型列表来自 pi：本机凭据能用的模型都会出现，选择记在浏览器
- 回复和工具输出经 SSE 实时推送，连接静默断开后会自动重连
- `bash`、`edit`、`write` 默认会先停下等你批准；输入框左下角支持三档权限切换（**Ask for approval** / **Approve for me** 自动放行工作区内普通文件修改与安全校验命令 / **Full access** 全放行。任何已登录设备都能直接切换，不要终端确认码。后台唤醒回合始终保持只读）
- 输入框的停止按钮会中断当前一轮
- 代理工作时，工具调用与中间过程归入可折叠的整轮 `Worked for …` Trace（运行中与待批准时自动展开，最终回复到达后收起），对话末尾显示实时状态与已用时间；支持通过 `send_message` 拆出独立消息段
- 后台唤醒（Wake）：支持定时提醒与检查（Schedule）、签名 Webhook、经批准的后台任务完成回调；事件先经过免打扰时段与频率预算，再由模型判断是否值得开口，需要时主动发消息并经 Web Push 推送通知
- 与 `pi` 命令行共享会话：自动发现并增量同步 `~/.pi/agent/sessions/` 下的 CLI 对话记录
- 输入框的 “+” 可以附图（也能粘贴或拖入），前提是所选模型支持图片；图片选中就上传，不压缩；原图存在 `~/.agentone/attachments/`，发送时复制到对话文件夹的 `.agentone/attachments/`，代理可以按路径裁剪原图看细节
- 视频：把视频拖进输入框，代理用 `watch_video` 提问，由一个能看视频、听声音的模型（设置 → Models → Video model，默认自动选）看完后用文字回答，并带上时间点。视频会发给这个模型的提供方，所以默认先等你批准；单次最多 50 MB
- 斜杠命令：在输入框开头打 `/` 弹出命令列表（方向键选、Enter / Tab 确认、Esc 关闭），也可以从 “+” 打开；手机上 “+” 是一个可搜索的底部抽屉。内置 `/compact`（压缩上下文，显示已用百分比）、`/model`、`/new`、`/images`、代理工作时的 `/stop`；另外列出 pi 在项目 `.pi/` 和 `~/.pi/agent` 里找到的 prompt 模板（`/name`）和技能（`/skill:name`），选中后填入输入框，发送时由 pi 展开
- 登录后才能访问接口；旧浏览器配对 cookie 升级后自动失效，重新登录即可
- 设置页（左下角菜单 → Settings）：**Account** 里登出、修改密码与管理已登录浏览器会话；**Hosts** 里查看、重命名、移除和通过 `--code` 添加宿主机；进入具体机器后还有 General、Models、Background 与 Activity
- Plugins 页（侧栏 → Plugins，`#/plugins/mcps|skills`）：这台机器上 agent 能用到的 MCP 服务器和技能，配的是 `pi` 自己读的那几个文件，所以命令行看到的一样。**MCPs**：增删改、开关、工具列表（以及工具怎么提供给模型）、粘贴 Claude Desktop / Cursor / VS Code 的 JSON 导入，还有一份常用服务器清单一键添加；需要 OAuth 的在页面里登录：经中心（如 xbots.now）连接的宿主机上，授权页在新标签打开，点授权后经中心回到这台宿主机，自动完成，不用粘贴任何东西（授权页上显示的应用名是 Agent Desk）；单机版在新标签授权后把地址栏粘贴回来，浏览器就在这台机器上时自动完成。也能登出。`env`、`headers` 里的值一律不返回，只给名字。**Skills**：用户目录、项目和包里带的技能列在一处，能开关（写的是 pi 的 `/resources` 用的过滤条目），能读 `SKILL.md` 正文，加载出错的排在最上面。任何已登录设备都能直接改配置、登录，不要终端确认码
- 管理操作（添加项目、保存或删除 API key、GitHub token、Webhook、改 MCP 服务器、登录 MCP、开关技能、安装和卸载 Agent Plugins、调高权限）：任何已登录设备直接生效，不分本机、手机还是经中心转发。终端确认码只在绑定终端时使用。账号密码和登录会话是唯一的保护，不认识的浏览器请在 Settings → Account → Signed-in browsers 里吊销
- 已登录浏览器共享事件流（`/api/events`），宿主机上线/离线与同宿主机的新建或改名对话会实时更新

### 中心与终端（多台机器）

一台**中心**统一鉴权并转发，手机和浏览器只连它（例如 `https://xbots.now`）；多台**宿主机（终端）**各自运行 agent，聊天记录只保存在各自的机器上。

```bash
# 1. 启动中心（建议配合 HTTPS 反向代理 / Cloudflare Tunnel，并设置 AGENT_DESK_PUBLIC_URL）
bun run --filter @agent-desk/web build        # 中心直接托管网页
PORT=3110 AGENT_DESK_PUBLIC_URL=https://xbots.now bun apps/server/src/index.ts hub
```

**添加一台宿主机（推荐 `--code` 流程）：**

1. 打开 `https://xbots.now` 注册 owner（或登录已有账号）。
2. 在宿主机列表点击 **Add host**（或 Settings → Hosts → **Add host…**），中心生成短时一次性绑定码与命令。
3. 在目标机器执行该命令（凭证以 `0600` 权限保存至 `~/.agentone/link.json`）：
   ```bash
   bun apps/server/src/index.ts terminal join https://xbots.now --code <CODE>
   ```
4. 在宿主机常驻启动终端代理（主动出站连接中心、本机不开端口、断线自动重连）：
   ```bash
   bun apps/server/src/index.ts terminal
   ```

- 绑定成功后宿主机立刻出现在列表中，在线状态随连接实时更新；重命名或移除宿主机在列表右上角菜单或 Settings → Hosts 中完成。
- 主机绑定完成后，宿主机上的配置管理（添加项目、API key、MCP 登录、调高权限）由任何已登录客户端直接完成，不再要确认码；绑定本身仍要一次性 `--code`。
- 不加参数启动（`bun run dev`）仍然是单机模式。

设计见 `docs/plan/accounts-and-hosts.md` 与 `docs/plan/hub-and-terminals.md`。

### 另一台机器上的项目

项目只能是终端本机的文件夹。要在另一台机器（开发机、云服务器）上干活，就在那台机器上也装一份，以终端身份绑定到中心（见上一节），agent 在它自己的机器上运行。原来"通过 SSH 远程执行工具"的远程项目已经去掉，原因见 `docs/plan/ssh-remote-projects.md`。

pi 的配置目录默认是 `~/.pi/agent`，与 `pi` 命令行共用；要单独一套，启动前设置 `PI_CODING_AGENT_DIR`。

工作目录：新数据库会建一个项目，指向本仓库根目录。用 `AGENT_DESK_WORKSPACE=/path/to/repo` 换成别的目录。

前端代码在 `apps/web/src`：`api/` 请求、`state/` 账号鉴权/宿主机/对话状态、`hooks/`、`components/{auth,hosts,layout,sidebar,chat,composer,settings,terminals}`。

服务端代码在 `apps/server/src`，按功能分目录，每个目录自带存储（`*-store.ts`）、路由（`routes.ts`）和测试：

| 目录 | 内容 |
| :--- | :--- |
| `index.ts`、`app.ts` | 启动入口（单机 / 中心 / 终端 / `auth` 管理命令）；`createApp` 创建各模块的服务并挂上路由 |
| `auth/` | 账号注册与登录、Cookie 会话、密码重置码；管理操作确认码模块（路由不再使用） |
| `agent/` | pi 会话运行时、审批规则、`send_message` 工具、演示模型 |
| `chat/` | 对话与消息的存储和接口、展示投影、与 pi 会话文件同步、附件 |
| `projects/` | 项目、本机文件夹浏览、git 分支 |
| `models/` | 模型列表、默认模型、API key |
| `wake/` | 后台唤醒：事件队列、规则、webhook |
| `schedule/` | 提醒和定时检查 |
| `tasks/` | 后台命令 |
| `video/` | `watch_video` 工具、挑选能看视频的模型、截取和压缩视频 |
| `push/` | Web Push |
| `link/` | 中心与终端：协议、中心网关、一次性绑定码、终端连接 |
| `events/` | 进程内事件分发（SSE 订阅的来源） |
| `http/` | 路由共用的东西：请求体解析、SSE、`Services` 类型；端口和 CORS 来源（`ports.ts`） |
| `db/` | SQLite 打开与迁移、id 和哈希、数据目录 |

`app.test.ts`、`background.test.ts` 是跨模块的集成测试，留在 `src/` 根目录。

## English

Agent Desk is a web console for driving a coding agent from a phone or browser. The agent is [pi](https://pi.dev), embedded through its SDK and sharing credentials with the `pi` CLI (`~/.pi/agent`, or API key env vars).

```bash
bun install
bun run dev
```

`bun run dev` is the standalone UI (Vite on port 3100, server on 3110, data in `~/.agentone`). `bun run dev:local` is the other loop: a loopback hub at `http://127.0.0.1:3110`, Vite with HMR, and this machine's terminal, all using `~/.agentone-dev` only. The first run asks you to paste the Add host `--code` into that same terminal. `bun run dev:local -- --reset` deletes `~/.agentone-dev` and exits. Neither command talks to `https://xbots.now`.

- **Login & single-owner hub:** Open the web app (`http://127.0.0.1:3100` in dev, or `https://xbots.now` in hub mode). The first account registered becomes the `owner` (in hub mode, absorbing any pre-existing unowned terminals), after which self-registration closes. Sessions use long-lived `HttpOnly; Secure; SameSite=Lax` cookies (~30 days with sliding renewal), so signing in from a new phone or browser only needs your email and password.
- **Adding a host (hub mode):** Click **Add host** on the host list (or Settings → Hosts) to generate a short-lived one-time `--code` bind command targeting `https://xbots.now`. Run `bun apps/server/src/index.ts terminal join https://xbots.now --code <CODE>` on the host machine to store its credential (`0600` in `~/.agentone/link.json`), then run `bun apps/server/src/index.ts terminal` to keep an outbound auto-reconnecting link open. Online hosts open the chat workspace scoped to that machine; offline hosts open with a clear unavailable notice. After that bind, any signed-in client manages the host directly — projects, keys, plugins, and approval modes — with no further code. The bind is the only step that uses a one-time code.
- **Password management & forgot-password recovery (no email sending in v1):** Change your password (requires current password), sign out, or revoke browser sessions in **Settings → Account**. If locked out, mint a single-use short-lived reset code on the server via `bun apps/server/src/index.ts auth reset-code <email>` (or request one to the server journal from the login screen's **Forgot password?** view), or set a new password directly with `bun apps/server/src/index.ts auth set-password <email>`. Never commit reset codes to the repository.
- **Agent workspace & storage:** `bash`, `edit`, and `write` wait for browser approval unless relaxed per chat; SQLite lives in `~/.agentone/` (`AGENT_DESK_DATA`) and pi transcripts sync with `~/.pi/agent/sessions/`. Run `bun run check` to verify formatting, lint, types, and tests.
