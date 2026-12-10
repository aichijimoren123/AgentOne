# M1 手机上能放心用：实施方案

状态：草案，待评审（基于 v0.9.1）  
上级文档：`docs/plan/lody-gap.md` §3（L1–L4 的原始设计）。本文以当前代码为准，修正原设计里对不上的地方，并把每项拆到可以直接开工的粒度。

## 0. 范围和顺序

| 顺序 | 编号 | 内容 | 规模 | 提交 |
|---|---|---|---|---|
| 1 | L4 | 收掉 Side Chat 死入口 | 小 | 1 次 |
| 2 | L3 | PWA manifest、启动即注册 service worker、iOS 提示、https 文档 | 小 | 1–2 次 |
| 3 | L1 | 工作中插话 / 排队 | 大 | 服务端、前端各 1 次 |
| 4 | L2 | 完成 / 审批 / 出错三种推送，按设备开关，只拦正在看的对话 | 中 | 服务端、前端各 1 次 |

先做 L4、L3：小、独立，顺手把 service worker 的注册时机改好，L2 要用。L1 在 L2 之前：L2 的“回复完成”要以 L1 之后的回合边界为准（插话和排队会让一个回合变长）。

测试基线：`bun run test` 当前 server 250 + web 62 = **312** 个用例（`lody-gap.md` §9 写的 172 已过时）。每次提交只增不减。

## 1. 对原设计的修正

核对 pi 1.5.1 源码（`agent-session.js`、`pi-agent-core/agent-loop.js`）后，`lody-gap.md` L1 有四处要改：

1. **不能按文本认领送达的消息。** pi 入队前会展开 `/skill:x` 和提示模板，`message_start` 里的文本是展开后的，和用户发的原文对不上。改为：pi 在 `message_start` 之前先发 `queue_update`（`steering` / `followUp` 两个数组），desk 比较前后长度，哪个队列少了一条，就认领那个队列里最早的一行。两条队列各自先进先出。
2. **有一段时间 pi 不收队列。** 从 `POST` 抢到 `running` 到 pi 真正开跑（`getLive`、加载扩展、换模型），`session.isStreaming` 为假；这时调 `prompt(..., { streamingBehavior })` 会**新开**一次运行。反过来，回合快结束时，agent loop 已经检查过队列为空、但 `_isAgentRunActive` 还没清，这时塞进去的消息会留在 pi 队列里没人送。所以 desk 要自己留一层：
   - pi 还没开跑：消息先放在 desk 的 `live.held`，收到第一条 pi 事件后再交给 pi；
   - `prompt()` 返回时，如果还有没认领的排队行，`clearQueue()` 收回来，在**同一个** `running` 里再 `prompt()` 一次（followUp 语义）。
3. **压缩期间 pi 直接抛错**（“Cannot submit a prompt while compaction is in progress”），不会排队。压缩时发的消息也走 desk 自己的 `held`，压缩结束后作为新回合发出。
4. **排队中的消息不放进对话流。** `MessageList.groupRows` 以用户行为界切分回合；一条 pending 的用户行夹在正在进行的回合中间，会把“Working…”和 TurnTrace 劈成两半。所以排队行在界面上放在**输入框上方的队列条**里，送达后才进入对话流（数据库里仍然是 `messages` 的一行，见 §3.2）。

另外，`lody-gap.md` Q5 提到的 Plugins 占位页已经做成正式页面（`feat(plugins)`），只剩 Code review 是占位，见 §7 Q4。

## 2. L4 收掉死入口

- `apps/web/src/components/side-panel/tools.tsx`：从 `TOOLS` 里删掉 `side-chat` 一项，`PanelTool` 类型里的 `'side-chat'` 保留，L7 放回来。
- `side-panel-store.ts` 用 `persist` 存在 localStorage 里，老用户可能已经开过一个 Side Chat 标签。读回来时（`merge` / `onRehydrateStorage`）丢掉 `tool` 不在 `TOOLS` 里的标签，激活标签落到剩下的第一个；一个都不剩就是空面板。
- `SidePanel.tsx:182` 的 “coming soon” 兜底保留（防御），正常路径不会再走到。
- 测试：`side-panel-store` 加一条“存档里有 side-chat 标签，读回来被丢掉”。

