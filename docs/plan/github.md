# GitHub 接入：账号绑定、宿主机推送、PR 操作、GitHub 登录

状态：方案（未开工）。基于 `feat/phone-view-pr`（`3c29b90`，View PR + 粘贴 token 读 PR）。  
上级文档：`docs/plan/desk-gaps.md` D18。本文以当前代码为准，写到可以直接开工的粒度。

## 0. 要解决什么

`feat/phone-view-pr` 让手机上能看会话的 PR，但 token 是**每台宿主机**粘贴一次的，和 Agent Desk 账号无关：加一台宿主机要再配一次，hub 上换宿主机看不到。也没有任何“以我的身份操作 GitHub”的能力。

GitHub 和 desk 之间其实有两层关系，分开处理：

| 层 | 是什么 | 用来做什么 | 存在哪 |
|---|---|---|---|
| **账号层** | Agent Desk 账号 ↔ GitHub 账号（GitHub App 的用户授权） | 读 PR、建 PR、合并、评论；以后用 GitHub 登录 | 账号服务器：hub，或单机 desk 自己 |
| **宿主机层** | 这台机器自己的 git 凭据（SSH key / `gh` / https 凭据助手） | `git push` 分支（建 PR 前必须先推上去） | 宿主机本地，desk 只检测、不保存 |

做完之后：账号绑一次 GitHub，所有宿主机、所有设备都能看和操作 PR；每台宿主机只要能 push（有 SSH key 就行，不需要 `gh`）。

**不做**（本期）：GitHub Enterprise Server；GitLab（Code Review 页的按钮继续 coming soon）；接收 GitHub webhook（自部署的 desk 多数收不到）；PR 行内评论（D17）；代理自动建 PR。见 §10。

测试基线：`bun run test` 当前 server 393 + web 288 = **681**。每次提交只增不减（`AGENTS.md`）。

## 1. 现状（核对 `3c29b90`）

**账号**：`users` 表只有一个 `owner`（`role CHECK (role IN ('owner'))`），注册在 `countUsers(db) === 0` 时开放一次（`auth/account-auth.ts` `/auth/register`）。登录只有邮箱 + 密码（`loginWithPassword`）。会话 cookie `agent_desk_session`，`SameSite=Lax`。`mountAccountAuth` 在单机 desk（`app.ts`）和 hub（`link/gateway.ts`）各挂一次，各用自己的库。

**hub ↔ 宿主机**：浏览器请求 `/api/terminals/:id/*`，hub 经宿主机主动连上来的 WebSocket 转发给宿主机的 `/api/*`。转发头走白名单 `FORWARDED_REQUEST_HEADERS`（`link/protocol.ts`），设备身份由 hub 写进 `x-agent-desk-device`（`encodeDevice`）；`/api/hooks/*` 例外，转发全部头，只排除 `cookie`、`host`、`connection` 和设备头（`gateway.ts:241`）。宿主机上 `identity === 'link'`，没有自己的账号表在用。

**GitHub（本分支）**：`github/github-api.ts`（fetch 客户端、`Link` 翻页、401 → `GitHubAuthError`、限流提示）；`github/repo.ts`（解析 `origin` / `upstream`）；`github/pull-requests.ts`（找 PR、详情、文件）；`github/token.ts`（`desk_settings['github.token']` 或 `AGENT_DESK_GITHUB_TOKEN`）；`github/routes.ts`（`/api/github`、`/api/github/token`、`/api/sessions/:id/pull-request*`）。前端 Settings → GitHub（`GitHubSection` / `PhoneGitHub`，host-scoped），`use-pull-request.ts`，PR 页。

**由此得出的做法**：读写 PR 的代码（`github-api.ts`、`pull-requests.ts`、路由）不用动，只换“token 从哪来”；账号层的授权、存储、刷新是新的一块，挂在 `mountAccountAuth` 旁边，单机和 hub 共用一份实现；hub 转发时把当前账号的 token 带给宿主机。

