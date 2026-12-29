# M2 · L5 独立工作区（git worktree）：实施方案

状态：已实现（基于 main `dfc3a6a`；实现记录见 §9）  
上级文档：`docs/plan/lody-gap.md` §4 L5、`docs/plan/desk-gaps.md` D5。本文以当前代码为准，写到可以直接开工的粒度。M2 的 L6（归档 / 置顶）、L7（分叉）另出文档。

## 0. 要解决什么

现在一个对话就在项目文件夹里干活。同一个项目开两个对话，它们改的是同一份文件：一个在改 `app.ts`，另一个跑测试时看到的是半成品；一个 `git checkout` 能把另一个的工作环境整个换掉。

L5 之后，新对话可以选“独立工作区”：desk 给它建一个 git worktree 和一条新分支，代理、Files、Changes、终端都在那里面。主文件夹和其他对话都不受影响。做完的工作留在分支上，由用户自己合回去。

**不做**（本期）：一键合并、推送和开 PR、主文件夹未提交改动带进新工作区、setup / cleanup 脚本、按项目保存的默认值。见 §8。

测试基线：`bun run test` 当前 server 284 + web 144 = **428**。每次提交只增不减。

## 1. 现状：一个对话的“文件夹”从哪来

核对 main 后，所有地方都从两个来源之一拿目录：

| 来源 | 用到的地方 |
|---|---|
| `session.workspacePath`（`SESSION_SELECT` 里 join 来的 `p.workspace_path`） | agent 的 cwd（`agent.ts` `openLive`）、审批规则（`approvalGate` → `shouldAskApproval`）、每轮改动（`recordTurnRollup`、`/api/sessions/:id/turn-changes`）、后台任务的 cwd（`tasks.ts:88`）、唤醒提示里的路径（`wake.ts:351`） |
| `project.workspacePath`（按项目 id 取） | Files（`/api/projects/:id/files`、`/file`、`/files/search`、`/files/refresh`）、Changes（`/api/projects/:id/changes`、`/patch`、`/file`）、终端（`POST /api/projects/:id/shells`）、`/commands`、插件（`plugins/routes.ts:38`）、项目列表里的分支名（`gitBranch`） |

前端：侧边面板的标签按 `panelKey(terminal, project)` 存（`side-panel-store.ts:131`）；终端列表按 `projectId` 分（`shell-store.ts`）；Files、Changes、终端三个标签都只拿 `project.id` 调接口。

pi 命令行会话的发现（`pi-session-sync.ts` `indexPiSessions`）按 JSONL 头里的 `cwd` 找项目，**找不到就用这个目录新建一个项目**（`:167-170`）。

**由此得出的做法**：第一来源只要换成“会话自己的目录”，那一列就全部自动跟过去，不用逐处改；第二来源要加一个“按哪个对话”的参数。pi 的发现规则要补一条，否则 worktree 里跑的 `pi` 会冒出一个叫 `1a2b3c4d` 的新项目。

## 2. 数据

全部是新增列，按现有 `addColumns` 做增量迁移。

`sessions`：

| 列 | 含义 |
|---|---|
| `worktree_path TEXT` | 这个对话的工作目录（代理的 cwd）。NULL = 不隔离，用项目文件夹 |
| `worktree_root TEXT` | worktree 的根（`git worktree remove` 用）。项目是仓库子目录时，和 `worktree_path` 不同 |
| `branch TEXT` | 建的分支，如 `desk/1a2b3c4d` |
| `base_ref TEXT` | 从哪条分支出来的，如 `main`；主文件夹是 detached HEAD 时为 NULL |
| `base_commit TEXT` | 出来那一刻的提交，Changes 的 Branch 模式拿它做对比基准 |

`SESSION_SELECT` 改为：

```sql
COALESCE(s.worktree_path, p.workspace_path) AS workspace_path,
p.workspace_path AS project_path,
s.worktree_root, s.branch, s.base_ref, s.base_commit
```

`SessionDTO` 加：

