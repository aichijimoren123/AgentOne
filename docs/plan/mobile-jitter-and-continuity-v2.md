# 移动端输入抖动残留与 UI 连续性动画第二期改造方案

状态：待确认并逐条实施（基线：PR #71 分支 `fix/composer-squircle-and-trace-scroll` @ `40823da`）。

本文记录当前仍待解决的两大类问题，以及**可直接落地到代码层面的详细实施方案、边界处理、测试计划与验收清单**：
- **Part A**：移动端「先滑动会话内容，再点击输入框聚焦打字」时上下抖动的残留根因与根治方案（A1–A4）。
- **Part B**：按 `ui-continuity-animation` 规范梳理的 9 项连续性动画改造方案（#1–#9），其中 **#1** 直接解决「点击输入框 `+` 时 Drawer 一帧闪现、没有自下而上滑出」的问题。

---

## 0. 当前基线对照（PR #71 已完成 vs 本文待解决）

### 已在 PR #71 解决
- **移除 Lisse，改用原生 CSS `corner-shape: squircle`**：消除 `useLayoutEffect` 时序倒挂与 `observeAnchor` rAF 延迟导致的 `clip-path` 裁切 `+` 按钮问题。
- **消除双自动撑高冲突**：`useAutosizeTextarea` 在支持原生 `field-sizing: content` 时直接跳过 JS 高度写回。
- **修掉 `computeKeyboardInset` 符号反写 + 合并单帧 rAF**：`layoutShrank = small - span.innerHeight > KEYBOARD_FLOOR / 2`，解决地址栏收起跨过 `+80px` 边界时百像素级瞬移。
- **锁死手机壳层与文档级滚动**：`MobileShell` 改为 `fixed inset-0`，`html/body` 在挂载 `[data-phone-page]` 时设置 `overflow: hidden` 与 `overscroll-behavior: none`。
- **聚焦与安全区域对齐**：手机端打开/点击输入框改用 `focus({ preventScroll: true })`；空对话弹键盘时脱离 `my-auto`，并去掉叠加在 `keyboardInset` 之上的 `env(safe-area-inset-bottom)`。
- **消息滚动器去晚一帧与去估算跳变**：`MessageScrollerViewport` 的 `ResizeObserver` 改为同帧同步执行；移除 `MessageScrollerItem` 的 `content-visibility: auto`；清除 `TraceCollapsibleContent`、`FilesChangedCard`、`ErrorCallout` 的 `translateY` 兄弟伪移。

### 仍待解决（本文详细方案覆盖）
1. **Part A**：在「滑动历史消息 → 点击输入框聚焦 → 持续输入」路径下，仍存在 4 个互相叠加的残留抖动触发点（`offsetTop` 振荡穿透、`free-scrolling` 视口缩小时误缩 spacer、`focusText` 漏 `preventScroll`、收起态 `0px` textarea 抢先聚焦）。
2. **Part B**：9 处连续性动画缺口，尤其是点击 `+` 弹出的 `ContextSheet`（#1）因 `key={sheet.seq}` 每次重建 `Drawer.Root` 导致 Base UI 跳过 `data-starting-style` 进场动画。

---

## Part A：移动端「滑完会话再聚焦输入上下抖动」残留根因与根治方案

### A.1 完整复现链路与 4 个残留根因

当用户在 iPhone Safari 聊天页执行：**① 上下滑动消息列表 → ② 点击底部 `Follow up…` 或已展开输入框 → ③ 键盘弹出并连续输入/换行** 时，会依次触发以下 4 个耦合点：

#### 根因 1：`useKeyboardInset` 在未缩水布局视口下仍被 `vv.scroll` 的 `offsetTop` 漂移拉扯
- **代码位置**：`apps/web/src/hooks/use-keyboard-inset.ts:49-58, 95-115`
- **触发链路**：
  1. 滑动会话后，Safari 地址栏可能收起（`innerHeight` 涨到 ~855px > `small` 772px），或维持 772px 未缩水（`layoutShrank === false`）。
  2. 此时公式走 `span.innerHeight - span.offsetTop - span.height`。
  3. 打字、IME 选词或换行时，Safari 为了让光标贴近它期望的可视区域，会频繁微调 `visualViewport.offsetTop`（实测 `?kbdebug` 中会出现 5px–30px 游走）。
  4. 只要单次或累计偏移 ≥ `SETTLE_PX (4px)`，`useKeyboardInset` 就调用 `setInset(last)` → 修改 `<Composer>` 外层的 `paddingBottom` → 整个输入框垂直移动 → Safari 再次发现光标位置变化并重新调整 `offsetTop`，形成 **「`offsetTop` ↔ `paddingBottom` 乒乓振荡」**。

#### 根因 2：`free-scrolling` 状态下视口缩小时，`handleResize` 主动缩短底部 `spacer` 强行 clamp `scrollTop`
- **代码位置**：`patches/@shadcn%2Freact@0.3.1.patch` 中 `Rt`（`Viewport`）的 `ResizeObserver` 与 `Ce`（`handleResize`）
- **触发链路**：
  1. 用户先滑动了会话内容 → `userScrollIntent`（`Oe`）把滚动器模式切成 `modeRef.current = "free-scrolling"`。
  2. 随后点击输入框：输入框展开（`PhoneComposerSurface` 的 `300ms` `grid-rows-[0fr → 1fr]` 每帧改变高度）+ 软键盘弹出（`paddingBottom: keyboardInset`）+ 打字换行（每次 `+22px`），都会不断缩小 `MessageScrollerViewport` 的 `clientHeight`。
  3. `Viewport` 的 `ResizeObserver` 触发 `Ce`：
     ```js
     Ce = f.useCallback(() => {
       if (u.current === "following-bottom" && o.current) { D({ behavior: "auto" }); return }
       if (Te()) return
       u.current === "free-scrolling" && sx(), oe(), O()
     }, [Te, oe, O, D, sx])
     ```
  4. 这里的 `sx()`（即 `syncSpacer()` → `x(0)` → `Math.max(0, Math.ceil(mS()))`）会按**缩小后的 `vp.clientHeight`** 重新计算最后一轮消息底部的最小补白高度 `spacer`。`clientHeight` 变小 → `mS()` 变小 → `spacer` 高度立刻缩短 → 如果用户停在靠近底部的位置，`scrollHeight - clientHeight` 同步收缩，浏览器会强制 clamp `scrollTop` 或重算可滚范围，导致消息区域在展开和换行期间跟着抖动。