## 2. 选型

### 2.1 GitHub App，不用 OAuth App

| | OAuth App | GitHub App（选这个） |
|---|---|---|
| 权限 | scope：`repo` = 你能看到的所有仓库读写 | 细粒度：只要 Pull requests、Contents 等几项 |
| 仓库范围 | 全部 | 只限安装了 App 的账号 / 组织 / 选定仓库 |
| 身份与仓库权限 | 绑在一起 | 分开：授权即可读 `/user`（登录用），装了 App 才能动仓库 |
| token | 不过期 | 用户 token 默认 8 小时过期，用 refresh token 续（6 个月） |

“身份和仓库权限分开”对以后用 GitHub 登录很重要：登录只要身份，不必先拿到 `repo` 那么大的权限。代价是多一步“安装 App 到仓库”，用 App 的“安装时请求用户授权”把安装和授权合成一次跳转（§4.2）。

### 2.2 谁注册 App：两种部署

| | 官方 App（内置） | 自己注册的 App |
|---|---|---|
| 谁注册 | 项目维护者注册一个公开的 “Agent Desk” App | 部署方（有固定公网地址的 hub） |
| 配置 | 无，`client_id` 写在代码里 | `AGENT_DESK_GITHUB_APP_CLIENT_ID`、`…_CLIENT_SECRET`、`…_SLUG` |
| 授权方式 | **device flow**（不需要回调地址和 secret） | 网页跳转（回调） + device flow |
| GitHub 登录 | 不提供（§7.2：device flow 登录有钓鱼风险） | 提供 |
| token 过期 | 见 §11 待确认 1 | 开启过期 + refresh |

官方 App 没有 secret、不开 webhook：token 只在用户自己的 desk 上，维护者看不到任何 token。

### 2.3 App 的配置（注册时照填）

- **Permissions → Repository**：Pull requests 读写（本期只读也够，阶段 3 要写）、Contents 只读（阶段 3 合并时改读写）、Metadata 只读（必选）、Checks 只读与 Commit statuses 只读（PR 页以后显示 CI，先申请免得用户再授权一次）。
- **Permissions → Account**：Email addresses 只读（只在“用 GitHub 注册主人账号”时用，§7.3）。
- **Callback URL**：自己注册的 App 填 `https://<hub>/auth/github/callback`（最多 10 个，开发再加 `http://localhost:3110/auth/github/callback`）。官方 App 填项目主页即可（device flow 不用）。
- 勾选 **Enable Device Flow**、**Request user authorization (OAuth) during installation**、**Expire user authorization tokens**（官方 App 视 §11 待确认 1）。
- **Webhook**：不勾 Active。
- **Where can this GitHub App be installed**：Any account。

## 3. 数据（账号服务器的库：单机 desk 的库，或 hub 的库）

新表，按现有 `CREATE TABLE IF NOT EXISTS` 方式加。

```sql
CREATE TABLE IF NOT EXISTS github_links (
  user_id            TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  github_id          INTEGER NOT NULL UNIQUE,   -- 绑定和登录都按 id，不按 login（login 可改名）
  login              TEXT NOT NULL,
  avatar_url         TEXT,
  client_id          TEXT NOT NULL,             -- 哪个 App 发的 token（官方 / 自己注册），刷新时要用同一个
  access_token       TEXT NOT NULL,             -- 加密
  access_expires_at  INTEGER,                   -- NULL = 不过期
  refresh_token      TEXT,                      -- 加密
  refresh_expires_at INTEGER,
  linked_at          INTEGER NOT NULL,
  updated_at         INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS github_oauth_states (
  state         TEXT PRIMARY KEY,               -- 32 字节随机，单次有效
  purpose       TEXT NOT NULL CHECK (purpose IN ('link', 'login', 'register')),
  user_id       TEXT,                           -- link 时是当前账号
  browser_nonce TEXT NOT NULL,                  -- 同时写进 httpOnly cookie，回调时比对（防登录 CSRF）
  code_verifier TEXT NOT NULL,                  -- PKCE
  return_to     TEXT NOT NULL,                  -- 只允许本站的 hash 路由
  expires_at    INTEGER NOT NULL                -- 10 分钟
);
```

