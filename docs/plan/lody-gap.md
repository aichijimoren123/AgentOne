# 对照 Lody：下一阶段补齐方案

状态：草案，待评审（2026-12-01，基于 v0.8.1）；M1 进度更新于 2026-12-08（L1、L2、L4 完成，L3 暂缓）  
来源：<https://lody.ai/llms-full.txt>（Lody 英文文档全集，约 60 页）  
关联：`docs/plan/desk-gaps.md`（D1–D21，第一版对照）、`docs/plan/orca-gap.md`、`docs/plan/changes.md`、`docs/plan/bot-model.md`

## 0. 这份文档做什么

`desk-gaps.md` 已经按 Lody 列过一遍差距（D1–D21）。三周过去，Changes、Files、终端、思考档位都做了，剩下的还没动。本文：

1. 核对 D1–D21 的实际进度（§1），修正两处过时的判断；
2. 补上 Lody 文档里有、D1–D21 没写到的细节（推送分类、定时发送、对话内搜索、↑ 召回、改动标记等）；
3. 重新排成 5 个里程碑（§2）。**M1 写到可以直接开工**（§3），M2–M3 写到接口和数据层（§4、§5），M4–M5 只给方向。

**定位不变**：本机、单人、基于 pi；手机或浏览器驱动。`desk-gaps.md` §0 的原则全部沿用（先用 pi 现成 API、手机优先、危险操作走 admin 确认、测试只增不减）。

**不做**（和 `desk-gaps.md` §0 一致）：团队与成员、端到端加密与权限账本、会话移交给同事、ACP（多运行时后来以原生协议接入 Codex 的方式做了，见 `codex-runtime.md`）、GitHub App、Magpie、订阅额度显示（pi 拿不到 Claude/Codex 订阅窗口）。

**修正两处旧判断**

- `desk-gaps.md` D1 说“pi 1.5.1 没有公开清空队列的 API”。不对：`AgentSession.clearQueue()` 存在，会返回还没送达的 `{ steering, followUp }` 文本；另外有 `queue_update` 事件，用户消息送达时会发 `message_start`（`role: 'user'`）。L1 用得上。
- `changes.md` 的“某一轮 = 这一轮写过的文件 ∩ 未提交改动”有个已知缺口：提交之后这一轮的 diff 就看不到了。Lody 是按轮做快照。本文不在 M1–M4 改它，放进 M5（L19）。

## 1. 进度核对

| desk-gaps | 能力 | 现状（v0.8.1） | 本文 |
|---|---|---|---|
| D1 | 工作中插话 | **已做**（L1，`33f16be`）：steer / followUp、停止回填、撤回单条、重启标 dropped；见 `lody-m1.md` §4 | L1 ✅ |
| D2 | 推送、https、PWA | 推送**已做**（L2，`94063bc`）：完成 / 审批 / 出错三种，按设备开关，只拦正在看的对话。PWA manifest 与 https 文档（L3）暂缓 | L2 ✅、L3 暂缓 |
| D3 | 每轮改动 | 已做（`changes/`、`ChangesTab`、`FilesChangedCard`），按 git 未提交改动计算 | L19 补快照 |
| D4 | 文件面板 | 已做：只读、项目级、快速打开。缺改动标记、Markdown 预览、折行、文件内查找 | L11 |
| D5 | worktree 隔离 | **已做**（L5，见 `lody-m2.md`）：新对话可选独立工作区；Files、Changes、终端跟着对话走；删除时改动存到分支、分支保留；丢失可恢复。setup 脚本和一键合并未做 | L5 ✅ |
| D6 | 归档、置顶、分叉、侧问、复制 | Side Chat 死入口已收掉（L4，`bd57ea9`）；侧问下调优先级。归档、置顶、分叉、复制仍未做 | L4 ✅、L6、L7、L8 |
| D7 | @ 引用 | 未做（只有 `/`） | L9 |
| D8 | 任意文件附件 | 只收图片：4 种格式、每条 6 张、每张 8 MB（`chat/attachments.ts`） | L10 |
| D9 | 代理发回图片和文件 | 未做。工具结果里的图片在投影时变成 `[image]`（`pi-session-sync.ts:60`），界面上看不到 | L10 |
| D10 | 思考档位 | 已做（ModelPicker 的 Effort） | — |
| D11 | 上下文和用量 | 只有 `/` 菜单里的上下文百分比；没有 token 和费用记录 | L12 |
| D12 | 搜索、命令面板 | ⌘K 只是打开侧栏、按标题搜对话；没有对话内搜索 | L8、L17 |
| D13 | dev server 预览 | 未做 | L15 |
| D14 | 提问卡片 | 未做 | L14 |
| D15 | 导入 pi 命令行会话 | 已做，而且是双向增量同步（`pi-session-sync.ts`），比原设计更好 | — |
| D16 | 内嵌终端 | 已做（xterm + `shells/`）；网页和手机上也能用，Lody 只有桌面端有 | — |
| D17 | diff 行内评论 | 未做 | L16 |
| D18 | GitHub | 未做 | 不在本文 |
| D19 | 预设（角色） | 未做 | L18 |
| D20 | 空闲会话回收 | 未做（`lives` 只在删除会话时清理） | L18 |
| D21 | 在编辑器中打开、自定义快捷键 | 未做 | L17 |

