# Agent Desk

在自己的电脑上开一个本地控制台，用手机或浏览器驱动编码代理。代理底层是 [pi](https://pi.dev)（`@earendil-works/pi-coding-agent` SDK），在本机进程里运行。

浏览器 ↔ 本机 Hono 服务 ↔ pi agent（read / bash / edit / write / grep / find / ls）

会话、项目和配对信息写在 `~/.agentone/` 的 SQLite 里（用 `AGENT_DESK_DATA` 可改；旧版本的 `<仓库>/data/` 会在第一次启动时自动复制过来，原目录保留作备份）；pi 的对话记录（JSONL）直接写在 `~/.pi/agent/sessions/`，与 `pi` 命令行共用并自动双向增量同步，服务重启后上下文还在。

## 环境

需要 [Bun](https://bun.sh) 1.1 或更新版本，以及 pi 能用的模型凭据。服务和 `pi` 命令行共用 `~/.pi/agent`，所以下面任选一种：

- 配对后在网页的 Settings → Models 里给某个服务商填 API key（保存在 `~/.pi/agent/auth.json`）
- 装好 pi 后运行 `pi`，在里面 `/login`（订阅类登录目前只能这样）
- 或者设置环境变量，例如 `ANTHROPIC_API_KEY`、`OPENAI_API_KEY`

没有凭据时，可以用 `AGENT_DESK_DEMO=1 bun run dev` 打开一个离线演示模型，它会请求运行一次 `ls`。

## 启动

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
# AGENT_DESK_SERVER_PORT=3110  服务（Vite 把 /api 代理到这里）
```

临时改用命令行变量也行，优先于 `.env`：`AGENT_DESK_WEB_PORT=4100 AGENT_DESK_SERVER_PORT=4110 bun run dev`。旧的 `PORT` 仍可用作服务端口。

如果这两个变量已经在当前环境里（比如这个终端是从另一个 Agent Desk 里打开、或者从它的 agent 里执行的），`bun run dev` 会优先用环境里的值，`.env` 就不生效了。这时用 `bun run dev:clean`：它先把 `AGENT_DESK_WEB_PORT`、`AGENT_DESK_SERVER_PORT` 去掉再启动，端口、数据目录等全部只按本仓库的 `.env`。

`AGENT_DESK_*`（以及用作服务端口的 `PORT`）只给 desk 自己用：服务启动时先把它们从环境变量里拿出来，agent 跑的命令、侧面板终端、后台任务和 MCP 服务器都继承不到。所以在 desk 里开发另一份 Agent Desk 时，那边的 `bun run dev` 读的是它自己的 `.env`，不会用到这边的端口和数据目录。

服务启动时会在终端打印一次性配对码。在网页里输入该码，换取只存在本机的会话 cookie。码用过或过期后，终端会再打印一个新的。

分开启动：

```bash
bun run dev:server
bun run dev:web
```

测试与类型检查：

```bash
bun test
bun run typecheck
```

## 这一版有什么

- 浅色两栏：左侧对话历史（Today / Last 30 Days / Older，可搜索、可折叠），右侧对话区；窄屏下侧栏变成抽屉
- 界面是一块平的底板，上面放白色容器：侧栏直接放在底板上，对话、侧面板、设置内容是容器；字体为自带的 Google Sans Flex 和 Google Sans Code。输入框是两层的一个容器（项目、消息、控件都在里面），默认一行、随内容长高。设计规则见 `DESIGN.md`
- 新对话先显示居中的输入框，发出第一条消息时才创建会话
- 模型列表来自 pi：本机凭据能用的模型都会出现，选择记在浏览器
- 回复和工具输出经 SSE 实时推送，连接静默断开后会自动重连
- `bash`、`edit`、`write` 默认会先停下等你批准；输入框左下角支持三档权限切换（**Ask for approval** / **Approve for me** 自动放行工作区内普通文件修改与安全校验命令 / **Full access** 全放行，从非本机设备调高权限需终端确认码；后台唤醒回合始终保持只读）
- 输入框的停止按钮会中断当前一轮
- 代理工作时，工具调用与中间过程归入可折叠的整轮 `Worked for …` Trace（运行中与待批准时自动展开，最终回复到达后收起），对话末尾显示实时状态与已用时间；支持通过 `send_message` 拆出独立消息段
- 后台唤醒（Wake）：支持定时提醒与检查（Schedule）、签名 Webhook、经批准的后台任务完成回调；事件先经过免打扰时段与频率预算，再由模型判断是否值得开口，需要时主动发消息并经 Web Push 推送通知
- 与 `pi` 命令行共享会话：自动发现并增量同步 `~/.pi/agent/sessions/` 下的 CLI 对话记录
- 输入框的 “+” 可以附图（也能粘贴或拖入），前提是所选模型支持图片；图片存在 `~/.agentone/attachments/`
- 斜杠命令：在输入框开头打 `/` 弹出命令列表（方向键选、Enter / Tab 确认、Esc 关闭），也可以从 “+” 打开；手机上 “+” 是一个可搜索的底部抽屉。内置 `/compact`（压缩上下文，显示已用百分比）、`/model`、`/new`、`/images`、代理工作时的 `/stop`；另外列出 pi 在项目 `.pi/` 和 `~/.pi/agent` 里找到的 prompt 模板（`/name`）和技能（`/skill:name`），选中后填入输入框，发送时由 pi 展开
- 设备配对后才能访问接口
- 设置页（左下角菜单 → Settings）：本机信息与存储位置；Models 里管理服务商 API key、选择输入框里出现哪些模型和默认模型（写入 pi 的 `settings.json`，命令行也生效）；Background 与 Activity 管理免打扰、定时任务、Webhook、Web Push 与唤醒记录；已配对设备（可吊销）
- Plugins 页（侧栏 → Plugins，`#/plugins/mcps|skills`）：这台机器上 agent 能用到的 MCP 服务器和技能，配的是 `pi` 自己读的那几个文件，所以命令行看到的一样。**MCPs**：增删改、开关、工具列表（以及工具怎么提供给模型）、粘贴 Claude Desktop / Cursor / VS Code 的 JSON 导入，还有一份常用服务器清单一键添加；需要 OAuth 的在页面里登录（授权页在新标签打开，回来粘贴地址栏；浏览器就在这台机器上时自动完成），也能登出。`env`、`headers` 里的值一律不返回，只给名字。**Skills**：用户目录、项目和包里带的技能列在一处，能开关（写的是 pi 的 `/resources` 用的过滤条目），能读 `SKILL.md` 正文，加载出错的排在最上面。改配置、登录都算管理操作，走上面那套确认码
- 管理操作（吊销设备、添加项目、保存或删除 API key、改 MCP 服务器、登录 MCP、开关技能，以后还有装插件）：在服务端本机的浏览器里直接生效；从手机等其他设备发起时，服务端终端会打印一次性确认码，输入后只放行这一次操作。本机判断依赖 Vite 代理的 `X-Forwarded-For`（`xfwd: true`），不要换成不带这个头的代理。自己一个人用时，可以在服务端本机的 Settings → Devices 打开 **Trust paired devices**（个人模式）：配对码已经证明设备主人能接触终端，之后所有已配对设备做管理操作都不再要确认码。只有本机能打开，任何设备都能关闭；未配对的浏览器照样进不来
- 所有已配对浏览器共享一条全局事件流（`/api/events`），在别的设备上新建或改名的对话会实时出现在侧栏

### 中心与终端（多台机器）

一台**中心**统一收发，手机和浏览器只连它；多台**终端**各自运行 agent，聊天记录只保存在各自的终端上，中心只负责转发。

```bash
# 中心（可以放在独立服务器上；对外请用 HTTPS 或 Tailscale）
bun run --filter @agent-desk/web build        # 中心直接托管网页
PORT=3110 AGENT_DESK_PUBLIC_URL=https://desk.example.com bun apps/server/src/index.ts hub

# 每台终端：先加入一次。中心的控制台会打印加入码，在这里输入；中心不用开网页
bun apps/server/src/index.ts terminal join https://desk.example.com
# 之后常驻运行；终端主动连中心，本机不开任何端口，断线会自动重连
bun apps/server/src/index.ts terminal
```

- 中心可以只跑后台服务；如果它同时托管了网页，也可以在 Settings → Devices → Add terminal 里输同一个加入码。
- 侧栏顶部可以切换终端；终端离线时只显示"离线"，看不到它的对话（内容不在中心上）。
- 终端上的管理操作（添加项目、API key、调高权限）的确认码打印在**那台终端**的控制台里。
- 现在这台 Mac 直接以终端模式运行即可，已有的对话都在 `~/.agentone/`，从哪个仓库目录启动都一样。
- 不加参数启动（`bun run dev`）仍然是原来的单机模式。

设计见 `docs/plan/hub-and-terminals.md`。

### 另一台机器上的项目

项目只能是终端本机的文件夹。要在另一台机器（开发机、云服务器）上干活，就在那台机器上也装一份，以终端身份加入中心（见上一节），agent 在它自己的机器上运行。原来"通过 SSH 远程执行工具"的远程项目已经去掉，原因见 `docs/plan/ssh-remote-projects.md`。

pi 的配置目录默认是 `~/.pi/agent`，与 `pi` 命令行共用；要单独一套，启动前设置 `PI_CODING_AGENT_DIR`。

工作目录：新数据库会建一个项目，指向本仓库根目录。用 `AGENT_DESK_WORKSPACE=/path/to/repo` 换成别的目录。旧版（模拟代理）的对话数据会在升级时清掉，已配对的设备保留。

前端代码在 `apps/web/src`：`api/` 请求、`state/` 鉴权与对话状态、`hooks/`、`components/{auth,layout,sidebar,chat,composer}`。

服务端代码在 `apps/server/src`，按功能分目录，每个目录自带存储（`*-store.ts`）、路由（`routes.ts`）和测试：

| 目录 | 内容 |
| :--- | :--- |
| `index.ts`、`app.ts` | 启动入口（单机 / 中心 / 终端）；`createApp` 创建各模块的服务并挂上各模块的路由 |
| `auth/` | 设备配对、设备 cookie、管理操作确认码、个人模式 |
| `agent/` | pi 会话运行时、审批规则、`send_message` 工具、演示模型 |
| `chat/` | 对话与消息的存储和接口、展示投影、与 pi 会话文件同步、附件 |
| `projects/` | 项目、本机文件夹浏览、git 分支 |
| `models/` | 模型列表、默认模型、API key |
| `wake/` | 后台唤醒：事件队列、规则、webhook |
| `schedule/` | 提醒和定时检查 |
| `tasks/` | 后台命令 |
| `push/` | Web Push |
| `link/` | 中心与终端：协议、中心网关、终端连接 |
| `events/` | 进程内事件分发（SSE 订阅的来源） |
| `http/` | 路由共用的东西：请求体解析、SSE、`Services` 类型；端口和 CORS 来源（`ports.ts`） |
| `db/` | SQLite 打开与迁移、id 和哈希、数据目录 |

`app.test.ts`、`background.test.ts` 是跨模块的集成测试，留在 `src/` 根目录。

## English

Agent Desk is a local web console for driving a coding agent from a phone or browser. The agent is [pi](https://pi.dev), embedded through its SDK and sharing credentials with the `pi` CLI (`~/.pi/agent`, or API key env vars).

```bash
bun install
bun run dev
```

Open <http://127.0.0.1:3100> and enter the one-time code printed by the server. pi works in the repo root (override with `AGENT_DESK_WORKSPACE`). `bash`, `edit`, and `write` calls wait for approval in the browser; read-only tools run directly. Set `AGENT_DESK_DEMO=1` for an offline demo model. Admin actions (revoking devices, adding projects) apply directly from a browser on the server machine; from any other device they need a one-time code printed in the server terminal. For personal use, turn on Settings → Devices → **Trust paired devices** from the server machine: paired devices then run admin actions without a code (any device can turn it back off). Several machines: run `index.ts hub` on one (phones and browsers connect only to it) and `index.ts terminal join <hub>` then `index.ts terminal` on each machine that runs chats; chat history stays on the terminals. A project is always a folder on the machine that runs its chats; for work on another machine, run a terminal there. SQLite lives in `~/.agentone/` (override with `AGENT_DESK_DATA`; an old `<repo>/data/` is copied there on first start and kept as a backup); pi's session files are shared with the `pi` CLI under `~/.pi/agent/sessions/`.