- **加密**：AES-256-GCM，密钥是数据目录里的 `github.key`（首次生成 32 字节随机，权限 `0600`）。防的是数据库文件被单独拷走；防不了拿到整台机器的人，和 pi 的 `auth.json` 同一个级别。
- **device flow 进行中**的状态（`device_code`、`interval`、`expires_at`）只放内存，按账号一条，进程重启就重新获取验证码。
- `users.password_hash` 允许空串表示“没设密码”（阶段 4，§7.3），不改表结构：`loginWithPassword` 对空串一律失败，`verifyPassword` 不会被调用。
- 宿主机上本分支的 `desk_settings['github.token']`（粘贴的 token）保留，作为宿主机层的备用（§5.3）。

## 4. 阶段 1：账号绑定 GitHub（这个 PR）

### 4.1 服务端：`auth/github-link.ts`

挂在 `mountAccountAuth` 之后（单机 `app.ts`、hub `gateway.ts` 各调一次），全部需要登录：

| 接口 | 作用 |
|---|---|
| `GET /auth/github` | 绑定状态：`{ linked, login, avatarUrl, flows: ['web'?, 'device'], installUrl, installations: [{ account, repositories: 'all' \| n }] }`。`installations` 来自 `GET /user/installations`，缓存 5 分钟 |
| `POST /auth/github/device` | 开始 device flow：`POST https://github.com/login/device/code`，返回 `{ userCode, verificationUri, expiresIn, interval }` |
| `POST /auth/github/device/poll` | 前端按 `interval` 轮询；服务端换 token（`authorization_pending` / `slow_down` / `expired_token` / `access_denied` 原样翻译）。成功即保存并返回状态 |
| `GET /auth/github/link?return=<hash>` | 网页跳转（只在配置了 secret 和 `AGENT_DESK_PUBLIC_URL` 时可用）：写 state + cookie，302 到 `https://github.com/login/oauth/authorize?client_id&redirect_uri&state&code_challenge` |
| `GET /auth/github/callback` | 回调：核对 state 和 cookie、换 token、`GET /user`、保存，302 回 `return_to`（带 `?github=linked` 或 `?github=error&reason=`）。也接收“安装时授权”带回的 `code` + `installation_id` |
| `DELETE /auth/github` | 解绑：调 `DELETE /applications/{client_id}/grant`（有 secret 时）撤销授权，删行。阶段 4 之后：没设密码不许解绑 |

- 绑定时 `github_id` 已被别的账号占用 → 拒绝（“这个 GitHub 账号已经绑定了另一个 Agent Desk 账号”）。单主人模型下基本不会发生，但 hub 以后可能有多个账号。
- **刷新**：`githubAccess(db, userId)` 取 token；离过期不到 5 分钟就先用 refresh token 换新的（同账号并发请求共用一次刷新）；refresh 失效或 401 → 标记 `needsReconnect`，状态接口返回，前端提示重新连接。
- 绑定和解绑都清空 `github/routes.ts` 的缓存，并广播一个新事件 `{ type: 'github' }`（`GlobalEvent` 加一项），前端据此 `resetPullRequestCache()`。

### 4.2 网页跳转与安装合一

“Connect GitHub”优先走网页跳转：直接跳 `https://github.com/apps/<slug>/installations/new`。用户在 GitHub 上选账号 / 组织、选仓库、点安装，GitHub 因为勾了“安装时请求用户授权”会接着做 OAuth，带 `code` 回到 `/auth/github/callback`。一次跳转完成安装和授权。

已经装过 App 的用户（或换了设备 / 重新连接）走普通的 `login/oauth/authorize`，不再经过安装页。

### 4.3 device flow（官方 App，或 iOS 主屏 PWA）