## 3. L3 PWA 与 https

**manifest 和图标**

- 新增 `apps/web/public/manifest.webmanifest`：`name: Agent Desk`、`short_name: Desk`、`display: standalone`、`start_url: /`、`scope: /`、`background_color: #fafafa`、`theme_color: #fafafa`（`index.html` 首屏底色）。
- 图标从 `favicon.svg` 导出：`icon-192.png`、`icon-512.png`、`icon-maskable-512.png`（四周留 20% 安全区，底色铺满）、`apple-touch-icon.png`（180）。用一次性脚本生成后提交 PNG，脚本放 `scripts/icons.ts`（`@resvg/resvg-js`，只在 devDependencies）。
- `index.html` 加 `<link rel="manifest">`、`<link rel="apple-touch-icon">`、`<meta name="theme-color">`、`<meta name="apple-mobile-web-app-capable" content="yes">`、`apple-mobile-web-app-status-bar-style`。
- 中心模式的静态服务（`gateway.ts` 的 `WEB_TYPES`）加 `.webmanifest → application/manifest+json`、`.png` 已有。

**service worker**

- 现在只在开推送时注册（`lib/push.ts:30`）。改成在 `main.tsx` 启动时注册 `/sw.js`（`scope: '/'`），失败只打日志。它仍然不缓存任何东西，行为不变；`enablePush` 里的注册保留（重复注册无副作用）。
- `sw.js` 头部注释更新。

**iOS 提示**

- iOS 只有从主屏打开（standalone）才能用 Web Push。`lib/push.ts` 的 `whyUnsupported` 在 iOS 且不是 standalone（`navigator.standalone !== true` 且不匹配 `(display-mode: standalone)`）时，返回：“iPhone 和 iPad 上要先把 Agent Desk 添加到主屏幕，再从主屏幕打开，才能开启通知。”Settings → Notifications 已经会把这句话显示在开关下面。

**https**

- 服务里不做证书。README 新增“在手机上使用”一节，三种方式按推荐顺序：`tailscale serve`；中心模式 + `AGENT_DESK_PUBLIC_URL` + 带证书的反向代理；`mkcert` + Vite https。注明反向代理要转发 `X-Forwarded-For`。
- `index.ts` 启动打印时，对外地址（`publicUrl ?? webUrl`）不是 https 且主机名不是 `localhost` / `127.0.0.1` 时，多打一行：“手机通过 http 访问时收不到通知，见 README『在手机上使用』。”

**测试**：`lib/push` 加一条 iOS 非 standalone 时返回提示语；gateway 静态服务加一条 `.webmanifest` 的 content-type。PWA 安装本身在真机上验收（§6）。

## 4. L1 工作中插话 / 排队

### 4.1 行为

| 发消息时会话的状态 | 处理 | HTTP |
|---|---|---|
| 空闲 | 照旧开新回合 | 202 |
| 用户回合进行中，pi 已开跑 | 交给 pi 的 steer / followUp 队列 | 202，`queued: true` |
| 用户回合进行中，pi 还没开跑 | 放进 `live.held`，pi 开跑后交给 pi | 202，`queued: true` |
| 有工具在等审批 | 拒绝，提示先处理审批 | 409（文案改） |
| 唤醒回合进行中 | 放进 `held`，唤醒结束后作为新的用户回合发出；可以排多条 | 202，`queued: true`，`delivery: 'followUp'` |
| 压缩进行中 | 同上，压缩结束后发出 | 202，`queued: true`，`delivery: 'followUp'` |