#### 根因 3：`Composer.tsx` 的 `focusText()` 漏掉 `{ preventScroll: true }`
- **代码位置**：`apps/web/src/components/composer/Composer.tsx:513-521`
- **现象**：从 `/` 命令菜单或 `+` 抽屉选中 skill 回填草稿时调用 `node.focus()` 未带 `{ preventScroll: true }`，iOS 会额外触发一次视口滚动定位。

#### 根因 4：点击收起态输入框时，同步 `focus()` 命中了高度 `0px` 的 `<textarea>`
- **代码位置**：`apps/web/src/components/composer/PhoneComposerSurface.tsx:50-56`、`apps/web/src/components/composer/Composer.tsx:764-768`
- **触发链路**：
  1. 收起态下 `<textarea>` 在 `grid-rows-[0fr]` 内，实际几何高度为 `0px`，且贴在屏幕最底边。
  2. 点击 stand-in 的 `onOpen` 先 `setPhoneOpen(true)`（异步提交），紧接着同步 `textareaRef.current?.focus({ preventScroll: true })`。
  3. iOS 需要在用户点击事件同步栈内调用 `focus()` 才能拉起键盘（不能推迟到 `rAF`），但因为聚焦瞬间 `textarea` 还在 `0fr` 折叠框里，Safari 会按底部 0px 光标算一次初态，等 `300ms` 展开动画把 `textarea` 撑高后再修正光标位置，产生首帧抖动。

---

### A.2 详细落地方案（A1–A4）

#### A1. `use-keyboard-inset.ts`：区分「键盘尺寸变化」与「打字期 `offsetTop` 游走」，切断乒乓振荡
- **修改文件**：
  - `apps/web/src/hooks/use-keyboard-inset.ts`
  - `apps/web/src/hooks/use-keyboard-inset.test.tsx`
- **具体机制**：
  1. **保留 PR #69 全部既定公式与边界语义**：`computeKeyboardInset(span, small)` 仍严格区分 `layoutShrank`（`small - span.innerHeight > KEYBOARD_FLOOR / 2`）与未缩水态，不改变已有 11 条单元测试的预期结果。
  2. **引入纯函数 `shouldAcceptInsetUpdate(prevSample, nextSample, typingActive)`（方便单元测试覆盖）**：
     - 维护上一次已提交的样本 `{ innerHeight, height, offsetTop, inset }`。
     - **触发 `vv.resize` 或 `window.resize`**（键盘弹起/收起、预测候选栏显隐、地址栏展开/收起）：无条件重算并走 `stableInset`。
     - **仅触发 `vv.scroll`**（`innerHeight` 和 `vv.height` 变化均 `< 2px`，只有 `offsetTop` 在变）：
       - 若 `layoutShrank === true`：公式根本不依赖 `offsetTop`，直接 `return`，零 React 重渲染。
       - 若 `layoutShrank === false` 且 **最近 350ms 内有 `input` / `compositionupdate` 事件**（用户正在连续打字/IME 输入）：**冻结 `inset`**，忽略打字期间 Safari 对 `offsetTop` 的微调，彻底打破 `offsetTop ↔ paddingBottom` 反馈环。
       - 若 `offsetTop` 回到接近 `0`（`< 4px`）或变化来自非打字态的大幅视口复位，正常更新。
  3. **额外优化**：在 `useKeyboardInset` 里仅当 `next !== last` 时才调用 `setInset(next)`（避免重复 `setState`）。
- **新增单元测试**（`use-keyboard-inset.test.tsx`）：
  - `layoutShrank === true` 时连续派发 `vv.scroll`（`offsetTop` 从 260 → 340），断言不会引起 `inset` 变化或多余重渲染；
  - `layoutShrank === false` 时在 `input` 事件后 350ms 内派发 `vv.scroll`（`offsetTop` 抖动 15px），断言 `inset` 保持锁定；
  - 键盘关闭触发 `vv.resize`（`height` 恢复至 772）时，即使仍在 350ms 窗口内也能立刻归零 `inset`。

#### A2. `patches/@shadcn%2Freact@0.3.1.patch`：分离 `Viewport` 缩容与 `Content` 变更对 `spacer` 的处理
- **修改文件**：
  - `patches/@shadcn%2Freact@0.3.1.patch`（同步执行 `bun install --force` 验证补丁干净应用）
  - `apps/web/src/components/ui/pin-scroll.test.tsx`
- **具体机制**：
  - 当前 `Rt`（`MessageScrollerViewport`）和 `pt`（`MessageScrollerContent`）两个 `ResizeObserver` 都共用同一个 `Ce`（`handleResize`）。
  - 将二者拆分为语义清晰的两个回调：
    - `handleContentResize`（仅由 `pt` 的 `ResizeObserver` 调用）：保持原行为 —— `following-bottom` 贴底、`anchored-to-message` 重锚定、`free-scrolling` 下执行 `syncSpacer()`（因为消息正文增高或折叠收起确实改变了内容真实高度）。
    - `handleViewportResize`（仅由 `Rt` 的 `ResizeObserver` 调用）：
      - `following-bottom` 仍贴底（但保持同帧同步执行，无 1 帧滞后）；
      - `anchored-to-message` 仍调用 `Te()` 保持用户问题锚点不跑；
      - **`free-scrolling` 模式下只刷新滚动边界状态与可见性（`oe(), O()`），不再调用 `sx()` 缩短底部 `spacer`**！
      - 等用户下一次真正滑动或内容高度变化时，再由 `handleContentResize` / 滚动同步自然调整 `spacer`。