iOS 从主屏打开的 PWA 跳到外站再回来，会落在 Safari 而不是 PWA 里，两边 cookie 不通，回调后 PWA 仍是未绑定状态。所以：`display-mode: standalone` 下即使配置了网页跳转，也用 device flow。

手机上是 Settings 里的一页（`PhoneSheet` 内）：

- 一行说明：“在 GitHub 上输入这个码”。
- 验证码 `Title 1`、等宽、居中，字间距拉开（`ABCD-1234`），可长按复制。
- 蓝色主按钮 **Copy Code & Open GitHub**：先复制，再 `window.open('https://github.com/login/device')`。
- 下面 Footnote 状态：“Waiting for GitHub…”（转圈）→ 成功后自动返回上一页，账号卡片出现；过期 → “The code expired.” + **Get a New Code**；拒绝 → “Authorization was declined.”。
- 轮询只在页面可见时进行（`visibilitychange`），回到前台立即查一次（用户刚从 GitHub 切回来）。
- 绑定成功后若 `installations` 为空，接着显示 **Install on Repositories**（打开 `installUrl`），说明“装了才能看到仓库的 PR”。

桌面是设置分区里同样的内容，验证码和按钮横排。

### 4.4 hub 把 token 带给宿主机

宿主机知道会话在哪个目录、哪个分支、remote 是什么；token 在 hub。做法：hub 转发**需要 GitHub 的请求**时，把当前账号的 access token 放进请求头 `x-agent-desk-github`（base64url JSON：`{ token, login, expiresAt }`，和 `x-agent-desk-device` 同样的编码）。

- 只对这些路径注入：`/sessions/:id/pull-request`、`/sessions/:id/pull-request/*`、`/github/host`（阶段 2）、`/sessions/:id/push`（阶段 3）。其余请求不带。
- 注入前先刷新（§4.1）。账号没绑定就不注入。
- 防伪造：普通请求走白名单本来就会丢掉这个头；`/api/hooks/*` 的“转发全部头”分支要把它加进排除列表（`gateway.ts:241`），并补测试。
- 宿主机不保存这个 token，只在这次请求里用。

另一种做法是宿主机只返回 `{repo, branch}`、由 hub 调 GitHub。不选它：读 PR、建 PR 都要拆成两段，阶段 3 的 push 仍然在宿主机上，而宿主机本来就是用户自己的机器。

### 4.5 宿主机取 token 的顺序

`github/token.ts` 的 `githubToken(db)` 改成 `githubAccess(c)`，按顺序取第一个有的：

1. 请求头 `x-agent-desk-github`（hub 转发来的账号 token）；
2. 本机账号库里当前用户的 `github_links`（单机 desk，`c.get('user')`）；
3. `desk_settings['github.token']`（宿主机上粘贴的 token，备用）；
4. `AGENT_DESK_GITHUB_TOKEN`。

返回值带上来源（`account` / `host-token` / `env`），PR 接口的 `unavailable` 文案按来源给。

### 4.6 没装 App 的仓库

GitHub App 的用户 token 只能看装了 App 的仓库。找 PR 时 `GET /repos/{o}/{r}/pulls` 返回 404，现在会当成“没有 PR”。改成：账号 token 遇到 404 时再查一次 `GET /repos/{o}/{r}`，也是 404 → 返回 `{ pullRequest: null, unavailable: { reason: 'not-installed', repo: 'o/r', installUrl } }`。

前端在会话里**不**因此出按钮（不知道这个分支有没有 PR，不该打扰）；Settings → GitHub 的 **Repositories** 组列出当前宿主机上各项目的 GitHub 仓库和状态（已安装 / 未安装 + Install），Code Review 页同样列出。

### 4.7 Settings → GitHub 改版

分区不再是 host-scoped：账号部分在 hub 上没打开宿主机时也显示。