```ts
/** 项目文件夹。`workspacePath` 是这个对话实际干活的目录，独立工作区时两者不同。 */
projectPath: string
/** 独立工作区；null 表示直接在项目文件夹里。 */
worktree: { branch: string; baseRef: string | null; baseCommit: string; missing: boolean } | null
```

`missing`：读会话时 `existsSync(worktree_path)` 为假（用户手动删了目录、或者 `git worktree prune` 掉了）。前端据此提示下一条消息会恢复它。

## 3. 服务端

### 3.1 先做一次不改行为的重构（单独提交）

- 新增 `chat/session-root.ts`：
  - `rootOf(session)`：返回 `session.workspacePath`（已经是 COALESCE 后的值），集中一处，方便以后加别的判断。
  - `requestRoot(db, c, project)`：Files / Changes / 终端用。请求带 `session=<id>` 时，校验这个对话属于该项目（否则 404），返回它的根；不带就返回项目文件夹。
- Files、Changes 的五个接口和 `POST /api/projects/:id/shells` 改用 `requestRoot`。终端的请求体加可选 `sessionId`。
- Changes 的 `requestedTurn`（`turn` 模式）本来就带 `session`，顺手用同一个根，现在它用的是项目文件夹，对独立工作区会算错。
- 这一步不加任何数据列，所有对话的根仍是项目文件夹，现有测试应全部原样通过。新增测试只验证“带 `session` 参数时用的是会话的根”和“别的项目的会话被拒”。

### 3.2 worktree 的生命周期（`projects/worktrees.ts`）

全部用 `git -C <dir> …` 同步调用（`Bun.spawnSync`），单次超时 60 秒，失败时把 git 的 stderr 原样带进错误信息。

**创建** `createWorktree({ projectPath, sessionId, dataDir })`：

1. `git -C <projectPath> rev-parse --show-toplevel` 拿仓库根；不是 git 仓库 → 400“这个项目不是 git 仓库，不能开独立工作区”。顺带算出项目在仓库里的子路径 `sub`（通常为空）。
2. 基准：`symbolic-ref --short HEAD` 得到 `base_ref`；detached 时为 NULL。`rev-parse HEAD` 得到 `base_commit`。空仓库（还没有提交）→ 400“先提交一次再开独立工作区”。
   - 传了 `base`（某个本地分支名）时改用它：`base_ref = base`，`base_commit = rev-parse refs/heads/<base>`。不是本地分支（含以 `-` 开头的名字）→ 400“There is no branch …”。主文件夹检出的分支不变。
3. 目录：`<dataDir>/worktrees/<项目 slug>/<会话 id 去掉前缀后的前 8 位，转小写>`，分支：`desk/<同样 8 位>`。转小写是因为 macOS 的文件系统不分大小写，git 的分支名在那里可能撞车。分支已存在时加 `-2`、`-3`。
4. `git -C <仓库根> worktree add -b <branch> <目录> <base_commit>`。
5. `worktree_path = <目录>/<sub>`，`worktree_root = <目录>`。
6. **补齐 pi 的项目配置**：项目文件夹里的 `.pi/`、`.agents/` 如果 git 不跟踪（`git ls-files` 查不到），worktree 里就没有，项目级的 skill 和 MCP 配置会消失。对这两个目录，worktree 里不存在时建符号链接指回项目文件夹，并把它们写进仓库的 `info/exclude`（worktree 共用主仓库的 exclude），避免出现在 git status 里。
7. 主文件夹里**未提交的改动不带过去**。界面上写明（§4.1）。

**删除** `removeWorktree(session)`，删除对话时调用（`DELETE /api/sessions/:id`）：

1. 还有别的对话用同一个 `worktree_root`（见 3.4 的命令行会话）→ 只解除关联，不动目录。
2. `git status --porcelain` 非空 → 先把改动提交到这条分支：`git add -A && git commit --no-verify -m "desk: save work before removing the worktree"`。没配置 git 身份时用 `-c user.name="Agent Desk" -c user.email=desk@localhost`。
3. `git worktree remove --force <worktree_root>`，再 `git worktree prune`。
4. **分支永远不删**。接口返回 `{ branch, saved: boolean }`，前端提示“工作区已删除，改动在分支 desk/1a2b3c4d 上”。
5. 任何一步失败只记日志，不阻止删除对话（目录留在原处，下次 `prune` 清理）。