- **为什么根治**：滑动完历史消息（`free-scrolling`）后，无论键盘弹起把视口压矮 360px、还是输入框展开 300ms 逐帧压矮、还是打字换行压矮 22px，底部 `spacer` 都不会突然回缩，浏览器不会 clamp `scrollTop`，历史阅读位置纹丝不动。
- **新增单元测试**（`pin-scroll.test.tsx`）：
  - 模拟用户先在 `MessageScroller` 内滚动（进入 `free-scrolling`），随后缩小 `viewport.clientHeight`（模拟键盘弹起/输入框增高），断言 `spacer` 高度保持不变、`scrollTop` 不被拉动。

#### A3. `Composer.tsx`：补齐 `focusText` 的 `preventScroll` 与手机端点击打开首帧稳定
- **修改文件**：
  - `apps/web/src/components/composer/Composer.tsx`
  - `apps/web/src/components/composer/PhoneComposerSurface.tsx`
- **具体机制**：
  1. `Composer.tsx:517`：`node.focus()` 改为 `node.focus({ preventScroll: true })`。
  2. `Composer.tsx:764`：`onOpen` 中点击 stand-in 时，先用 `flushSync(() => setPhoneOpen(true))` 再同步执行 `textareaRef.current?.focus({ preventScroll: true })`：
     - 因为仍在同一个 `click` 用户手势同步栈内，iOS 依然会立刻拉起软键盘；
     - 但在 `focus()` 触发的一瞬间，`data-expanded="true"` 和 `grid-rows-[1fr]` 已经提交到 DOM（不再是 `aria-hidden="true"` + `tabIndex={-1}` + `0fr` 的不可聚焦态），彻底消除「先聚焦隐藏 0px 输入框 → 再展开」导致的初态光标跳算与可访问性瞬态错配。
  3. 同步检查 `PhoneComposer.tsx:180` 的 `open()`：同样在 `expand()` 外套 `flushSync`，再调用 `textareaRef.current?.focus({ preventScroll: true })`，并移除 `useEffect([expanded])` 中多余的二次 `rAF` `focus()`（仅在外部受控打开且焦点不在 textarea 时保留一次 `preventScroll: true` 聚焦）。

#### A4. 实机 `?kbdebug` 验证增强（可选但强烈建议）
- **修改文件**：`apps/web/src/components/dev/KeyboardDebugHud.tsx`（仅当 URL 带 `?kbdebug` 时挂载，平时零开销）
- **增强内容**：在 HUD 输出行里补充消息滚动器当前状态：`vpH`（`viewport.clientHeight`）、`st`（`viewport.scrollTop`）、`sp`（`spacer.offsetHeight`），以及 `useKeyboardInset` 实际算出的 `inset` 值（当前 HUD 第 64 行写死显示旧公式 `window.innerHeight - vh - ot`，容易误导排查，应改为调用 `computeKeyboardInset` 输出真实生效值）。
- **验证动作**：打开 `?kbdebug`，在 iPhone 上先上滑一段消息，再点输入框、连续打 3 行中文（含 IME 选词）并换行，确认 `inset`、`st`、`sp` 全程无反复跳变。

---

## Part B：UI 连续性动画第二期详细方案（#1–#9）

> 所有改造严格遵循 `.agents/skills/ui-continuity-animation/SKILL.md` 第 1–6 节与 `docs/plan/ui-continuity-animations.md` §0：
> - 缓动曲线：`--ease-continuity: cubic-bezier(0.32, 0.72, 0, 1)`；同屏重排 `180ms ease-in-out`。
> - 禁止新增第三方依赖，不改路由架构，不破坏原有功能、最终落位与全部既有测试。
> - 窗口 resize 与 `768px` 断点切换静态豁免（不播转场动画）。
> - `prefers-reduced-motion: reduce` 下移除位移与缩放，仅保留 ~`150ms` 淡入淡出。

---

### #1. 手机端输入框 `+` 抽屉（`ContextSheet`）无法自下而上滑出 【P0 / 已定位确切根因】

#### 问题与根因
1. `apps/web/src/components/composer/Composer.tsx:113-118, 718`：
   ```tsx
   const openSheet = useCallback((page: ContextPage = 'root') => {
     setSheet((current) => ({ open: true, page, seq: current.seq + 1 }))
   }, [])
   ...
   <ContextSheet key={sheet.seq} open={sheet.open} ... />
   ```
   每次点击 `+` 都会递增 `key={sheet.seq}`，导致 React 销毁旧的 `<Drawer.Root>`、挂载全新 `<Drawer.Root open={true}>`。
   而 `@base-ui/react/internals/useTransitionStatus.mjs:15-21` 在 `animateInitialOpen = false`（默认值）时，**首次挂载即为 `open = true` 会跳过 `'starting'` 态**，导致 `data-starting-style` 从不出现，整个抽屉一帧硬闪出来。
2. 同类顺手加固：`apps/web/src/components/mobile/PhoneSheet.tsx:46` 与 `apps/web/src/components/common/BottomSheet.tsx:43` 的 `Drawer.Popup` 漏写了 `data-swiping:duration-0`（只写在了 `Drawer.Backdrop` 上），且 `var(--drawer-swipe-movement-y)` 未给 `0px` 兜底值；慢速下拉拖拽时若未关闭过渡时长，抽屉会产生拖尾滞后感。