- **Account** 组：未绑定 → **Connect GitHub**（蓝色行）；已绑定 → 头像 32px、login（Body）、“Connected · 3 repositories”（Footnote），**Manage Repositories**（打开 GitHub 上的安装设置），底部红色 **Disconnect**（action sheet 确认）。需要重连时行内红字 “GitHub needs you to connect again.” + **Reconnect**。
- **Repositories** 组（打开了宿主机时）：如 §4.6。
- **This Host** 组（打开了宿主机时）：阶段 2 的推送检测；以及“Use a Token Instead”折叠起来的粘贴 token（就是本分支现在的界面），说明“只在没有网页、或用 GitHub Enterprise 时需要”。

### 4.8 测试

server：
- `auth/github-link.test.ts`：device flow 全部分支（pending、slow_down、过期、拒绝、成功保存）；网页跳转 state 单次有效、cookie 不符拒绝、`return_to` 只接受本站 hash；`github_id` 冲突；刷新（快过期先刷、并发只刷一次、refresh 失效标记重连）；加密往返且库里没有明文；解绑撤销。GitHub 端点全部用假的 `fetch`。
- `link/gateway.test.ts` 加：GitHub 路径注入头、其他路径不注入、浏览器自带的同名头被丢掉（含 `/api/hooks/*`）。
- `github/routes.test.ts` 加：token 来源顺序；未安装仓库返回 `not-installed`。

web：`GitHubSection.test.tsx` 保留现有 3 条（粘贴 token 挪进 “Use a Token Instead”，断言不改），加：device flow 页（复制并打开、轮询成功返回、过期重新获取、只在可见时轮询）、已绑定账号卡片、Disconnect、重连提示、PWA 下走 device flow。

真实验证：用注册好的 App 在 iPhone 视口里走一遍（浅色、深色），截图拼图（`phone-adaptation` 流程）。

## 5. 阶段 2：宿主机能不能 push

### 5.1 检测：`GET /api/github/host`

宿主机上运行，结果缓存 10 分钟（`?fresh=1` 重测），每项超时 8 秒，全部设置 `GIT_TERMINAL_PROMPT=0`、`GCM_INTERACTIVE=never`，**绝不弹出任何交互或系统钥匙串对话框**：

| 检测 | 命令 | 结果 |
|---|---|---|
| git | `git --version` | 有没有 git |
| SSH key | `ssh -T -o BatchMode=yes -o ConnectTimeout=8 git@github.com` | 输出 “Hi \<login\>!” → 可用，身份 login；“Host key verification failed” → 未信任 github.com 的主机密钥（**不**自动改 `known_hosts`，给出命令让用户跑一次）；“Permission denied” → 没有可用的 key |
| `gh` | `gh auth status --hostname github.com`（装了才跑） | 登录身份；只作展示，desk 不调用 `gh` |
| https 凭据 | `git config --get credential.helper` | 只报告有没有配置，不去取凭据 |

再按每个项目的 `origin` 是 `git@`（SSH）还是 `https://` 判断这个项目该用哪种，结合账号 token 查 `GET /repos/{o}/{r}` 的 `permissions.push`，得出“这个项目能不能从这台机器推送，以谁的身份”。

SSH 身份和账号绑定的 GitHub 不是同一个人时（比如宿主机用机器人账号推），提示但不阻止。

### 5.2 界面

Settings → GitHub → **This Host**：每种方式一行（SSH key：✓ aichijimoren123；`gh`：未安装；https：未配置），下面按项目列出“可以推送 / 不能推送 + 原因”。不能推送时给出最短的修复说明（生成 key 并添加到 GitHub 的命令、`ssh -T git@github.com` 信任主机密钥），带复制按钮。

### 5.3 粘贴 token 的位置

保留，降级为宿主机层的备用（§4.7）：没有浏览器可用的无头宿主机、GitHub Enterprise（以后）、不想装 App 的人。

## 6. 阶段 3：在 desk 里建 PR、合并

### 6.1 建 PR