- **steer**：当前这一步工具跑完就送进上下文。**followUp**：这一轮没事可做了才送。
- 唤醒回合里不交给 pi 的队列：唤醒回合是只读的，用户的消息要在它结束后按普通用户回合跑（能写文件、能审批）。
- 审批 409 的文案：“有个工具在等你批准。先处理它，或者点停止。”（原来是“The agent is still working…”；`app.test.ts:549` 只断言状态码，不受影响。）

### 4.2 数据

- `messages` 加列 `queued TEXT NULL`：`'steer'`、`'followUp'`、`'dropped'`。用 `addColumns` 增量迁移。
- 排队行：`role: 'user'`、`status: 'pending'`、`queued` 有值；送达时 `moveMessageToEnd(db, id, 'complete')` 并把 `queued` 清空。`MessageDTO` 加可选字段 `queued?: 'steer' | 'followUp' | 'dropped'`。
- `insertMessage` 加可选的 `queued`，`skipPreview` 对排队行强制为真（没送达前不改侧栏预览）。
- 新增 `deleteMessage(db, id)`（session-store），撤回和停止时用。
- **服务重启**（`settleInterruptedWork`）：`queued IN ('steer','followUp')` 的行改成 `queued = 'dropped'`、`status = 'complete'`，不删。
- **和 pi 同步的关系**：`pi-session-sync.ts` 的 `isProjectionComplete` 和重建时的 `kept` 查询都要**跳过 `queued IS NOT NULL` 的行**，否则一条没进 JSONL 的 dropped 行会让投影判为不完整、触发重建，还会把后面用户行的附件错位。重建时把这些行原样留在末尾。

### 4.3 服务端（`agent.ts`）

`Live` 增加：

```ts
/** 交给 pi、还没送达的排队行，各自先进先出。 */
queue: { steer: string[]; followUp: string[] }   // 存 desk message id
/** pi 还没开跑，或压缩 / 唤醒期间，desk 先替用户拿着的消息。 */
held: QueuedInput[]   // { id, text, images, delivery }
/** 上一次 queue_update 里两条队列的长度，用来判断哪条送出去了。 */
piQueueSize: { steer: number; followUp: number }
```

原来的 `queued: Map<string, () => void>`（唤醒期间只排一条）合并进 `held`，按会话存（不依赖 live 是否已加载，存在 agent 里的 `Map<sessionId, QueuedInput[]>`）。

**`startTurn` 分支**

1. 空闲：不变。
2. `running` 且有该会话的 pending waiter（`hasPendingWaiter`）：409，新文案。
3. `running` 且 `runKind` 是 `wake` / `compaction`：插入排队行（`queued: 'followUp'`），放进 `held`，返回 202。
4. `running` 且是用户回合：插入排队行（`queued: delivery`），然后 `enqueue(live, row)`：
   - `live.session.isStreaming` 为真：`live.queue[delivery].push(id)`，`await live.session.prompt(text, { images, streamingBehavior: delivery })`；
   - 否则放进 `held`，由 runTurn 在收到第一条 pi 事件（`agent_start`）时 `drainHeld()` 交给 pi。
   - `delivery` 缺省为 `steer`。
5. 新会话标题、`setSessionModel` 照旧；排队消息**沿用当前回合的模型和思考档位**，请求里带的 `model` 只做校验，不切换（切模型要等回合结束）。

**送达**（`handleEvent`）

- `queue_update`：和 `piQueue` 比较，哪条队列短了，从 `live.queue` 对应那条头部取出 id 记为 `live.arriving`。`live.requeueing` 为真时整条跳过（那是 desk 自己收回队列，不是送达）。
- `message_start` 且 `role === 'user'`：认领 id（有 `live.arriving` 用它；没有就按文本在 `live.queuedText` 里找——队列测试证明 `queue_update` 有时赶不上），先 `flush()`，再 `moveMessageToEnd(id, 'complete')`、清 `queued`，`publishMessage`。
- **实现后发现的两个坑**：
  - `handToPi` 入队后要自己补 `piQueue` 计数，否则 pi 那份 `queue_update` 后到时看不出“变短”。
  - `held` 里的多条不能靠 `streamingBehavior` 挤进同一个回合（唤醒回合结束时 pi 已停），改成 `startHeld` 一次起一条，其余留在 `held`，由 `runTurn` 的 finally 接力，回合之间不 settle。

