# 输入框模块：去掉 useEffect 与隐式状态机

状态：方案，已确认方向（动画只驱动 DOM 的 effect 保留）。第 1 阶段（推导与事件 #1–#9、#22）已完成，待第 2 阶段。范围：`components/composer/`、`components/chat/ChatView.tsx`，以及它们用到的 `use-autosize-textarea`、`use-keyboard-inset`、`lib/squircle.ts`。

## 目标

模块里的每个状态都能在一处读懂：要么在渲染里由 props / state 算出来，要么在某个事件里改掉。不再有「A 变了 → effect 跑 → 改 B → 再渲染」这种藏在依赖数组里的链条，也不再有「渲染时发现上一次的值不同就 setState」的补丁。

要去掉的是隐式状态机，不是 `useEffect` 这个名字，也不以动画变差为代价。所以按一条线分：

- **写回 state 的 effect（含动画结束回调里 setState）去掉。** 它们是状态链的一环。
- **只命令式驱动 DOM、不写 state 的 effect 保留。** 例如只调 `element.animate()` 播动画、量位置做位移。它们不会引起再渲染，不构成状态机；换成 CSS 或 View Transitions 反而会丢掉手感（先后顺序、从当前帧反向）。保留的每一处都在旁边写一行注释说明理由。

React 已是 19.3（`node_modules/react`），可以直接用 19 的能力：ref 回调返回清理函数、`useEffectEvent`、`use()`、`autoFocus` 在挂载时生效。

## 判断顺序

每处副作用按下面的顺序找替代，用得上前面的就不用后面的：

1. **渲染里算出来。** 能由已有 state 推出的值不存 state。
2. **放进事件处理。** 「打开时加载」「切换时聚焦」「选中时滚到可见」都是某个事件的结果，写在那个事件里。
3. **交给 CSS / 浏览器。** 进出场动画用 `transition` + `@starting-style` + `transition-behavior: allow-discrete`，中途反向由浏览器从当前帧接上；输入框自适应高度用 `field-sizing: content`；减少动态用 `@media (prefers-reduced-motion)`。
4. **ref 回调（带清理）。** 跟某个 DOM 节点同生共死的订阅（ResizeObserver、节点上的监听、挂载时聚焦、滚到可见）写在 ref 回调里，React 19 下回调返回的函数就是清理，没有依赖数组。
5. **`useSyncExternalStore`。** 读外部数据源（`visualViewport`、媒体查询、zustand store）。
6. **`useEffect` / `useLayoutEffect`。** 只剩两类：真正要和外部系统同步、又挂不到某个节点或事件上的订阅；以及只驱动 DOM 动画、不写 state 的效果。回调里要读的最新值用 `useEffectEvent`，不再写 `eslint-disable exhaustive-deps`。

## 盘点

现在模块里共有 21 处 effect（含 layout effect），另有 6 处「渲染时比对上次值再 setState」。