#### 详细代码方案
1. **`apps/web/src/components/composer/Composer.tsx`**
   - 去掉 `sheet.seq`，改为：
     ```tsx
     const [sheet, setSheet] = useState<{ open: boolean; page: ContextPage }>({ open: false, page: 'root' })
     const openSheet = useCallback((page: ContextPage = 'root') => {
       setSheet({ open: true, page })
     }, [])
     const setSheetOpen = useCallback((open: boolean) => {
       setSheet((current) => ({ ...current, open }))
     }, [])
     ```
   - 渲染 `<ContextSheet open={sheet.open} onOpenChange={setSheetOpen} initialPage={sheet.page} ... />`（不再传 `key`，让 `Drawer.Root` 在手机端持久化挂载，使 `open: false → true` 与 `true → false` 都能完整走完 `starting → open → ending` 生命周期）。
2. **`apps/web/src/components/composer/ContextSheet.tsx`**
   - 采用与 `PhoneChatDetailsSheet.tsx:47-55` 一致的**渲染期状态同步（无多余 `useEffect`）**：
     ```tsx
     const [page, setPage] = useState<ContextPage>(initialPage)
     const [wasOpen, setWasOpen] = useState(open)
     if (open !== wasOpen) {
       setWasOpen(open)
       if (open) {
         setPage(initialPage)
         setServerError(null)
       }
     }
     ```
   - 关键细节：**关闭时（`open` 变为 `false`）不立即重置 `page`**，防止在 450ms 向下收起动画播放中途，抽屉内容突然从 Permissions / Skills 闪回 Context 根页；等到下一次 `open` 变为 `true` 时再重置为新的 `initialPage`。
3. **`apps/web/src/components/mobile/PhoneSheet.tsx` & `apps/web/src/components/common/BottomSheet.tsx`**
   - 在 `Drawer.Popup` 的 className 中补上 `data-swiping:duration-0`（与 `Drawer.Backdrop` 一致），并将 `[transform:translateY(var(--drawer-swipe-movement-y))]` 改为 `[transform:translateY(var(--drawer-swipe-movement-y,0px))]`，确保下拉拖拽 1:1 零延迟跟手。
   - 核对动画参数：展开/收起 `450ms cubic-bezier(0.32, 0.72, 0, 1)`，拖拽松手按速度 `calc(var(--drawer-swipe-strength)*400ms)` 滑向最近端；`motion-reduce:` 下 `[transform:none]` + `transition-opacity duration-150`。

#### 待改文件与测试
- 文件：`Composer.tsx`、`ContextSheet.tsx`、`PhoneSheet.tsx`、`BottomSheet.tsx`、`ContextSheet.test.tsx`
- 测试用例：
  - 既有 `ContextSheet.test.tsx`（含 `/permissions` 直达、子页返回）与 `Composer.phone.test.tsx` 全部不变且通过；
  - 新增用例：在 `Composer` 手机端连续打开 → 关闭 → 再次打开 `+` 抽屉，验证 `Drawer.Popup` 是同一个过渡生命周期（触发 `data-starting-style`），且第二次打开从 `root` 页开始、关闭期间不会在退场前把二级页闪回 `root`。

#### 验收自检
- 点击 `+`：抽屉自底部平滑升起（450ms），遮罩同步渐暗，无闪现；
- 慢速下拉把手：抽屉 1:1 跟手、无滞后、松手顺势落回或关闭、无首尾跳变；
- 上升动画播到一半点遮罩或下拉：从当前帧立刻平滑收回；
- 开启 Reduce Motion：无位移，仅 150ms 淡入淡出。

---

### #2. 手机端聊天页「More → Tools」工具面板接入右滑 `Drawer` 【P0】

#### 问题与根因
`apps/web/src/components/layout/MobileShell.tsx:150-154`：
```tsx
{panelOpen && screen === 'thread' ? (
  <div className="fixed inset-0 z-40 flex flex-col bg-shell pt-[env(safe-area-inset-top,0px)] pb-[env(safe-area-inset-bottom,0px)]">
    <SidePanel className="h-full w-full" project={project} isDesktop={false} onCollapse={closePanel} />
  </div>
) : null}
```
条件渲染直接挂载/卸载，没有滑入/滑出动画，也不支持向右拖拽关闭。而本仓库此前在 `AppShell.tsx`（commit `281f686`）已经实现过一套成熟的 Base UI 右滑 `Drawer` 方案，迁移到 `MobileShell` 时丢失了。