## 2. 里程碑

| 里程碑 | 编号 | 内容 | 目标 | 工作量 |
|---|---|---|---|---|
| **M1 手机上能放心用** | L1 | 工作中插话 / 排队 | 不用等它干完才能说话 | 中 |
| | L2 | 完成 / 等审批 / 出错 三种推送，按设备开关 | 离开屏幕也知道该回来了 | 中 |
| | L3 | PWA manifest、iOS 提示、https 文档 | 手机能装到主屏、能收推送 | 小 |
| | L4 | 收掉死入口（Side Chat） | 不让用户点到 “coming soon” | 小 |
| **M2 并行不打架** | L5 | worktree 隔离 | 同一项目同时开多个对话 | 大 |
| | L6 | 归档 / 恢复 / 置顶 | 侧栏不再越来越长 | 中 |
| | L7 | 分叉；侧问（Side Chat）已下调优先级，只保留方向 | 换个方向试，不污染主线 | 大 |
| **M3 输入输出顺手** | L8 | 对话内查找 ⌘F、复制消息/整段对话、↑ 召回 | 长对话里找得到、拿得走 | 小 |
| | L9 | @ 文件 / @ 对话 / $ 技能 | 少打路径 | 中 |
| | L10 | 任意文件附件；代理发回图片和文件 | 手机上看截图、拿结果 | 中 |
| | L11 | 文件查看器：改动标记、Markdown 预览、折行、查找 | 手机上审阅更方便 | 小 |
| **M4 看得清、约得到** | L12 | token 与费用记录、每轮脚注、Usage 页 | 知道花了多少 | 中 |
| | L13 | 定时发送（输入框里约一个时间发出） | 晚上排好，早上看结果 | 中 |
| | L14 | 提问卡片 `ask_user` | 代理能问选择题 | 中 |
| **M5 方向**（各自单独出文档） | L15–L19 | 预览与批注、diff 行内评论、命令面板与快捷键、角色预设与空闲回收、每轮快照 | — | — |

顺序依据：M1 的四项都是“现在用着会卡住”的地方，而且都不依赖别的项。M2 的 worktree 会改动 Files、Changes、终端三处的根目录，必须在 L9（@文件）、L11（改动标记）之前定下来。

---

## 3. M1 详细设计

### L1 工作中插话 / 排队

**现状**：用户在代理工作时发消息，`agent.startTurn`（`agent.ts:803`）只有在当前是唤醒回合时才接住并排队（`queued` 一次只能存一条）；其他情况返回 409。前端在 `isWorking` 时禁用发送（`Composer.tsx:122` 的 `busy`）。

**pi 提供的能力**（`agent-session.js`，1.5.1）

- `session.prompt(text, { images, streamingBehavior: 'steer' | 'followUp' })`：`isStreaming` 为真时不开新回合，而是放进队列，立刻返回。
  - **steer**：当前这次工具调用结束后送进上下文，模型马上看到。
  - **followUp**：代理没有工具要调、也没有待送的 steer 时才送，相当于“这一轮做完再说”。
- 两种都在**同一次** `prompt()` 调用里处理完，所以 `runTurn` 会一直等到队列清空才 settle，`running` 和 `working` 状态不用改。
- 送达时会发 `message_start`（`role: 'user'`），pi 按**文本**把它从队列里移除。
- `clearQueue()` 返回所有没送达的文本，并清空队列。`abort()` **不会**清队列。