| # | 位置 | 现在做什么 | 替代 | 阶段 |
| --- | --- | --- | --- | --- |
| 1 | `Composer.tsx` 切换聊天后聚焦 | effect 监听 `activeSessionId` | textarea 加 `key={activeSessionId}` 与 `autoFocus={finePointer}`，换聊天即重新挂载并聚焦（草稿在 state 里，不受影响） | 1 |
| 2 | `Composer.tsx` `keepOpen` 镜像 ref | effect 把 `mustStayOpen` 抄进 ref，给延时关闭读 | 删掉。`phoneExpanded` 本来就 `|| mustStayOpen`，延时关闭只需 `setPhoneOpen(false)` | 1 |
| 3 | `Composer.tsx` `queueFor` | 渲染时发现换了聊天就关 Queue | 存 `queueOpenFor: sessionId \| null`，`open = queueOpenFor === activeSessionId` | 1 |
| 4 | `Composer.tsx` `modelRequest` / `approvalRequest` 计数器 | 父组件加一，子组件比对后打开 | 打开状态上提：Composer 持有 `modelOpen`、`approvalOpen`，以受控 `open` / `onOpenChange` 传下去；`/model`、`/permissions` 直接 `setModelOpen(true)` | 1 |
| 5 | `ModelPicker.tsx` 两处 `openRequest` effect | 同上 | 随 #4 删除 | 1 |
| 6 | `ApprovalModePicker.tsx` 断点变化时关闭 | effect 监听 `isPhone` | 记下在哪种布局打开的：`open = openedOn === (isPhone ? 'phone' : 'desktop')` | 1 |
| 7 | `ContextSheet.tsx` `openedAt` | 渲染时比对，重置到初始页 | 打开它的事件里设好页（`openSheet(page)`），页作为受控 prop | 1 |
| 8 | `ModelPicker.tsx` 打开后聚焦搜索框 / 列表、Effort 面板聚焦当前项 | effect + rAF | `autoFocus` 或 ref 回调 `node => node?.focus({ preventScroll: true })` | 1 |
| 9 | `ModelPicker.tsx`、`SlashMenu.tsx` 高亮项滚到可见 | effect 监听 index | 在方向键处理里滚；或高亮行的 ref 回调里 `scrollIntoView({ block: 'nearest' })` | 1 |
| 10 | `SlashMenu.tsx` 进出场动画 + `slashShown` | layout effect 跑 WAAPI，结束后 `onExited` 改 state 卸载 | 常驻 DOM，`data-open` 切换；CSS `transition` + `@starting-style` 做进场，`visibility` + `allow-discrete` 做出场；关闭时 `inert`。`slashShown` / `onExited` 删除。CSS 版看着不一样时退一步：在关闭的事件里直接 `animate()`，结束后 setState | 2 |
| 11 | `ModelPicker.tsx` 侧面板动画 + `shownPanel` | layout effect 跑 WAAPI，结束后 `setShownPanel(null)` | 同 #10 | 2 |
| 12 | `SendStopButton.tsx` 箭头 / 方块变形 | layout effect 比对上次 phase 跑 WAAPI，处理先后顺序和中途反向 | **保留。** 只驱动 DOM，不写 state（`phaseRef` 是 ref）。CSS 很难同样做好先后顺序与从当前帧反向，`SendStopButton.test.tsx` 也精确覆盖了这些。只加注释说明理由 | 保留 |
| 13 | `slash-commands.ts` `usePiCommands` | effect：菜单打开时拉技能列表 | 移进 zustand store：`loadCommands(projectId)` 在打 `/` 或打开 `+` 的事件里调用，组件用选择器读缓存 | 3 |
| 14 | `slash-commands.ts` `useContextUsage` | effect：会话、模型、`version` 变了就拉 | store 的 `loadUsage(sessionId, model)`，在切换聊天、选模型、回合结束（ChatProvider 收到事件处）、打开用量详情时调用；`version` 计数器删除 | 3 |
| 15 | `ContextSheet.tsx` 打开时拉 MCP 列表 | effect | 打开 sheet 的事件里加载，或 `use(promise)` + Suspense（promise 在事件里创建并缓存） | 3 |
| 16 | `use-keyboard-inset.ts` | effect 订阅 `visualViewport` | `useSyncExternalStore(subscribe, getInset)` | 4 |
| 17 | `use-autosize-textarea.ts` | layout effect + ResizeObserver | 桌面 textarea 已有 `field-sizing: content`；只在 `@supports not (field-sizing: content)` 时用 ref 回调里的 ResizeObserver 兜底，输入时在 `onChange` 里量 | 4 |
| 18 | `lib/squircle.ts` 恢复 `data-slot` | layout effect，抢回 Lisse 改掉的 `data-slot` | 测量点改用独立属性（`data-composer-frame`），不再和 Lisse 抢 `data-slot`，这个 effect 删除 | 4 |
| 19 | `Composer.tsx` 手机：点外面收起 | effect 在 document 上挂 `pointerdown` | 合理的外部订阅。改成 form 的 ref 回调里挂、返回清理，只在打开时传这个回调 | 4 |
| 20 | `ChatView.tsx` 落底动画（layout effect） | 比对上次 `isEmpty`，量新旧位置，FLIP 位移 | **保留。** 量布局前后的位置正是 layout effect 的本职，只播动画、不写 state。桌面已不再移动，只剩手机用到；换 View Transitions 手感会变，收益不大。只加注释说明理由 | 保留 |
| 21 | `ChatView.tsx` ResizeObserver + `resize` | 记住输入框静止时的位置，给 #20 用 | **保留**，随 #20。它只写 ref，不写 state | 保留 |
| 22 | `ChatView.tsx` 模块级 `openingWasEmpty` / `openingSession` | #20 的 layout effect 写这两个模块变量，下一次渲染读它们算出 `openingSettle` 传给 `MessageList`（「第一条消息从输入框处升上去」） | 去掉这条暗道：`openingSettle` 由发送事件给出。ChatProvider 在新聊天发出第一条消息时记下该会话 id（state），`ChatView` 在渲染里比对 `activeSessionId` 得出；动画本身仍由 #20 播放 | 1 |