**恢复** `POST /api/sessions/:id/worktree/restore`：目录丢了但分支还在 → `git worktree add <目录> <branch>`（不加 `-b`）。分支也没了 → 409“分支 desk/xxx 已不存在”。

### 3.3 接口

- `GET /api/projects/:id/branches`：`{ current, branches }`，本地分支按最近提交时间倒序（`for-each-ref --sort=-committerdate refs/heads`），供“从其他分支新建工作区”选择。不是 git 仓库时为空数组。
- `POST /api/sessions` 加可选 `worktree: true`，以及可选 `worktreeBase`（本地分支名，只在 `worktree: true` 时生效）。为真时在 `createSession` 之后立刻建 worktree，失败则回滚删掉这条会话并返回错误，不会留下半截对话。返回的 `session` 已带 `worktree` 字段。
  - 同步完成。普通仓库 `worktree add` 在一秒内；大仓库检出可能要几秒，前端发送按钮这期间显示进行中（§4.1）。超过 60 秒按失败处理。见 Q5。
- `DELETE /api/sessions/:id`：多返回 `worktree: { branch, saved } | null`。
- `POST /api/sessions/:id/worktree/restore`：见上。
- Files / Changes / 终端：见 3.1。
- Changes 的 `branch` 模式：对独立工作区的对话，对比基准用 `base_commit`（新分支没有 upstream，`branchBase` 会退到 `origin/HEAD`，算出来的范围不对）。`ChangeList` 已有的 `base` 字段显示 `base_ref ?? 短提交号`。
- 会话的 live pi 实例在 `openLive` 时取 cwd，`workspacePath` 已经是 worktree，**agent 不用改**。审批规则也一样：独立工作区里，改主文件夹的文件算“工作区外”，`auto` 模式会来问，这正是隔离要的。

### 3.4 pi 命令行会话

- **desk 建的对话**：pi 按 cwd 把会话文件放在 `<agentDir>/sessions/<编码后的 worktree 路径>/`。desk 靠 `pi_session_file` 找回，不受影响。
- **用户在 worktree 里直接跑 `pi`**：`indexPiSessions` 里，`cwd` 在 `<dataDir>/worktrees/` 下面时，按 `worktree_path` 找到那个对话，新会话挂到**同一个项目**，并复制它的 `worktree_*`、`branch`、`base_*` 字段（共用这个工作区）。找不到对应对话（原对话删了但目录还在）→ 跳过，不建新项目。
- 这样 3.2 的删除需要“还有别人用就不删”的判断。

### 3.5 其他

- 后台任务（`tasks.ts`）、唤醒提示（`wake.ts`）、每轮改动都用 `session.workspacePath`，自动跟过去，不用改。
- 插件页（`plugins/routes.ts`）仍按项目文件夹：MCP、skill 是项目的配置，不是某个对话的。
- 中心模式：worktree 建在终端那台机器上，接口经现有的请求转发，gateway 不用改。

## 4. 前端

### 4.1 新对话时选择

- 输入框上方的上下文行里，项目后面的分支标签（`BranchLabel`）在新对话时变成一个可点的选择，两项：
  - **在 `main` 上工作**（默认）：直接用项目文件夹。
  - **新建工作区**：从 `main` 的最新提交开一条新分支。说明文字：“主文件夹里未提交的改动不会带过去。”
  - **从其他分支新建工作区**（New worktree from…）：列出其他本地分支（每次打开选择时重新拉取），选中后新工作区从那条分支的最新提交开出。桌面是子菜单；手机是同一个抽屉里的第二页（左上角返回，超过 6 条带搜索）。所选分支只记在内存里，不写 localStorage（分支可能下次就没了）。