**服务端**

- `POST /api/sessions/:id/messages` 增加可选的 `delivery: 'steer' | 'followUp'`，空闲时忽略。
- `agent.startTurn` 分三种情况：
  1. **空闲**：照旧。
  2. **用户回合进行中**（`live.session.isStreaming`）：
     - 插入用户行，`status: 'pending'`，新列 `queued` 记 `steer` 或 `followUp`，并推送给前端。
     - 调 `live.session.prompt(text, { images, streamingBehavior })`。
     - 在 `live.queuedRows` 里记下 `{ id, text, delivery }`。
     - 返回 `{ userMessage, queued: true, delivery }`，HTTP 202。`queued: true` 保持不变，旧断言不受影响。
  3. **唤醒回合或压缩进行中**：沿用现在“结束后再发”的做法，但 `queued` 从一条改成数组，允许排多条；压缩期间也不再 409。这种情况按 `followUp` 算（`delivery` 返回 `followUp`）。
- **送达**：`handleEvent` 收到 `message_start` 且 `role === 'user'` 时，按文本匹配 `live.queuedRows` 里的第一条，然后：
  - `moveMessageToEnd(db, id, 'complete')`，清掉 `queued`，推送；
  - 这条用户行就排在代理已经写出的内容后面，顺序和 pi 的上下文一致。
- **等审批时发消息**：这次工具还在等用户点按钮，steer 送不进去（要等工具结束）。这时**仍然返回 409**，提示改成“有个工具在等你批准，先处理它，或者点停止”（比现在的“代理还在工作”清楚）。这样做的好处是不会因为用户打了一句话就把正在等审批的命令否掉；`app.test.ts:448` 那条断言（409）也不用动。另一种做法是自动拒绝这次调用再插话，取舍见 Q2。
- **停止**：`agent.abort` 先调 `clearQueue()` 再 `abort()`，以免没送达的消息漏到下一轮。没送达的用户行删掉，广播 `message-removed`；它们的文本放进 abort 的返回值 `{ returned: string[] }`，由按停止的那台设备放回输入框。图片不放回，提示“N 张图片没有发出”。
- **撤回单条**：pi 不能删队列里的单条，所以 `DELETE /api/sessions/:id/queued/:messageId` 的做法是：
  1. `clearQueue()` 拿回全部；
  2. 去掉要撤回的那条；
  3. 其余的按原顺序重新 `prompt(..., { streamingBehavior })`。
  - 如果那条已经送达，返回 409“已经送达”。
- **服务重启**：`settleInterruptedWork` 会把 `pending` 改成 `complete`。对 `queued IS NOT NULL` 的行改为保留文本，标 `queued = 'dropped'`，界面上显示“没有送达（服务重启了）”，带复制按钮。
- **和 pi 同步的关系**：有排队行时会话是 busy，`discoverPiSessions` 会跳过它，所以排队行不会在重建时被抹掉；停止和撤回时又会先把这些行清掉。中心和终端模式下走现有的请求转发，不用额外处理。

**界面**

- 工作中输入框**可以输入**。有内容时右侧按钮是发送，没内容时是停止，两个不同时出现。有工具在等审批时，发送按钮不可用，输入框下方写“先处理上面的审批”，草稿保留。
- **Enter = 插话（steer）**，**⌘/Ctrl+Enter = 排到本轮结束后（followUp）**。手机上长按发送按钮，弹出两个选项。
- 排队中的用户行用浅色显示，带一个小标签“插话 · 等待送达”或“排队 · 本轮结束后”，以及“撤回”按钮。
- 停止后，没送达的文本回到输入框（已有草稿就接在后面）。

**数据**：`messages.queued TEXT NULL`，取值 `steer`、`followUp`、`dropped`。

**测试**（`app.test.ts`，用 faux provider 构造一个会调工具的慢回合）

- 工作中发 steer：消息先是 pending，然后在 tool result 之后变成 complete；模型下一次请求的上下文里带上了这条消息。
- followUp 在最后一条回复之后才送达；同一次 `prompt` 结束后会话 settle。
- 停止后排队行被删除，`returned` 带回文本，下一轮的上下文里没有它们。
- 撤回一条，其余仍按顺序送达；撤回已送达的返回 409。
- 等审批时发消息：返回 409，提示语是“有个工具在等你批准”。
- 唤醒回合中发两条，都在唤醒结束后依次发出（原来只能排一条）。
- 原有“工作中发消息返回 409”的用例**不删**。唯一要改的是 `background.test.ts:120`：唤醒回合里发第二条，断言从 `409` 改成 `202`（这正是本项要打开的行为）。`body.queued` 仍是 `true`，`status` 仍是 `pending`，这两条断言不动。