**回合尾巴**（`runTurn`）

- `prompt()` 返回后：先 `handHeldToQueue` 把 `held` 交给 pi（此刻 pi 在流式，`streamingBehavior` 生效），再 `deliverLeftovers`——`live.queue` 里还没认领的，用 `clearQueue()` 收回并逐条重发（第一条走 `prompt()`，其余 `followUp`）。pi 在跑完前一刻才检查队列，这个窗口里的消息否则会永远躺着。
- finally 里若有 `held` 就接力起下一回合（`startHeld`），不 settle、不释放 live。
- 唤醒回合 / 压缩结束时：`held` 非空就照现有 `queued` 的做法，不 settle，直接开用户回合，其余以 followUp 入队。

**停止**（`abort`）

- 先 `clearQueue()`，再拒绝 waiter、`session.abort()`。
- 所有未送达的排队行（`live.queue` + `held`）：删行，广播新事件 `{ type: 'message-removed'; messageId }`；附件文件一并删除。
- 返回 `{ ok: true, returned: [{ text, images: number }] }`，按发送顺序。

**撤回单条** `DELETE /api/sessions/:id/queued/:messageId`

- 行已送达（`queued` 为空）：409 “已经送达”。
- 在 `held` 里：直接移除。
- 在 pi 队列里：`clearQueue()` 收回全部 → 去掉这一条 → 其余按原顺序、原 `delivery` 重新 `prompt(..., { streamingBehavior })`，重建 `live.queue` 和 `piQueueSize`。这期间暂停 `queue_update` 认领（加一个 `live.requeueing` 标记），避免把重排当成送达。
- 删行、删附件、广播 `message-removed`，返回 `{ text }`。
- `dropped` 行也能用这个接口删掉（“丢弃”按钮）。

**其他**

- `closeSession` 清 `held`。
- `scheduleIdleUnload` 的判断里用 `held` 代替旧的 `queued`。
- pi 在流式期间会直接执行**扩展命令**（`/mcp` 之类，`_tryExecuteExtensionCommand`）。排队消息以 `/` 开头且不是 `/skill:` 或已知提示模板时，返回 400“代理工作时不能执行命令，等它结束再发”，避免命令被插进运行中的会话。

**接口变更**

- `POST /api/sessions/:id/messages`：请求体加 `delivery?: 'steer' | 'followUp'`；响应在排队时加 `delivery`。
- `POST /api/sessions/:id/abort`：响应加 `returned`。
- 新 `DELETE /api/sessions/:id/queued/:messageId`。
- 会话流新事件 `message-removed`（`types.ts` 的 `ServerEvent`，前端 `use-session-stream` 处理）。
- 中心模式：这些都走现有的请求和流转发，不用改 gateway。

### 4.4 前端

**Composer**（`components/composer/Composer.tsx`）

- 工作中可以输入、可以发送。删掉 `busy` 里“工作中就不能发”的条件，以及 `waking && !waitingMessage` 那套一次只能排一条的逻辑。
- 右侧按钮：有内容 = 发送，没内容 = 停止，同一个位置（沿用 send/stop morph）。
- 有工具在等审批（`pendingToolCall`）：发送按钮不可用，`ComposerContext` 的 notice 显示“先处理上面的审批”，草稿保留。
- 键盘：工作中 **Enter = steer**，**⌘/Ctrl+Enter = followUp**；空闲时两者都是普通发送。`composer-keys.ts` 加 `sendKind(event)`。手机软键盘不发送（现状），长按发送按钮弹出两项菜单：“现在插话”“这一轮结束后发”。
- 发出排队消息时**不触发**“把问题钉到顶部”的动画（`markMessagePinFromKeyboard`），送达后也不触发，避免对话跳动。
- `/compact` 在工作中仍不可用（不变）。