- 项目不是 git 仓库时没有这个选择（`project.branch` 为空时，分支标签本来就不显示）。
- 选择按项目记在浏览器里（localStorage `agent-desk.worktree-default`），下次新对话沿用。见 Q1。
- 手机：同一个分支标签，点开是底部抽屉，三行（在 `main` 上工作 / 从 `main` 新建工作区 / 从其他分支新建工作区…），不带说明文字；每行下面一条从文字起头的细线，最后一行没有。当前项打勾。
- 发出第一条消息时，`createSession(projectId, approvalMode, { worktree, base })`。建工作区期间发送按钮保持进行中；失败时错误显示在上下文行右侧，草稿保留。

### 4.2 对话里

- 上下文行（桌面）和手机对话页顶栏标题下方：独立工作区的对话显示 `⎇ desk/1a2b3c4d`，点开菜单：
  - 复制分支名
  - 复制合并命令：`cd <项目文件夹> && git merge --squash desk/1a2b3c4d`
  - 复制工作区路径
- 工作区目录丢失（`worktree.missing`）：输入框上方一条提示，说明下一条消息会从哪个分支重新检出，也可以先点“恢复”。发送照常可用（§10）。
- 侧栏的对话行：独立工作区的对话在标题前加一个分支小图标。

### 4.3 侧边面板跟着对话的根走

- `panelKey(terminal, project)` 改为 `panelKey(terminal, project, root)`，`root` 是 `session.worktree ? session.id : 'main'`。不用独立工作区的对话照旧共用一套标签；每个独立工作区的对话一套。localStorage 里旧的 key 在读回时视为 `'main'`，不丢标签。
- Files、Changes、终端三个标签调接口时带上 `session`（`sessionId`）参数；没有当前对话（新对话页）时不带。
- `shell-store` 的分组从 `projectId` 改为 `projectId + root`，`ShellDTO` 加 `sessionId: string | null`。
- 删除独立工作区的对话时，结束它的终端（服务端在 `removeWorktree` 前关掉 `cwd` 在 worktree 里的 shell）。

## 5. 提交拆分

| # | 提交 | 内容 |
|---|---|---|
| 1 | `refactor(server): a chat's folder comes from the chat` | 3.1。不加数据，不改行为 |
| 2 | `feat(worktrees): a chat can work in a git worktree of its own` | 2、3.2–3.5 |
| 3 | `feat(web): start a chat in its own worktree, and the side panel follows it` | 4 |
| 4 | `docs: worktrees in DESIGN.md and lody-gap progress` | DESIGN.md 补“独立工作区”一节；`lody-gap.md` §1 更新 D5 |

## 6. 测试

建一个临时 git 仓库的 fixture（`fixtures/git-repo.ts`：`git init`、两个文件、一次提交、`main` 分支），供下面复用。

**`projects/worktrees.test.ts`（单元）**
- 创建：目录和分支都在，`worktree_path` 里有仓库文件；分支从 `base_commit` 出来。
- 主文件夹有未提交改动：新工作区里看不到。
- 分支名冲突加后缀。
- 项目是仓库子目录：`worktree_path` 指向 worktree 里对应的子目录。
- 不是 git 仓库、空仓库：各自的错误信息。
- 未跟踪的 `.pi/` 被链接进 worktree，且不出现在 `git status` 里。
- 删除：干净时直接删目录；有改动时先提交到分支再删，`saved: true`；分支始终保留。
- 恢复：目录删掉后能从分支重建。

**`chat/worktree.test.ts`（应用级，faux provider，`approvalMode: 'full'`）**
- `POST /api/sessions { worktree: true }`：返回的会话带 `worktree`；代理 `write` 的文件落在 worktree，主文件夹没有。
- Files、Changes 带 `session` 参数：看到的是 worktree 里的改动；不带参数看到的是主文件夹（没有那次改动）。
- Changes `branch` 模式：基准是 `base_commit`。
- 终端带 `sessionId`：`pwd` 是 worktree。
- 两个独立工作区的对话同时写同名文件，互不覆盖。
- 删除对话：目录没了，分支上有那次提交，返回 `{ branch, saved: true }`。
- 在 worktree 目录里产生的 pi 命令行会话：归到原项目、共用工作区，没有新建项目；删除其中一个对话时目录还在。
- 非 git 项目 `worktree: true`：400，且没有留下会话。