### L2 三种推送

**现状**：`createPusher` 和 `notify` 在 `app.ts:123-128`，只有唤醒的 `onNotified` 会用到；终端模式下通过 `link` 的 `notify` 帧交给中心推送（`gateway.ts:256`）。service worker 在任何 Desk 窗口处于前台时都不弹通知（`sw.js`）。

**触发**（新文件 `apps/server/src/push/turn-notify.ts`，Desk 侧）

| 种类 | 什么时候 | 标题 / 正文 |
|---|---|---|
| `finished` | 用户回合 settle，并且不是用户自己点了停止（`lastStop.reason !== 'aborted'`） | 对话标题 / 最后一条回复的前 120 字（`plainPreview`） |
| `approval` | 审批卡片出现（`approvalGate` 里 `updateToolMessage(..., 'pending')` 之后） | 对话标题 / “想运行：`<命令前 80 字>`” 或 “想修改：`<路径>`” |
| `error` | `failTurn`，或回合以 `lastStop.reason === 'error'` 结束 | 对话标题 / “出错了：`<错误前 120 字>`” |

- agent 增加回调 `onTurnSignal?(signal: { kind, sessionId, text })`，在上面三处调用；`createApp` 把它接到 `turn-notify`。不订阅 hub，因为 hub 的 `session` 事件分不出是什么原因结束的。
- 唤醒回合不走这里，仍由 `onNotified` 推送，两边不会重复推。
- `PushMessage` 增加 `kind: 'finished' | 'approval' | 'error' | 'wake' | 'test'`；`tag` 统一用 `session:<id>`，同一个对话的新通知覆盖旧的（审批通知用 `session:<id>:approval`，不会被“完成”盖掉）。
- 很短的回合（不到 10 秒）不推送 `finished`：这种情况人多半还盯着屏幕，service worker 也会拦。

**按设备开关**

- `push_subscriptions` 增加 `events TEXT`（JSON 数组，默认四种全开）。`pusher.notify` 只发给订阅了这个 `kind` 的设备。`test` 总是发。
- 终端模式：`notify` 帧带上 `kind`，由中心按自己那边的订阅过滤。旧版终端不带 `kind` 时按 `wake` 处理。
- Settings → Notifications 在总开关下面加四个开关：回复完成、需要审批、出错、后台消息。改的是**这台设备**的订阅，这样手机全开、电脑只开审批是可以的。

**只在没看着这个对话时才弹**

- 现在只要有 Desk 窗口在前台，所有通知都会被拦。改成：页面在激活的对话变化时，向 service worker `postMessage({ type: 'viewing', sessionId })`。service worker 记在内存里，只拦**正在看的那个对话**的通知。
- service worker 被系统回收后内存会丢，这时退回现在的规则：有前台窗口就拦。宁可少弹一条，也不重复打扰。

**测试**（`turn-notify.test.ts`，用假的 pusher）：三种都能触发；用户停止不推；短回合不推 `finished`；唤醒回合不重复推；按设备的开关能过滤；tag 能合并；终端帧带 `kind` 时中心能过滤。

### L3 PWA 与 https

- 新增 `apps/web/public/manifest.webmanifest`：`name: Agent Desk`、`display: standalone`、`start_url: /`、`scope: /`、`theme_color` 和 `background_color` 用 DESIGN.md 里的底色，图标 192、512 各一张，再加一张 maskable。
- `index.html` 加上 `<link rel="manifest">`、`apple-touch-icon`、`theme-color`、`apple-mobile-web-app-capable`。
- service worker 改成**启动时就注册**（现在只在打开推送时才注册，`lib/push.ts:30`），这样能“添加到主屏幕”。它不缓存任何东西，这一点不变。
- iOS 只有从主屏幕打开的网页才能收 Web Push（iOS 16.4 以上）。在 iOS Safari 里、又不是 standalone 时，Notifications 分组显示一行说明：先“添加到主屏幕”，再从那里打开并开启通知。
- **https 本期不在服务里做**，改为 README 新增一节“在手机上使用”，按推荐顺序写三种：
  1. `tailscale serve`（推荐，证书、域名都是现成的）；
  2. 中心模式加 `AGENT_DESK_PUBLIC_URL`，放在有证书的反向代理后面；
  3. `mkcert` 自签证书，再给 Vite 配 https，需要在手机上装根证书。
  - 无论哪种，反向代理都要转发 `X-Forwarded-For`，否则判断不出哪台是本机（README 现有说明要同步一下）。