**队列条**（新组件 `components/composer/QueuedMessages.tsx`）

- 位于输入框卡片上方、`ComposerContext` 之下，列出 `queued` 为 `steer` / `followUp` 的用户行，最多显示 3 条，多了折叠成“还有 N 条”。
- 每条：文字一行截断、图片数、标签（“插话 · 等这一步做完”/“排队 · 本轮结束后”），右侧“撤回”。撤回后文字回到输入框（已有草稿就接在后面，空一行）。
- `dropped` 行显示在对话流里原位置，浅色，标注“没有送达（服务重启了）”，带“复制”“重新发送”“丢弃”。
- `MessageList.groupRows` 跳过 `queued` 为 `steer` / `followUp` 的行。

**停止**：`stop()` 拿到 `returned` 后把文字放回输入框；有图片时 notice 写“N 张图片没有发出”。只有点停止的那台设备回填，其他设备只看到队列条清空。

**ChatProvider**：`sendMessage` 增加 `delivery` 参数；处理 `message-removed`；`isWorking` 不变。

### 4.5 测试

服务端（`app.test.ts`，faux provider；用一个会等待外部信号的工具响应构造慢回合）：

1. 工作中发 steer：202、`queued: true`、`delivery: 'steer'`、行是 pending；工具结束后行变 complete 且排在工具行之后；模型下一次请求的上下文里有这条消息。
2. 工作中发 followUp：在最后一条回复之后才送达；整个过程只 settle 一次。
3. 回合刚开始（pi 还没开跑）就发：不会开第二次运行，最终送达。
4. 回合尾巴：在 pi 已判定队列为空之后入队的消息，仍在同一个 running 里被发出。
5. 发 `/skill:x` 形式的排队消息：按队列长度认领成功（覆盖“文本对不上”）。
6. 停止：排队行被删除，收到 `message-removed`，`returned` 带回文本，下一轮上下文里没有它们。
7. 撤回一条：其余按顺序送达；撤回已送达的返回 409。
8. 等审批时发消息：409，文案是“有个工具在等你批准…”。
9. 压缩中发消息：202，压缩结束后作为新回合发出。
10. 重启：pending 的排队行变 `dropped`；随后 pi 同步不触发重建、不丢这行。
11. 以 `/mcp` 开头的排队消息：400。

`background.test.ts:120`：唤醒回合中发第二条，断言 **409 → 202**。这是本项要打开的行为，提交说明里写明。同文件 `:121`（压缩 409）不动。再加一条：唤醒中发两条，唤醒结束后依次送达。

前端：`composer-keys.test.ts` 加 `sendKind`；`QueuedMessages` 渲染与撤回；`MessageList` 不渲染排队行（扩 `MessageList.working.test.tsx`）。

## 5. L2 三种推送

### 5.1 触发

新文件 `apps/server/src/push/turn-notify.ts`：`createTurnNotifier({ db, notify, now })`，暴露 `signal({ kind, sessionId, text, startedAt })`。

| kind | 时机（agent 侧） | 标题 / 正文 | tag |
|---|---|---|---|
| `finished` | `runTurn` 的 finally，回合不是被停止的（`lastStop.reason !== 'aborted'`），没有 failTurn，且时长 ≥ 10 秒 | 对话标题 / 最后一条助手回复 `plainPreview` 120 字 | `session:<id>` |
| `approval` | `approvalGate` 里 `updateToolMessage(..., 'pending')` 之后 | 对话标题 / “想运行：`<命令前 80 字>`” 或 “想修改：`<路径>`”，MCP 工具写工具名 | `session:<id>:approval` |
| `error` | `failTurn`，或回合以 `lastStop.reason === 'error'` 结束 | 对话标题 / “出错了：`<错误前 120 字>`” | `session:<id>` |
| `wake` | 现有 `onNotified`，不变 | 不变 | 由 `sessionId` 改为 `session:<id>` |
| `test` | 现有 `/api/push/test` | 不变 | `test` |