- 入口：手机会话页 View PR 的位置。分支领先 base 且没有 PR 时显示 **Create PR**（同样的药丸，`git-pull-request-create` 图标）。桌面在会话头部。
- 点开是一个大 sheet：标题（预填：只有一个提交就用它的标题，否则用会话标题）、正文（预填：各提交的说明）、base（默认 `worktree.baseRef` 或仓库默认分支）、Draft 开关。标题栏 **Create**。
- 服务端 `POST /api/sessions/:id/pull-request`：
  1. 工作区有未提交改动 → 拒绝（“Commit or discard the changes first.”），并提供 **Ask the Agent to Commit**（往会话发一条消息）。desk 不替用户提交。
  2. `git push -u origin <branch>`（宿主机凭据；失败原样显示 git 的错误，并链到 §5 的检测）。
  3. `POST /repos/{o}/{r}/pulls`（账号 token）。fork 时 `head` 写 `owner:branch`，建在 `upstream`。
  4. 清缓存，View PR 出现，直接推入 PR 页。
- “让代理写标题和正文”放到以后：sheet 里一个按钮，发 `/pr-description` 给代理，代理的回复填回表单。

### 6.2 PR 页上的操作

More 菜单加：**Ready for Review**（草稿时）、**Merge**（选 merge / squash / rebase，action sheet 确认；需要 Contents 读写）、**Close**；Discussion 底部加评论输入。这时把 App 权限升到 Contents 读写；已经装过的用户，GitHub 会请他们批准新权限，PR 页据 403 提示“在 GitHub 上批准 Agent Desk 的新权限”。

### 6.3 不做

desk 自动在 push 之后建 PR；代理通过 desk 的接口建 PR（代理在宿主机上照样可以自己跑 `git push` 和 `gh pr create`）；用账号 token 当 https 凭据替宿主机 push（可行，但会让 desk 管理宿主机的 git 凭据，先不碰）。

## 7. 阶段 4：用 GitHub 登录

### 7.1 流程

登录页在邮箱密码上方加 **Continue with GitHub**，只在 hub 或单机配置了自己的 App（有 secret、有 `AGENT_DESK_PUBLIC_URL`）时显示。

`GET /auth/github/login` → state（`purpose: 'login'`）+ cookie + PKCE → GitHub 授权页 → `/auth/github/callback` → 换 token → `GET /user` → 按 `github_id` 找 `github_links`：

- 找到 → 和密码登录一样新建会话（`label` 取设备名、写 `agent_desk_session` cookie）、更新该账号保存的 token，302 回应用。
- 没找到 → 302 到登录页，提示“这个 GitHub 账号没有绑定 Agent Desk 账号。先用密码登录，再到 Settings → GitHub 连接。”**不新建账号**。

### 7.2 为什么登录不用 device flow

device flow 登录有成熟的钓鱼方式：攻击者在自己设备上发起登录拿到验证码，诱导你在 GitHub 上输入，授权后登录的是他的设备。绑定时你已经登录 desk、是你自己发起的，没有这个问题；登录时没有。所以登录只走网页跳转。iOS 主屏 PWA 跳到 GitHub 再回来会落在 Safari 里，登录 cookie 写在 Safari、PWA 拿不到，等于没登录。所以 PWA 里本期不提供 GitHub 登录：按钮在 `display-mode: standalone` 下隐藏，PWA 继续用密码登录（§11 待确认 4）。

### 7.3 用 GitHub 注册主人账号（全新的 desk）

`countUsers(db) === 0` 时注册页加 **Set Up with GitHub**：`purpose: 'register'`，回调里取 `GET /user/emails` 的主邮箱建 owner（`password_hash = ''`），同时写 `github_links`。和现在的注册一样只开放一次，之后同一个按钮不出现。

### 7.4 账号设置

- Settings → Account：没设密码时，“Change Password”变成 **Set a Password**（不要求旧密码，但要求刚登录 10 分钟内，否则先重新用 GitHub 验证一次）。
- 没设密码时不许解绑 GitHub（否则进不来），Disconnect 置灰并说明。
- 密码找回（`/auth/password-reset/*`）不变。
- 远程设备上的管理操作仍走现有的 admin 确认码（`auth/admin.ts`），GitHub 登录不改变这一点。