- 启动时如果对外地址不是 https，终端打印一行：“手机通过 http 访问时收不到通知，见 README『在手机上使用』”。

### L4 收掉死入口

- 侧栏面板 “+” 菜单里的 **Side Chat**（`side-panel/tools.tsx:11`）点开只有 “coming soon”。从 `TOOLS` 里先拿掉，`PanelTool` 类型保留，等 L7 做完再放回来。
- **Code review** 和 **Plugins** 两个侧栏入口也都是占位页，怎么处理见待决问题 Q5。本里程碑不动它们。

---

## 4. M2：并行不打架

### L5 worktree 隔离

沿用 `desk-gaps.md` D5 的主体设计（创建、初始化 / 清理脚本、归档时备份提交、恢复、删除）。下面只写那份文档没覆盖到、而现在的代码会碰到的地方。

**会话的根目录换一个地方取**

- `sessions` 增加 `worktree_path`、`branch`、`base_ref`。`SESSION_SELECT`（`session-store.ts:56`）里把 `p.workspace_path` 换成 `COALESCE(s.worktree_path, p.workspace_path) AS workspace_path`，再加一列 `p.workspace_path AS project_path`。
- 这样，agent 的 cwd（`agent.ts:494`）、审批规则（`agent.ts:322`）、每轮改动（`changes/routes.ts:105`）就会自动用 worktree，不用改。

**Files、Changes、终端现在是按项目取根目录的**

| 接口 | 现在 | 改成 |
|---|---|---|
| `/api/projects/:id/files…`、`/file`、`/files/search` | 项目目录 | 加可选参数 `session=<id>`，有的话用这个会话的根目录 |
| `/api/projects/:id/changes…` | 项目目录 | 同上；Branch 模式的对比基准默认取 `base_ref` |
| `POST /api/projects/:id/shells` | 项目目录 | 请求体加 `sessionId`，终端开在 worktree 里；归档会话时结束这些终端 |

- 前端的 `side-panel-store` 现在“每个项目一套标签”。改成按**根目录**分：同一个项目里不用 worktree 的对话还是共用一套；每个 worktree 对话单独一套。

**pi 会话文件的目录跟着 cwd 走**

- pi 按 cwd 决定会话文件放在哪（`ensurePiProjectSessionDir(cwd)`，和命令行共用），所以 worktree 对话的文件会落到 worktree 路径对应的目录下。Desk 自己建的会话靠 `pi_session_file` 认回来，不受影响。
- 但用户在 worktree 里直接跑 `pi` 命令行时，`discoverPiSessions` 会按 `projectByCwd` 去找项目，找不到。所以要补一条规则：cwd 在 `<data>/worktrees/<slug>/` 下面的，归到那个项目，并且挂到对应的会话上。

**位置和名字**

- 目录：`~/.agentone/worktrees/<项目 slug>/<会话 id 前 8 位>`；分支：`desk/<会话 id 前 8 位>`；基准：创建时项目当前的 HEAD 分支。
- 新对话时，输入框的项目选择器旁边多一个“独立工作区”开关。项目不是 git 仓库时不可用。默认值存在项目上，初始为关（Q4）。
- **合回主分支**：这一版只提供“复制分支名”和“复制合并命令”（`git merge --squash desk/xxxx`），不做一键合并（Q6）。对话标题栏显示 `⎇ desk/1a2b3c4d · 独立工作区`。

**测试**：在临时仓库里走完 创建 → 改文件 → Changes 和 Files 都只看到 worktree 里的改动 → 在 worktree 里开终端，`pwd` 正确 → 归档（有备份提交、目录已删）→ 恢复 → 删除；初始化脚本失败时对话仍能用；worktree 里用命令行跑出来的 pi 会话能归到正确的项目。

### L6 归档 / 恢复 / 置顶