- agent 加回调 `onTurnSignal?(signal)`，在上面三处调用；`createApp` 接到 `turn-notify`。回合时长用 `runTurn` 开头记的 `startedAt`；插话和排队让回合变长，最后只推一次。
- 唤醒回合不发 `finished` / `error`（只走 `onNotified`），不会重复。唤醒期间不会有审批（只读）。
- 审批通知发出后又被处理了（别的设备批准、换权限模式后自动放行），通知没法撤回，不做补救；点开就是打开对话。
- `PushMessage` 加 `kind: 'finished' | 'approval' | 'error' | 'wake' | 'test'`。
- 中心模式：`protocol.ts` 的 `notify` 帧加 `kind`；`terminal-link.ts` 带上；`gateway.ts` 读出来，旧终端不带时按 `wake`。

### 5.2 按设备开关

- `push_subscriptions` 加列 `events TEXT NULL`（JSON 数组；NULL 视为全开），迁移在 `migratePushSubscriptions` 里用 `addColumns`，desk 和中心两个库都走这里。
- `pusher.notify` 过滤：`test` 总发；其他只发给 `events` 包含该 kind 的订阅。
- 接口：`GET /api/push` 返回 `subscriptions: [{ endpoint, events }]`（`endpoints` 保留，兼容旧前端）；新 `PUT /api/push/subscription/events` `{ endpoint, events }`，只能改自己 auth session 的订阅。中心模式下浏览器的推送接口本来就在中心上，不用转发。
- Settings → Notifications：总开关下面四个开关——回复完成、需要审批、出错、后台消息。只在总开关打开时显示，改的是这台设备的订阅。

### 5.3 只拦正在看的对话

- 页面在激活对话变化、`visibilitychange`、`focus` / `blur` 时 `postMessage({ type: 'viewing', sessionId | null })` 给 service worker（L3 之后它总是已注册）。
- `sw.js` 用内存变量记录 `viewing`（按 client id 存，取当前聚焦可见的那个）。收到推送时：
  - `test` 总弹；
  - 有聚焦可见的窗口且它正在看 `data.sessionId`：不弹；
  - 有聚焦可见窗口但看的是别的对话：**弹**（这是变化点）；
  - service worker 刚被唤醒、内存里没有记录：退回现有规则，有聚焦可见窗口就不弹。
- `approval` 也照这个规则拦：正在看这个对话时，审批卡片就在眼前。

### 5.4 实现记录

落地时和上面设计有出入的地方，以代码为准：

- **服务 worker 的规则抄了一份。** `public/sw.js` 是原样发出的文件，不能 import 模块，所以 `shouldShow` 在里面有一份手抄实现；可测的那份在 `lib/sw-policy.ts`，`sw-policy.test.ts` 会读 `sw.js` 源码比对关键判断，防止两边漂移。
- **`viewing` 只记“有窗口在说自己在看某个对话”。** 页面在被 `blur` 时报告 `null`，所以切到别的应用后，当前对话的通知也会弹——这正是想要的。worker 被回收后 map 为空，退回旧规则（有前台窗口就不弹）。
- **短回合阈值可配。** `createApp` 增加 `shortTurnMs`（默认 10 秒），只为让测试 1 秒就能覆盖，不对外暴露。
- **审批通知用 `session:<id>:approval`**，完成和出错用 `session:<id>`，同 tag 的新通知在系统托盘里替换旧的。
- **被停止的回合不算出错**，也不推 `finished`；`failTurn` 会推 `error`，两者不重复。

### 5.5 测试