#### 详细代码方案
1. **`apps/web/src/components/layout/MobileShell.tsx`**
   - 保持 `Drawer.Root` 持久挂载：
     ```tsx
     const toolsOpen = panelOpen && screen === 'thread'
     ```
     ```tsx
     <Drawer.Root open={toolsOpen} onOpenChange={onPanelOpenChange} swipeDirection="right">
       <Drawer.Portal>
         <Drawer.Backdrop className="fixed inset-0 z-40 bg-black opacity-[calc(0.25*(1-var(--drawer-swipe-progress)))] transition-opacity duration-[400ms] ease-(--ease-continuity) data-swiping:duration-0 data-starting-style:opacity-0 data-ending-style:opacity-0 data-ending-style:duration-[calc(var(--drawer-swipe-strength)*380ms)] motion-reduce:duration-150 motion-reduce:data-ending-style:duration-150" />
         <Drawer.Viewport className="fixed inset-0 z-40 flex items-stretch justify-end">
           {/* 右侧 3rem bleed 防止左拉过冲露边；内容全宽且遵守安全区域 */}
           <Drawer.Popup className="-mr-12 flex h-full w-[calc(100vw+3rem)] touch-pan-y flex-col bg-shell pt-[env(safe-area-inset-top,0px)] pr-[calc(3rem+env(safe-area-inset-right,0px))] pb-[env(safe-area-inset-bottom,0px)] pl-[env(safe-area-inset-left,0px)] outline-none [transform:translateX(var(--drawer-swipe-movement-x,0px))] transition-transform duration-[400ms] ease-(--ease-continuity) data-swiping:duration-0 data-swiping:select-none data-starting-style:[transform:translateX(calc(100%-3rem+2px))] data-ending-style:[transform:translateX(calc(100%-3rem+2px))] data-ending-style:duration-[calc(var(--drawer-swipe-strength)*380ms)] motion-reduce:[transform:none] motion-reduce:transition-opacity motion-reduce:duration-150 motion-reduce:data-starting-style:[transform:none] motion-reduce:data-starting-style:opacity-0 motion-reduce:data-ending-style:[transform:none] motion-reduce:data-ending-style:opacity-0 motion-reduce:data-ending-style:duration-150">
             <SidePanel className="h-full w-full" project={project} isDesktop={false} onCollapse={closePanel} />
           </Drawer.Popup>
         </Drawer.Viewport>
       </Drawer.Portal>
     </Drawer.Root>
     ```
   - **关键细节**：
     - Base UI 的 `Drawer.Portal` 在 `open === false` 且非 `ending` 状态时不会挂载子树，因此关闭时不会在后台挂载 `SidePanel` 或建立多余请求；在退场动画播放期间则自动保持 `SidePanel` 挂载直到滑出完毕。
     - `SidePanel` 内的 `TerminalTab`（`xterm.js`）和横向滚动画布需注意不和右滑手势抢事件：Base UI Drawer 自动忽略可横向滚动元素，若发现终端手势冲突可给终端区域补 `data-base-ui-swipe-ignore`。
     - 保留既有 `PANEL_STATE` 历史栈同步逻辑（`MobileShell.tsx:66-85`）：系统 Back / 边缘手势 / 右滑关闭 / 点击返回按钮 4 种路径都能正确调用 `onPanelOpenChange(false)` 并弹出历史栈。
     - 焦点管理：`Drawer.Popup` 打开时 Base UI 自动将焦点移入面板，关闭后焦点自动退回原触发元素（`More` 按钮）。

#### 待改文件与测试
- 文件：`apps/web/src/components/layout/MobileShell.tsx`
- 测试验证：`MobileShell.test.tsx` 中 `the side panel only opens over a chat...` 和 `the side panel takes a history entry...` 全部保持通过（注意 `SidePanel` 的 `role="complementary"` 仍可通过 `findByRole('complementary', { name: 'Side panel' })` 查到）。

---

### #3. 手机端四大 Sheet 的二级页面推入/退回过渡 【P1】

#### 问题与根因
以下 4 个基于 `PhoneSheet` 的多页抽屉在「根页 ↔ 子页」切换时全部是硬切 JSX：
1. `ContextSheet.tsx`（`root` ↔ `skills` / `mcp` / `permissions`）
2. `PhoneSettings.tsx`（`root` ↔ `option:*` / `section:*` / `section:*/subpath`）
3. `PhoneChatDetailsSheet.tsx`（`details` ↔ `rename`）
4. `NewWorkspaceSheet.tsx`（`browse` ↔ `type`）

#### 详细代码方案
1. **在 `apps/web/src/components/mobile/PhoneSheet.tsx` 内置轻量、零重排的 `pageKey` / `pageDirection` 过渡**
   - 新增两个可选 props（完全向后兼容，不传时零行为变化）：
     ```ts
     /** 当前页标识；变化时对抽屉内容区播放前进/后退过渡，并将滚动区复位到顶部。 */
     pageKey?: string
     /** 推进方向：前进从右侧 +24px 进入，返回从左侧 -24px 进入。默认 'forward'。 */
     pageDirection?: 'forward' | 'back'
     ```
   - 在 `PhoneSheet` 内使用 `useLayoutEffect([open, pageKey])`（仅当 `open` 且 `pageKey` 较上次真实变化时触发，**抽屉刚打开的首帧不播**，避免和抽屉纵向滑出叠加）：
     - 取消前一次正在播放的 WAAPI 动画（支持快速连点「进子页 → 立刻点 Back」从当前渲染帧接管）；
     - 滚动容器 `contentRef.current?.scrollTo(0, 0)`；
     - 正常动效：`translate3d(±24px, 0, 0) + opacity: 0 → translate3d(0, 0, 0) + opacity: 1`，时长 `320ms`，曲线 `cubic-bezier(0.32, 0.72, 0, 1)`；
     - `prefersReducedMotion()`：`opacity: 0 → 1`，时长 `150ms`，无任何位移。
   - **标题同步轻过渡**：给 `Drawer.Title` 包一层按 `pageKey` 触发的 `150ms` 淡入（或在 `title` 变化时随方向做 `±8px` 轻移淡入），外层顶栏与关闭/返回按钮框体保持不动。
2. **四个调用方接入（各仅需约 5–10 行）**：
   - `ContextSheet.tsx`：记录方向（`root → 子页` 为 `forward`，`子页 → root` 为 `back`），传 `pageKey={page}` 与 `pageDirection`。
   - `PhoneSettings.tsx`：按 `stack.length` 比较上一次深度（变深 `forward`，变浅 `back`），传 `pageKey={page}` 与 `pageDirection`（并可移除原第 111 行手动 `scrollTo(0, 0)` 的 `useEffect`）。
   - `PhoneChatDetailsSheet.tsx`：`details → rename` 为 `forward`，`rename → details` 为 `back`，传 `pageKey={page}`。
   - `NewWorkspaceSheet.tsx`：`browse → type` 为 `forward`，`type → browse` 为 `back`，传 `pageKey={page}`。