- `sessions` 增加 `archived_at`、`pinned_at`。`GET /api/sessions` 默认不返回已归档的；`?archived=1` 只返回已归档的。
- 会话菜单：置顶 / 取消置顶、归档、删除。删除的确认框里加一个“改为归档”按钮。
- 置顶的对话放在侧栏最上面单独一组（按日期分组和按项目分组时都是这样）。
- 侧栏底部增加“已归档 (N)”入口：可以搜索、恢复，支持多选后批量恢复或删除。
- 归档时：
  - 关掉 pi 的 live 会话，释放内存；
  - 结束这个对话的终端；
  - 有 worktree 的按 L5 处理；
  - 唤醒和定时照常保留，但不再触发（归档后的对话等同于静音）。
- 从 pi 命令行同步过来的会话也可以归档；命令行那边不受影响。

### L7 分叉与侧问

- **分叉**：每条已完成的回复下面加“从这里分叉”。
  - 服务端用 `SessionManager.createBranchedSession(entryId)` 生成新的会话文件，`createSessionWithFile` 建一个 Desk 会话，再调现有的 `syncSessionFromPiFile` 重建显示。**不复制 messages 行**，和命令行会话走同一条路，少一套逻辑。
  - `entryId` 取自那条回复的 `projection.sourceEntryId`。
  - 新会话的标题是“原标题（分叉）”。有 L5 时可以选“当前工作区”或“新 worktree”。
- **侧问（Side Chat）**：优先级已下调（2026-12-08）：`lody-gap.md` 把它和分叉绑在一起，实际上它不是刚需，现有做法（新开一个只读权限的对话，问完删掉）能顶住。等 M3 之后再看。原设计保留在下面，供以后重评：

  右侧面板里的一个分叉对话，`sessions.parent_id` 指向主会话，不出现在侧栏。
  - 工具只开放 `read`、`grep`、`find`、`ls`，复用唤醒回合的只读判断 `allowedInWake`。
  - 可以开好几个；关掉标签就归档。
- **前置重构**：`ChatProvider` 现在只有一个当前会话，`MessageList` 和 `Composer` 都从 context 里读。要先把它们改成可以传入 `sessionId`，侧问才能把它们放进右侧面板。这一步单独提交，不改行为。

---

## 5. M3：输入输出顺手

### L8 对话内查找、复制、↑ 召回

- **⌘F / Ctrl+F**（会话菜单里也有“在对话中查找”）：
  - 在前端搜已经加载的用户消息、回复正文和思考，不搜工具输出。
  - 用 **CSS Custom Highlight API** 高亮，不改 DOM，所以不会和 Streamdown 的流式渲染冲突。
  - 显示“3 / 12”。Enter 下一个，Shift+Enter 上一个。命中内容在折叠的 TurnTrace 或思考块里时，自动展开。
  - Esc 按一次清空，再按一次关闭。
- **复制**：
  - 每条消息 hover 时显示复制按钮，手机上长按出菜单；复制的是 Markdown 原文。
  - 会话菜单里加“复制整段对话（Markdown）”，工具调用折成一行 `> ran: <命令>`。
- **↑ 召回**：输入框为空、并且光标在开头时，按 ↑ 依次填入这个对话里之前发过的消息，↓ 往回。只召回文本，不召回图片。一开始编辑，就回到正常的编辑状态。

### L9 @ 引用

- 输入 `@` 弹出菜单，分三组：
  - **文件**：数据来自 `files/search`（有 L5 时带 `session` 参数）。
  - **对话**：按标题搜。
  - **技能**：另外支持 `$` 直接搜技能。
- 输入框还是 textarea，选中后插入纯文本 `@src/app.ts`，不做胶囊。发送时，前端把引用以结构化字段 `mentions: [{ kind, value }]` 一起发出，服务端在正文后面追加一段上下文：
  - 文件：“引用的文件：`<绝对路径>`”，内容不塞进提示词；
  - 对话：“引用了对话《标题》（id: …），需要时用 `read_chat` 读取”。新增只读工具 `read_chat({ id, query?, limit? })`，只返回消息正文，不含工具输出，最多 20,000 字；
  - 技能：“使用技能 X：`<SKILL.md 路径>`”。这样技能不用非得写在消息开头（现在的 `/skill:name` 只在开头才会展开）。