`slashShown`、`shownPanel` 随第 2 阶段删除；`lastApprovalRequest` 随 #4 删除。

## 阶段与提交

每个阶段一个 PR，互不依赖的可以并行。每个都跑 `bun run check`，测试总数不少于上一次。保留的三处（#12、#20、#21）不单独提交，在第 1 个 PR 里顺手补上注释。

1. **推导与事件（#1–#9、#22）。** 不改外观，风险最低。完成后 `Composer.tsx` 不再有 effect，`ModelPicker` 少四处。
2. **去掉动画结束后写 state 的链条（#10、#11）。** 动画效果不变：要在浏览器里浅色、深色、减少动态各看一遍，手机上看一遍，和改动前对比。
3. **数据加载进 store（#13–#15）。** 新建 `state/composer-data.ts`（zustand，项目里已有同类 store）。加载由事件触发；组件只读。旧请求的结果用 key 判断是否还是当前会话 / 项目，不再靠 `cancelled` 标志。
4. **外部订阅（#16–#19）。** 每个改动很小。

原计划的第 5 阶段（落底动画改 View Transitions）取消，见 #20。

完成后加一条 lint 约束，防止回退：oxlint `no-restricted-imports` 对 `components/composer/**`、`components/chat/ChatView.tsx` 禁止从 `react` 引入 `useEffect`、`useLayoutEffect`。`SendStopButton.tsx`、`ChatView.tsx` 两个文件单独豁免，豁免处写明「只驱动 DOM 动画，不写 state」；以后新增的 effect 也照此：写 state 的不允许，只驱动 DOM 的要单独豁免并写理由。

## 风险

- **CSS 版的进出场和原来不一致。** #10、#11 先做 CSS 版，逐帧和原 WAAPI 版对比（时长、曲线、8px / 10px 位移、减少动态时只淡入淡出）；对不上就退回「事件里 `animate()`」的做法，动画代码基本不动，只是换了触发处。
- **`key` 换 textarea 会重新挂载。** 输入法组合中途切换聊天时组合会被打断；这本来就会因为切换而丢失，影响可以接受。斜杠菜单的 `aria-controls` 不受影响。
- **CSS 出场动画要求元素常驻。** 关闭时必须 `inert` 且 `aria-hidden`，否则读屏和 Tab 会进去。
- **store 的数据跨组件共享。** 两个输入框（列表页的手机输入框和聊天页的）会读到同一份技能列表，这是期望行为，但要确认按项目分键。

## 验收

- 没有会写 state 的 effect（包括动画结束回调里 setState）。
- 剩下的 effect 只有 #12、#20、#21 三处，都只驱动 DOM，并有注释说明理由；lint 约束生效。
- 没有「渲染时比对上一次的值再 setState」的写法。
- 所有动画和改动前一致，`SendStopButton.test.tsx` 不改。
- 现有测试全部保留并通过；行为不变：打开 / 关闭、斜杠菜单、模型与权限选择、手机输入框展开收起、发送 / 停止的动画、切换聊天后聚焦。