## 8. 安全清单

- token 只在服务端：不进 `/auth/status`、`/auth/me`、任何响应体或日志；前端只看到 login 和头像。
- state 单次有效、10 分钟过期、绑定浏览器 cookie；`redirect_uri` 固定为 `AGENT_DESK_PUBLIC_URL + /auth/github/callback`；`return_to` 只接受 `#/` 开头的本站路由。
- PKCE（S256）。
- 绑定、登录都按 `github_id`；login 改名只更新显示。
- hub 注入的头只在 GitHub 路径上、浏览器发来的同名头一律丢弃。
- 加密存储（§3）；`github.key` 和数据库分开放、权限 `0600`，单独拷走数据库拿不到明文 token。
- 只申请 §2.3 列出的权限；阶段 3 再升 Contents 写。
- 解绑时撤销 GitHub 上的授权（有 secret 时）；没有 secret 的官方 App 无法从服务端撤销，界面提示到 GitHub → Settings → Applications 撤销。

## 9. 实施顺序

每步一个 PR，带测试，涉及界面的在手机视口里浅色、深色各走一遍。

| 步骤 | 内容 | 依赖 |
|---|---|---|
| 0 | 合并 `feat/phone-view-pr`（View PR + 粘贴 token） | 无 |
| 1a | `github-link.ts`：表、加密、device flow、刷新、状态 / 解绑接口；单机 desk 上的 token 顺序（§4.5） | App 的 `client_id` |
| 1b | 网页跳转 + 安装合一（§4.2）；hub 注入（§4.4）；未安装仓库（§4.6） | 自己注册的 App（secret、回调地址） |
| 1c | Settings → GitHub 改版、device flow 页、Repositories 组（§4.3、§4.7） | 1a |
| 2 | 宿主机推送检测与界面（§5） | 1a |
| 3a | Create PR（§6.1） | 1、2 |
| 3b | PR 页操作：Ready for Review、Merge、Close、评论（§6.2） | 3a，App 权限升级 |
| 4 | GitHub 登录、用 GitHub 注册主人账号、Set a Password（§7） | 1b |

## 10. 不做 / 以后

GitHub Enterprise Server（`api_url` 可配，App 要在 GHES 上另注册）；GitLab；GitHub webhook 推送 PR 状态（改用会话结束时刷新 + 打开 PR 页时刷新）；PR 合并后自动归档会话（D18 提到，等阶段 3 之后）；CI 状态显示（权限先申请，界面以后做）；`@` 引用 Issue / PR（D18）；PR 行内评论（D17）。

## 11. 待确认

1. **官方 App 的 token 过期**：GitHub 文档写刷新用户 token 需要 `client_secret`。官方 App 不带 secret，如果确实如此，device flow 拿到的 token 8 小时后就没法续，只能让用户重新输验证码。那官方 App 就**关闭** “Expire user authorization tokens”，换取不过期的 token。实施 1a 前用真实 App 验证。
2. **谁注册官方 App**：需要维护者账号（`aichijimoren123`）注册并公开，`client_id` 写进代码。不想要官方 App 也行：那就每个部署都必须自己注册，没配置时 Settings → GitHub 只显示粘贴 token。
3. **hub 多账号**：现在 hub 只有一个 owner，本方案按“每个账号一条绑定”设计，多账号时不用改表；hub 上多账号本身不在本期。
4. **iOS 主屏 PWA 里的 GitHub 登录**：§7.2 的结论是本期不提供。如果很想要，可以做“在 Safari 里登录后生成一次性码，回到 PWA 输入”，但那又回到了验证码的钓鱼问题，需要再评估。
5. **Repositories 组列哪些仓库**：本方案只列当前宿主机上项目的仓库。也可以列出 App 安装覆盖的全部仓库，但那和 desk 的项目无关，意义不大。