- 键盘操作和现有的斜杠菜单一样，`SlashMenu` 抽出一个通用的 `PickerMenu` 两边共用。

### L10 任意文件附件；代理发回图片和文件

- **上传**：新接口 `POST /api/uploads`，原始字节，一次一个文件，返回 `{ id, name, size, mimeType }`。发消息时只引用 id，图片也改走这条路，不再把 base64 塞进 JSON。
  - 每条消息最多 8 个文件，单个不超过 50 MB。中心转发的请求体上限是 64 MB（`gateway.ts:52`），一次一个文件不会超（Q7）。
- **交给代理**：回合开始前，把附件复制到 `<cwd>/.agentone/attachments/<id>/<原文件名>`，在正文后面附上路径。第一次在某个 git 仓库里写入时，把 `.agentone/` 加进 `.git/info/exclude`。
- **代理发回**：
  - 新工具 `share_file({ path, caption? })`：只能分享工作区里的文件，不需要审批，在对话里显示成附件卡片，图片直接显示。
  - 工具结果里自带的图片（比如 `read` 读了一张截图）不再投影成 `[image]`，存成附件，在 ToolTrace 里显示缩略图。
- 系统提示加一句：用户要截图或文件时，用 `share_file` 发回来。

### L11 文件查看器补强

- **改动标记**：文件树和 Files 首页里，这个对话改过的文件标 `M` / `A`（数据来自 `use-turn-changes`），未提交但不是这个对话改的标灰色 `•`。
- **Markdown**：`.md` 文件的工具栏加一个“预览 / 源码”切换，预览复用聊天里的 `Markdown` 组件。
- **折行**：工具栏开关，和 Changes 的 Word Wrap 共用 `changes-prefs`。
- **查找**：文件打开时，⌘F 查的是这个文件（和 L8 同样的高亮实现）。
- **聊天里的路径可点**：行内代码能在文件索引里找到的，点了在 Files 标签打开。

---

## 6. M4：看得清、约得到

### L12 用量

- 新表 `turn_usage(session_id, entry_id, model, input, output, cache_read, cache_write, cost, context_percent, created_at)`。
  - `message_end` 时从助手消息的 `usage` 写入；`context_percent` 在回合结束时取 `getContextUsage()`。
  - pi 的 JSONL 里每条助手消息本来就带 `usage`，同步和重建时顺手回填，历史数据不用另外导入。
- 每轮最后一条回复的脚注显示“上下文 34% · 本轮 $0.02”。上下文超过 80% 时变成琥珀色，并提示可以 `/compact`。
- Settings → Usage：按天、按模型、按项目统计，可选 24 小时、7 天、30 天、全部；点图例只看那一项。

### L13 定时发送

- Lody 的定时任务每次运行都是一个普通对话回合。我们现在的 Schedule 是“到点唤醒对话，只读，由模型决定要不要开口”。按 `bot-model.md`，这一层以后要搬到 Bots。两者不是一回事，**不合并**。
- Desk 只做 Lody 的“定时发送”：
  - 输入框 “+” → “定时发送…”，选时间，提供 30 分钟、1 小时、5 小时三个快捷选项。到点后，这条消息作为**普通用户回合**发出，使用发出那一刻冻结的模型、思考档位和权限。
  - 输入框上方显示“已约定 HH:MM 发送”，可以编辑或取消。
  - 机器睡着错过的话，醒来后补发一次。对话正在工作时，按 L1 的 followUp 排队。
- 新表 `scheduled_sends`，由现有的 `scheduler` 轮询。唤醒类的 Schedule 不动。

### L14 提问卡片 `ask_user`

- 按 `desk-gaps.md` D14 的设计。补充两条：
  - 卡片出现时，按 L2 的 `approval` 类推送；
  - 卡片挂着时用户直接发消息，就把这条消息当作回答（工具结果是“用户没有选，回复了：…”），**不再**作为 steer 另外送一次。这和 L1 的审批处理不同：审批挂着时发消息会被拒绝，提问卡片挂着时发消息就是在回答问题。

---

## 7. M5 方向（做之前各自出文档）