**前端**
- `side-panel-store`：同一项目的两个独立工作区对话各有一套标签；旧 key 读回为 `main`。
- 新对话的分支选择：选“新建工作区”后 `createSession` 带 `worktree: true`；非 git 项目不显示。
- 对话里的分支菜单：三个复制项的文字。

现有测试不删、不跳过。第 1 个提交后所有断言应原样通过；如有非改不可的，在提交说明里逐条写。

## 7. 验收

- 每次提交前 `bun run check` 全过，用例数不少于上一次（起点 428）。
- 真机走一遍：同一个项目开两个独立工作区的对话，各让代理改同一个文件并跑测试，互不影响；Files、Changes、终端在两个对话间切换时各显示各的；删掉其中一个后分支还在，复制的合并命令在终端里能用。
- 桌面和 390px 手机宽度各看一遍：分支选择、对话里的分支菜单、工作区丢失的提示。

## 8. 待决问题

- **Q1 默认开还是关？** 本文：默认关，按项目记住上次的选择（存在浏览器里）。如果你大多数时候都想隔离，可以改成 git 仓库默认开。
- **Q2 工作区放哪？** 本文：`~/.agentone/worktrees/<项目>/<id>`，好管理、不弄脏项目的上级目录。代价是在编辑器里打开不直观，靠“复制工作区路径”补。另一种是放在项目旁边（`../<项目>.desk/<id>`）。
- **Q3 主文件夹未提交的改动要不要带过去？** 本文：不带，界面写明。要带的话可以 `git stash create` + 在新工作区 `stash apply`，但冲突时不好处理，建议以后再说。
- **Q4 删除对话时工作区怎么处理？** 本文：有改动先自动提交到分支，再删目录，**分支一律保留**，不会丢工作。代价是分支会越积越多，需要用户自己清（以后可以在 L6 归档里做“清理已合并的分支”）。
- **Q5 建工作区要不要改成后台进行？** 本文：同步，普通仓库一秒内。遇到检出很慢的大仓库，再改成先建会话、状态显示“正在准备工作区”，第一轮等它好了再开始。
- **Q6 setup 脚本（装依赖、拷 `.env`）？** 本文不做：新工作区里没有 `node_modules`、没有被 gitignore 的 `.env`，需要时让代理自己装。要做的话需要一个项目设置界面（现在没有）来存脚本，并且是管理员操作（会执行任意命令），建议作为 L5 之后的单独一项。
- **Q7 一键合并？** 本文只给复制命令。一键合并要求主文件夹干净、处理冲突，建议放到 L6 之后再看。

## 9. 实现记录

和上面设计不同的地方，以代码为准：

- **手机上分支不放在标题下面**，而是放进对话页右上角 More 菜单：复制分支名、复制合并命令。改顶栏的高度会牵动整个对话页的留白，收益不大。桌面上仍在输入框上方的上下文行。
- **终端只在对话有独立工作区时才记 `sessionId`**。不隔离的对话开的终端仍属于项目文件夹，前端判断“这是谁的终端”只看它是否为空。
- **Changes 的请求在所有模式下都带 `session`**（不只是 turn 模式）。不隔离的对话带上也读项目文件夹，结果不变。
- **Branch 模式的基准**作为可选参数传给 `git-changes.ts` 的三个函数，没有给分支设 upstream（设 upstream 会改变用户在 worktree 里 `git pull` / `git push` 的行为）。
- **侧栏的对话行没有加分支图标**（§4.2 最后一条），留到 L6 归档改侧栏时一起看。
- **新增测试工具**：`fixtures/git-repo.ts`（临时仓库）、`fixtures/test-desk.ts`（带登录和请求函数的 desk）。旧测试文件保持自己的搭建代码不动。
- 在隔离的 desk（演示模型、临时数据目录）上实际走过一遍：选择、建工作区、分支标签、终端开在工作区、切到新对话时面板回到项目文件夹。手机 More 菜单没能用自动化浏览器点开，靠组件测试覆盖。