3. **无障碍焦点**：进入二级页时，若页面有表单输入保持表单聚焦，否则由浏览器自然焦点留在标题/返回按钮，不抢走屏幕阅读器播报。

#### 待改文件与测试
- 文件：`PhoneSheet.tsx`、`ContextSheet.tsx`、`PhoneSettings.tsx`、`PhoneChatDetailsSheet.tsx`、`NewWorkspaceSheet.tsx`
- 测试验证：`ContextSheet.test.tsx`、`PhoneSettings.test.tsx`、`PhoneSettingsForms.test.tsx`、`PhoneSettingsForms2.test.tsx`、`PhoneChatDetailsSheet.test.tsx` 全部不变且通过。

---

### #4. `<Segmented>` 与 `PhonePullRequestPage` 标签栏接入共享滑动胶囊 【P1】

#### 问题与根因
- `apps/web/src/components/ui/segmented.tsx:46-75`：每个选项按钮自己切换 `bg-card shadow-(--shadow-float)`，点击时选中态直接消失再重现。
- `apps/web/src/components/pull-request/PhonePullRequestPage.tsx:319-350`：`Overview / Discussion / Commits` 三个 tab 直接切 `bg-control-fill`，下方 panel 内容也直接硬切。

#### 详细代码方案
1. **`apps/web/src/components/ui/segmented.tsx`**
   - 给外层 `radiogroup` 加 `ref={groupRef}` 与 `relative`；
   - 调用现有 `useSlidingIndicator`：
     ```tsx
     const groupRef = useRef<HTMLDivElement>(null)
     const indicatorRef = useSlidingIndicator({
       containerRef: groupRef,
       activeKey: value,
       layoutKey: options.length,
       selector: '[role="radio"][aria-checked="true"]',
     })
     ```
   - 在按钮前渲染一枚共享胶囊：
     ```tsx
     <div
       ref={indicatorRef}
       aria-hidden="true"
       className="pointer-events-none absolute top-0 left-0 z-0 rounded-(--radius-control) bg-card opacity-0 shadow-(--shadow-float) ring-1 ring-border-subtle"
     />
     ```
   - 按钮本身改为 `relative z-1`，移除选中态的 `bg-card shadow-(--shadow-float) ring-1 ring-border-subtle`（保留文字颜色 `text-foreground` / `text-destructive` / `text-muted-foreground` 与 `focus-visible:ring-2`）。
   - **动画特性（由 `useSlidingIndicator` 自动提供）**：前缘先走、后缘跟进、中段伸展并压缩交叉轴高度约 15%；桌面 `270ms` / 手机 `400ms`；连点中途接管；`ResizeObserver` 与断点切换静默落位；`prefersReducedMotion()` 下纯 `150ms` 淡入。
2. **`apps/web/src/components/pull-request/PhonePullRequestPage.tsx`**
   - 给 `Tabs` 的 `role="tablist"` 容器加 `relative` + `ref={listRef}`，接入 `useSlidingIndicator`：
     ```tsx
     const indicatorRef = useSlidingIndicator({
       containerRef: listRef,
       activeKey: tab,
       layoutKey: `${commits ?? ''}:${comments ?? ''}`,
       selector: '[role="tab"][aria-selected="true"]',
     })
     ```
   - 渲染圆角胶囊 `<div ref={indicatorRef} aria-hidden="true" className="pointer-events-none absolute top-0 left-0 z-0 rounded-full bg-control-fill opacity-0" />`，按钮保留 `relative z-1` 与文字颜色切换。
   - 在 `PhonePullRequestPage` 中记录上一次 tab 索引（`overview: 0, discussion: 1, commits: 2`），切换时用现成的 `playContentEnter(panelRef.current, nextIndex > prevIndex ? 1 : -1)` 让新内容从所选标签同侧滑入淡入（手机 `320ms`，减弱动态效果 `150ms` 纯淡入）。

#### 待改文件与测试
- 文件：`apps/web/src/components/ui/segmented.tsx`、`apps/web/src/components/pull-request/PhonePullRequestPage.tsx`
- 测试验证：`SettingsSections.test.tsx`、`PhonePullRequestPage.test.tsx` 全部通过；键盘左右方向键切换 `<Segmented>` 时胶囊平滑跟随、焦点正常移动。

---

### #5. 手机端「View PR」页面推入/退回过渡与多 PR 抽屉衔接 【P2】

#### 问题与根因
1. `PhonePullRequestPage` 在 `MobileShell.tsx:142` 通过条件渲染叠在保持挂载的聊天页上（`fixed inset-0 z-30`）；虽然路由变化走 `document.startViewTransition` 的 `phone-page` 动画，但：
   - 不支持 View Transitions API 的浏览器直接闪现/闪退；
   - 在 `ViewPrButton.tsx:66-69` 中，当存在多个 PR 时，点选一行同时执行 `setPicking(false)` 和 `open(item)`，导致 `BottomSheet` 的 450ms 向下退场与 `startViewTransition` 快照截屏撞在一起，快照里会残留半透明黑幕。

#### 详细代码方案
1. **`apps/web/src/components/pull-request/ViewPrButton.tsx`**
   - 多 PR 抽屉点选某行后，先关闭 `BottomSheet`（`setPicking(false)`），待一帧微过渡或确认 Backdrop 隐藏后再调用 `open(item)`（或者使用 `flushSync(() => setPicking(false))` 后推入路由，确保 View Transition 的 `old` 快照干净地只拍到聊天页，不带半截遮罩）。