- **L15 预览与批注**：`open_preview({ port })`，每个预览单独一个端口反向代理（含 WebSocket），右侧面板用 iframe 显示，可切桌面 / 平板 / 手机视口，可以横竖切换；批注模式下点页面元素写意见，带上元素选择器发回对话。见 `desk-gaps.md` D13 和它的 Q3。
- **L16 diff 行内评论**：在 Changes 的 diff 行号旁边加评论，支持多条讨论和“已解决”；“发给代理”时把所有未解决的评论按 `文件:行` 合成一条消息。
- **L17 命令面板与快捷键**：⌘K 改成真正的命令面板（找对话、找文件、执行命令，每条显示快捷键），侧栏的搜索按钮也打开它；Settings → Keyboard 自定义快捷键，存在浏览器本地；在 VS Code / Cursor 里打开当前目录（只在本机浏览器显示）。
- **L18 角色预设与空闲回收**：模型、思考档位、权限、默认指令存成一个命名预设，输入框里一键选，也可以 `@` 选；空闲 30 分钟的 pi live 会话释放掉，Settings → Devices 显示进程的 CPU、内存和活着的会话数。
- **L19 每轮快照**：用临时索引给每轮开始和结束各记一个 tree（见 `desk-gaps.md` D3 和它的 Q1），解决“提交后就看不到这一轮 diff”和“`bash` 改的文件不算进这一轮”两个问题。Code review 页可以在这上面做本地 review 报告（参考 Lody Review）。

## 8. 数据变更汇总

全部是新增列或新增表，照现有 `migrate*` 的做法增量迁移，不删任何数据。

| 表 | 变更 | 来自 |
|---|---|---|
| `messages` | `queued` | L1 |
| `push_subscriptions` | `events` | L2 |
| `sessions` | `worktree_path`、`branch`、`base_ref` | L5 |
| `projects` | `setup_script`、`cleanup_script`、`isolate_by_default` | L5 |
| `sessions` | `archived_at`、`pinned_at` | L6 |
| `sessions` | `parent_id` | L7 |
| `uploads` | 新表（附件元数据；图片附件也迁过来，旧的 `messages.attachments` 继续可读） | L10 |
| `turn_usage` | 新表 | L12 |
| `scheduled_sends` | 新表 | L13 |

## 9. 提交与验收

- 每个 L 编号单独提交（L5、L7 可以按“重构 / 服务端 / 前端”拆成几次），每次都补测试。
- 提交前跑 `bun run check`：格式、lint、类型、测试全过，用例数不少于上一次（当前 172 个）。
- 涉及界面的改动，在桌面宽度和 390 px 手机宽度下都要实际打开看一遍；L2、L3 要在真机上（iOS 和 Android 各一台）验证收到推送、点通知能打开对应对话。
- 每个里程碑结束时，更新 §1 的进度表和 README 的“这一版有什么”。

## 10. 待决问题

- **Q1 插话的默认方式**：Enter 是 steer（马上插进去）还是 followUp（等这轮做完）？建议 **steer**。在手机上发消息，通常是想纠正它正在做的事。
- **Q2 等审批时发消息**：本文定为“拒绝这次发送，返回 409，并说明先处理审批”。另一种做法是自动拒绝这次工具调用、把消息当 steer 送进去（用户意图可能是“别跑这个命令了”）。它更顺手，但会让正在等审批的命令被一句话否掉，并且要改 `app.test.ts:448` 的断言。等 M1 上线看实际使用再定。
- **Q3 通知偏好存在哪里**：本文按设备存（存在订阅上）。如果更希望全局统一一套设置，可以改存 `desk_settings`，实现更简单。
- **Q4 worktree 的默认值和位置**：默认关，放在 `~/.agentone/worktrees/`。如果更常用的是“每个对话都隔离”，可以改成 git 仓库默认开。放在数据目录，好处是好管理，坏处是在编辑器里打开不直观，用“复制路径”和 L17 的“在编辑器中打开”来补。
- **Q5 Code review 和 Plugins 两个占位页**：(a) 先从侧栏藏起来，做好再放出来；(b) 保留，但写清楚“即将支持什么”。建议 (a)。Plugins 跟着 `plugins-and-models.md` 一起放出来，Code review 跟着 L19 一起。
- **Q6 worktree 怎么合回去**：这一版只给命令。要不要做“一键 squash 合并到基准分支”？前提是主工作区必须干净，冲突时退回到给命令。
- **Q7 附件上限**：单个文件 50 MB 够不够？Lody 是 100 MB。中心转发的请求体上限是 64 MB，要支持 100 MB 就得改成分块上传。