## 10. 释放存储空间（Settings → Worktrees）

§8 Q4 的后续。独立工作区是一份完整的检出，代理装过依赖、跑过构建之后往往几百 MB；对话不删，目录就一直占着。现在可以只释放目录、保留对话：

- **释放**：和删除对话时一样（§3.2），先把目录里剩下的改动提交到分支，再 `git worktree remove`；**对话和分支都留着**。对话的 `worktree.missing` 随之为真，下一条消息会从分支重新检出（见下）。释放前关掉 cwd 在其中的终端，卸载这些对话的 pi 实例；有对话正在跑（一轮或后台任务）或有浏览器开着那里的终端时拒绝（409）。
- **释放后继续对话**：直接发消息就行。服务端在放附件、启动代理之前先恢复目录（`bringBackWorktree`），后台唤醒和压缩也走这里；恢复不了（分支已删、分支正在别处检出）就拒绝这条消息并说明原因，草稿退回输入框。
  - **回到释放时的分支**：代理常会切到自己的分支（`feat/xxx`）提 PR，所以释放时把当时所在的分支写回 `sessions.branch`，不用创建时的 `desk/xxx`。不在任何分支上（detached HEAD，包括 rebase 做到一半）时，先建 `desk/<目录名>-2` 指住那里的提交，否则目录一删就没有名字能找到它们。删除对话同样处理。
  - **代理知道少了什么**：释放时往它的 pi 会话里写一条只给模型看的说明：没提交的改动在哪个分支，被 git 忽略的文件（依赖、构建产物、本地 `.env`）没有回来。
- **没有对话认领的目录**（删除对话时移除失败、或数据库重置留下的）：照样列出，通过 worktree 自己的 git 目录（`--git-common-dir`）提交并移除。git 已不认识的目录（仓库被移走或删掉）无法保存，只有用户明确选择“Delete, unsaved”（`discard: true`）才删。
- **只能手动**：不做定时扫描、不做按天数自动释放。
- **列表立刻返回，大小随后到**：`GET /api/worktrees` 只读数据库和目录，不等 `du`；还没量过的 `bytes` 为 `null`（界面显示 Measuring…）。服务端在后台一次量一个目录，量好一个广播一次 `worktrees`，结果留在内存里，对话之后又有活动才重新量。列表按最后活动时间排，最久没动的在前，大小陆续到达时顺序不变。前端不自己改列表，收到会影响它的事件（`worktrees`、`session`、`session-deleted`、`tasks`、`shells`、`hello`）就重读。
- **释放分两步，失败时列表说实话**：
  1. 目录移到 `worktrees/.trash/`，git 注销它。这一步要么全成，要么不变：移不动、或 git 拒绝（worktree 被锁），目录留在原处，照样列出。成功后那一行立刻消失，对话可以恢复。
  2. 在子进程里删文件（`rm -rf`），服务端不卡。接口等删完才返回，所以 “Freed” 只在空间真的释放后出现；期间页面显示 Deleting its files…，别的行可以照常操作。
  删不掉的（权限、有进程还在写）回到列表，写明原因（`stuck`），大小按剩下的重新量，可以 Try again。磁盘上的 `.trash` 就是待删记录：服务启动时、删除对话后都会再删一遍，中途停机不会留下看不见的残留。进 `.trash` 之前没提交的改动已经提交（或用户选了 Delete, unsaved），所以里面的东西随时可以删。
- **接口**：`GET /api/worktrees`（每个目录：所在分支、项目、对话、`du` 量出的大小、最后活动时间、是否在用）、`POST /api/worktrees/release { root, discard? }`（只接受列表里的目录）。释放后、量好一个目录后、浏览器打开或离开终端时广播 `worktrees` 事件。
- **代码**：`chat/worktree-manager.ts`（列出、释放）、`chat/worktree-routes.ts`、`projects/worktrees.ts` 新增 `removeLooseWorktree`、`worktreeBranch`、`folderBytes`；前端 `components/settings/WorktreesSection.tsx`。