2. **`apps/web/src/components/pull-request/PhonePullRequestPage.tsx` & `apps/web/src/index.css`**
   - 仅当 `!('startViewTransition' in document)` 时启用 CSS `@starting-style` 降级滑入（`translateX(100%) → 0`，`450ms --ease-continuity`；`motion-reduce:` 改为 `150ms` 淡入）。
   - 支持 View Transitions 的浏览器继续完全交给 `phone-page` 规则与 `browserAnimated(event)`（`hasUAVisualTransition`）处理，**绝不双重播动画**。

#### 待改文件与测试
- 文件：`ViewPrButton.tsx`、`PhonePullRequestPage.tsx`
- 测试验证：`PhonePullRequestPage.test.tsx` 全部通过（确保多 PR 选择后路由跳转断言仍同步或可被既有测试等待捕获）。

---

### #6. 列表页 `PhoneComposer` 展开遮罩与卡片生长同步淡入淡出 【P2】

#### 问题与根因
`apps/web/src/components/mobile/PhoneComposer.tsx:200-214`：
`PhoneComposerSurface` 展开/收起耗时 `300ms ease-(--ease-continuity)`，但背景遮罩 `{expanded ? <button data-phone-composer-backdrop="" className="fixed inset-0 z-20 bg-black/40" ... /> : null}` 是瞬间挂载和销毁的，没有渐变过渡。

#### 详细代码方案
1. **`apps/web/src/components/mobile/PhoneComposer.tsx`**
   - 方案 A（推荐，与 `MobileShell.test.tsx` 100% 兼容）：
     - 遮罩使用 `@starting-style`（Tailwind v4 `starting:opacity-0`）做进场淡入：
       ```tsx
       className="fixed inset-0 z-20 bg-black/40 transition-opacity duration-300 ease-(--ease-continuity) starting:opacity-0 motion-reduce:duration-150"
       ```
     - 为退场也补平滑淡出，可增加 `backdropMounted` / 退场状态（仅在有真实 CSS transition 环境下延迟卸载；在 `happy-dom` 测试环境或 `prefersReducedMotion()` 下关闭即刻移除，或者仅在展开期间保留 `data-phone-composer-backdrop=""` 属性，退场动画期间移除该属性并设 `pointer-events-none opacity-0`，`onTransitionEnd` 后彻底卸载）。
   - 这样既满足：
     - 展开时遮罩与卡片 `300ms` 同步淡入；
     - 收起时遮罩平滑淡出不闪黑；
     - 中途再点输入框可立即打断淡出并无缝接管回到 `opacity: 1`；
     - `MobileShell.test.tsx:252, 267` 对 `[data-phone-composer-backdrop]` 的断言全部无需改动。

#### 待改文件与测试
- 文件：`apps/web/src/components/mobile/PhoneComposer.tsx`
- 测试验证：`MobileShell.test.tsx` 全部通过。

---

### #7. 全局 `<Dialog>` 弹窗过渡节奏统一 【P2】

#### 问题与根因
`apps/web/src/components/ui/dialog.tsx:28, 49`：
`DialogOverlay` 与 `DialogContent` 均写死 `duration-100` 且未指定 `ease-(--ease-continuity)`，在桌面端与菜单（`240ms --ease-continuity`）割裂、近乎闪烁。

#### 详细代码方案
- **`apps/web/src/components/ui/dialog.tsx`**：
  - `DialogOverlay`：`duration-100` → `duration-220 max-md:duration-350 ease-(--ease-continuity)`
  - `DialogContent`：`duration-100` → `duration-220 max-md:duration-350 ease-(--ease-continuity)`
- 减弱动态效果：`index.css` 底部 `@media (prefers-reduced-motion: reduce)` 已把 `--tw-enter-scale: 1`、`--tw-exit-scale: 1`、`--tw-animation-duration: 150ms` 覆盖到所有 `tw-animate-css` 弹窗，无需重复写规则。

#### 待改文件与测试
- 文件：`apps/web/src/components/ui/dialog.tsx`
- 风险：极低。

---

### #8. 手机端会话搜索（`PhoneSessionSearch`）输入筛选行 FLIP 重排 【P2】

#### 问题与根因
桌面端侧栏 `SessionList.tsx` 已实现 `useSessionFilterMotion`（180ms `ease-in-out` FLIP 滑动重排），而手机端 `apps/web/src/components/mobile/PhoneSessionSearch.tsx` 输入关键词时列表行直接跳变。

#### 详细代码方案
1. **`apps/web/src/components/mobile/PhoneSessionSearch.tsx`**
   - 给 `<ul>` 加 `ref={listRef}`，给每个 `<li key={session.id}>` 标上 `data-session-row-id={session.id}`。
   - 新增轻量 `useLayoutEffect([query, matches])`：
     - **跳过首帧（刚打开时）和 `prefersReducedMotion()`**；
     - 每次渲染后，读取当前 `listRef` 滚动画布视口（`closest('.overflow-y-auto')`）内最多前 **30 条**可见行的 `getBoundingClientRect().top`；
     - 与上一次保存的 `Map<string, number>` 比对：
       - 已存在且 `|prevTop - nextTop| >= 1`：取消该行旧动画并播放 WAAPI `[{ transform: translate3d(0, delta, 0) }, { transform: 'none' }]`，`duration: 180, easing: 'ease-in-out'`；
       - 新进入列表的匹配项：播放 `[{ opacity: 0 }, { opacity: 1 }]`，`duration: 140, delay: 90, easing: 'ease-out', fill: 'backwards'`（在重排过半后淡入，符合规范 §3 淡入时机）。
     - 窗口 resize 时清空位置缓存（静态豁免）。

#### 待改文件与测试
- 文件：`apps/web/src/components/mobile/PhoneSessionSearch.tsx`
- 测试验证：`MobileShell.test.tsx` 中 `search filters this host by title and opens the matching session` 保持通过。