`turn-notify.test.ts`（假的 notify）：三种都能触发；停止不推；短回合不推 `finished`；`error` 优先于 `finished`；唤醒回合不推 `finished`。  
`push` 测试：`events` 过滤；`test` 不受过滤；改 events 只能改自己的订阅。  
gateway 测试：`notify` 帧带 `kind` 时中心按订阅过滤；不带时按 `wake`。  
`app.test.ts`：一个慢回合结束后收到 `finished`；审批出现时收到 `approval`。  
service worker 的拦截逻辑抽成 `sw-policy.js` 里的纯函数（`shouldShow(data, windows, viewing)`），在 web 测试里测。

## 6. 验收

- 每次提交前 `bun run check` 全过，用例数不少于上一次（起点 312）。
- 界面改动在桌面和 390 px 宽度各看一遍：工作中输入、Enter / ⌘Enter、长按菜单、队列条、撤回、停止回填。
- 真机（iOS 16.4+ 和 Android 各一台）：添加到主屏；从主屏打开后开启通知；锁屏时回复完成、等审批、出错各收到一条；点通知打开对应对话；正在看 A 对话时 B 的通知会弹、A 的不弹。
- M1 完成后更新 `lody-gap.md` §1 进度表和 README。

## 7. 待决问题

- **Q1 Enter 的默认方式**：工作中 Enter = steer（马上插进去），⌘Enter = followUp。沿用 `lody-gap.md` 的建议。
- **Q2 排队消息的模型**：本文定为沿用当前回合的模型和思考档位，工作中切换模型只对下一个回合生效。要不要在队列条上提示“将使用 X 模型”？
- **Q3 重启后没送达的消息**：本文保留为 `dropped` 行（要改 pi 同步的比较逻辑）。更省事的做法是直接删掉，文字丢失。建议保留。
- **Q4 Code review 占位页**：侧栏的 Code review 只有 GitHub / GitLab 的 “coming soon” 按钮。M1 顺手藏起来，还是等 L19？建议藏起来（`Sidebar.tsx:162` 的入口和 `#/review` 路由先去掉入口、保留路由）。
- **Q5 通知偏好**：按设备存（本文）还是全局一套。建议按设备：手机全开、电脑只开审批很常见。
- **Q6 短回合阈值**：10 秒内结束的回合不推 `finished`。要不要做成设置项？建议先写死。

## 8. 记在案的决定

- **排队改成 Queue 抽屉，默认排队、按需插话**（2026-12-08，按设计稿）。
  - 工作中发消息默认是 **followUp**（本轮结束后），不再是 steer。桌面 Enter = 排队，⌘/Ctrl+Enter = 立即插话；手机发送即排队。这推翻了 §7 Q1 原来“Enter = steer”的建议。
  - 输入框上方有 “Queued N” 按钮（没有排队消息时不显示），点开是从下往上的抽屉：标题 Queue，右侧 Done 关闭。每条一行、下边框分隔，右侧两个无边框图标按钮（按压用 `--surface-active`）：
    - **↑ 立即发送**：把这条从 followUp 提升为 steer（`POST /api/sessions/:id/queued/:messageId/steer`）。pi 只在一步（模型这一次回复里的全部工具调用）跑完后读插话队列，所以不会打断正在跑的命令，模型下一次回复前就能看到。已经是 steer 的那条箭头置灰，标 “After this step”。
    - **垃圾桶**：删除这条（不再回填到输入框）。删到一条不剩抽屉也不关，显示 “Nothing queued”。
  - 停止回合时未送达的文字仍然回填到输入框，这一点没变。
  - 服务端重排队列时现在保留每条的图片（原来撤回一条后，其余排队消息的图片会丢）。

- **Side Chat 推迟**（2026-12-08）。`lody-gap.md` L7 原本把侧问和分叉放在一起；侧问对单人、手机驱动的用法不算刚需，现在新开一个只读对话、问完删掉就能顶住。L4 仍然把侧栏里那个 “coming soon” 入口拿掉。等 M3 之后再看，届时优先做“最小侧问”（不继承主线历史，靠 L9 的 `@对话` 自己喂），前面那部分 `ChatProvider` 多会话重构仍然是前提。