---

### #9. 图片灯箱（`ImageLightbox`）从缩略图共享元素展开与缩回 【P3】

#### 问题与根因
`apps/web/src/components/common/ImageLightbox.tsx:66-70` 目前无论用户点击页面上哪张缩略图，大图都只在屏幕中央 `scale(0.95) → 1` 淡入，缺乏空间来去感。

#### 详细代码方案
1. **`apps/web/src/components/common/ImageLightbox.tsx`**
   - 新增可选 prop：`getOriginRect?: (index: number) => DOMRect | null`（不传时无缝回退到现有居中缩放淡入）。
   - **展开（Open）**：
     - 图片渲染后（`useLayoutEffect` 监听 `open` 从 `false → true`），若 `!prefersReducedMotion()` 且 `origin = getOriginRect?.(index)` 存在且在视口内：
       - 读取目标 `img.getBoundingClientRect()`（若图片尚未完成首次布局则回退居中缩放，避免除零）；
       - 计算中心点差值 `(dx, dy)` 与缩放比 `(sx, sy)`（取 `Math.max(origin.width / target.width, origin.height / target.height)` 防止拉伸变形）；
       - 用 WAAPI 播放 `translate3d(dx, dy, 0) scale(s) → none`，桌面 `260ms` / 手机 `400ms`，`cubic-bezier(0.32, 0.72, 0, 1)`，同时配合圆角与遮罩同步淡入。
   - **关闭（Close）**：
     - 拦截关闭触发（点击背景、点击 X、按 Escape），先读取**当前 `index` 对应缩略图**的最新 `origin = getOriginRect?.(index)`：
       - 若原缩略图仍在可视区域内，用 WAAPI 从当前位置反向缩回 `origin`（同时遮罩淡出），动画 `onfinish` 后再真正执行 `onClose()`；
       - 若用户已切图导致原图不在视口内，或开启了 Reduce Motion，则直接走原地淡出（150ms）。
   - **中途打断**：关闭动画进行中再次点击或操作，立即 `cancel()` 动画，不锁定输入。
2. **`apps/web/src/components/chat/ImageAttachments.tsx`**
   - 在 `DraftAttachments` 与 `SentAttachments` 中用 `tileRefs = useRef<Map<number, HTMLElement>>(new Map())` 记录每张缩略图按钮的 DOM 引用，传 `getOriginRect={(i) => tileRefs.current.get(i)?.getBoundingClientRect() ?? null}` 给 `ImageLightbox`。

#### 待改文件与测试
- 文件：`apps/web/src/components/common/ImageLightbox.tsx`、`apps/web/src/components/chat/ImageAttachments.tsx`
- 测试验证：`ImageAttachments.test.tsx` 保持全部通过；手动验证多图左右切换后关闭、长图/竖图缩略图、原图滚出视口后关闭、Reduce Motion 四类边界。

---

## 3. 分批实施路线与固定验收流程

### 推荐执行顺序（严格遵守「一次只改一条，核对自检通过后再提交」）

| 批次 | 编号 | 目标 | 预计改动量 |
| --- | --- | --- | --- |
| **第一批** | **Part B #1** | 修复 `+` 抽屉 `ContextSheet` 不滑出 + 补齐 `PhoneSheet` / `BottomSheet` 拖拽 `duration-0` | 4 文件，~35 行 |
| **第一批** | **Part A（A1–A4）** | 根治「滑完会话再聚焦输入上下抖动」残留（`offsetTop` 防乒乓 + `free-scrolling` 冻结 spacer + `flushSync` 防 0px 聚焦 + `?kbdebug` 补全） | 6 文件，~90 行 |
| **第一批** | **Part B #2** | 手机端聊天页 More → Tools 面板接入右滑 `Drawer` | 1 文件，~35 行 |
| **第二批** | **Part B #4** | `<Segmented>` 与 `PhonePullRequestPage` 标签栏接入 `useSlidingIndicator` | 2 文件，~50 行 |
| **第二批** | **Part B #3** | 手机端四大 Sheet（`ContextSheet` / `PhoneSettings` / `PhoneChatDetailsSheet` / `NewWorkspaceSheet`）二级页推入/退回过渡 | 5 文件，~90 行 |
| **第二批** | **Part B #6 & #7** | `PhoneComposer` 遮罩同步淡入 + 全局 `<Dialog>` 曲线时长统一 | 2 文件，~25 行 |
| **第三批** | **Part B #5、#8、#9** | PR 页降级与多 PR 衔接、手机搜索 FLIP、图片灯箱缩略图共享展开 | 6 文件，~150 行 |

### 每条完成后的必跑验收清单（不可跳过）
1. **自动化检查**：
   - `bun run format` → `bun run check`（`format:check` + `lint` 0 error 无新增 warning + `typecheck` + server & web 全部测试通过且用例总数不减少）
   - `bun run --filter @agent-desk/web build`（生产构建通过）
2. **三项实机 / 浏览器交互检查**（若缺少真机环境则明确列出步骤交由用户验证，绝不虚报通过）：
   - **慢速拖拽 / 展开**：检查首尾交接处有无 1px 跳变、拖尾滞后或露边；
   - **中途打断返回**：动画播到一半点击返回、点遮罩或反向切换，检查是否从当前帧无缝接管退回；
   - **减弱动态效果（Reduce Motion）**：开启系统开关后，确认位移与缩放全部关闭，仅保留状态切换与 ~150ms 淡入淡出。
3. **无障碍与多态核对**：
   - 打开后焦点进入标题或首个控件，关闭后焦点回到触发按钮；
   - 浅色 / 深色 / Strong 对比度、手机（< 768px）与桌面（≥ 768px）、长短文本 / 空列表 / 滚动后列表均与静止设计稿一致。
