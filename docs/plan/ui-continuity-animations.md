# UI 连续性动画改造计划与进度记录

状态：#1–#10 已完成并提交。#1–#3 在 `feat/ui-continuity-animations`，#4–#10 在 PR 分支 `cursor/composer-dock-sliding-pill-2701`。

---

## 0. 动效基准与工程约定

面向当前技术栈（React 19 + Tailwind CSS v4 + `@base-ui/react` + `react-resizable-panels`，不引入额外动画库），统一遵循以下约束：

1. **共享动效 Token**（定义于 `apps/web/src/index.css` 与 `apps/web/src/hooks/use-reduced-motion.ts`）
   - 主缓动曲线：`--ease-continuity: cubic-bezier(0.32, 0.72, 0, 1)`（快起慢收）。
   - 减弱动态效果时长：`--duration-reduced: 150ms`。
   - 桌面端常规时长 `240–280ms`（键盘快捷键触发缩短至 `200–220ms`）；移动端面板/抽屉 `380–450ms`；同屏列表重排 `180–200ms ease-in-out`；交错淡入间隔 `25ms`。
2. **渲染性能与打断**
   - 浮层、抽屉、重排与标签胶囊优先使用纯 `transform` / FLIP / Web Animations API，禁止触发每帧重排。
   - 桌面分栏推拉（左右侧边栏）：因主对话容器四周带 `1px` 边框与圆角且另一侧需贴紧视口/分栏边缘，采用「外层轨道平滑过渡 + 侧栏/面板内部定宽锁定」的方式，保证侧栏与 `xterm.js` / `@pierre/diffs` / `FilesTab` 内部零挤压、零重排。
   - 所有过渡均须支持**动画中途随时反向打断**，从当前渲染帧无缝接管，禁止等待结束或锁定输入。
   - **静态豁免**：调整窗口大小与跨 `768px` 响应式断点切换不触发转场动画。
3. **无障碍与每条提交前验收**
   - 开启系统「减弱动态效果（`prefers-reduced-motion: reduce`）」时，关闭位移与缩放，仅保留状态切换与约 `150ms` 的淡入淡出。
   - 打开新面板/抽屉后焦点移入标题或首个控件，关闭后焦点退回触发按钮（且不干扰键盘快捷键在输入框输入时的焦点体验）。
   - 每完成一条，先跑 `bun run check`（格式、lint、类型、测试全部通过且用例数不减少），并在真实浏览器检查三项动作（慢速拖拽与首尾交接、中途反向打断、减弱动态效果）后再单条提交。

---

## 1. 已完成条目

### Commit 1（#3）：全局「减弱动态效果」基础层
- **Commit**：`6000c17` — `feat(web): add reduced-motion tokens and fallback baseline`
- **改动文件**：
  - `apps/web/src/index.css`
  - `apps/web/src/hooks/use-reduced-motion.ts`
  - `apps/web/src/components/common/BottomSheet.tsx`
  - `apps/web/src/components/ui/message-scroller.tsx`
  - `apps/web/src/components/ui/trace.tsx`
- **要点**：建立 `--ease-continuity`、`--duration-reduced` 与 `useReducedMotion()` / `prefersReducedMotion()`；在 `@media (prefers-reduced-motion: reduce)` 下清零 `tw-animate-css` 的位移除缩变量并收敛至 `150ms` 淡入淡出；补齐 `BottomSheet`、`MessageScrollerButton`、`TraceCollapsibleContent` 的降级逻辑。

### Commit 2（#1）：左侧边栏展开与收起（桌面推拉 + 移动侧滑抽屉）
- **Commit**：`e466026` — `feat(web): animate left sidebar push-pull and mobile swipe drawer`
- **改动文件**：
  - `apps/web/src/index.css`
  - `apps/web/src/components/layout/AppShell.tsx`
  - `apps/web/src/components/sidebar/Sidebar.tsx`
  - `apps/web/src/components/sidebar/SidebarHeader.tsx`
  - `apps/web/src/components/chat/ChatHeader.tsx`
- **要点**：
  - 桌面端：`Sidebar` 保持定宽 `272px`（内部零折行），通过 `margin-left: -272px ↔ 0` 推拉，并同步过渡对话容器 `md:ml-2 ↔ md:ml-0` 与顶栏左侧展开/新对话按钮组；鼠标 `260ms`、键盘 `⌘B`/`⌘K` `200ms`，支持中途反向打断、关闭态 `inert`/`visibility` 延迟隐藏与焦点往返。
  - 移动端：接入 `@base-ui/react/drawer`（`swipeDirection="left"`，`380ms`），支持 1:1 侧滑关闭、左侧 `3rem` 防漏边 bleed 与安全区域边距。
  - 断点切换重置时长为 `0ms`（静态豁免）；减弱动态效果下关闭位移，保留 `150ms` 淡入淡出。

### Commit 3（#2）：右侧工具面板展开、收起与最大化切换
- **Commit**：`281f686` — `feat(web): animate right side panel push-pull, maximize, and mobile swipe drawer`
- **改动文件**：
  - `apps/web/src/index.css`
  - `apps/web/src/components/layout/AppShell.tsx`
  - `apps/web/src/components/side-panel/SidePanel.tsx`
  - `apps/web/src/components/side-panel/PanelTabs.tsx`
  - `apps/web/src/components/chat/ChatHeader.tsx`
- **要点**：
  - 桌面端：将 `ResizablePanel id="side"` 设为 `collapsible collapsedSize={0}`，仅在程序化开/关/最大化/双击复原期间通过 `[data-panel-animating='true'] > [data-panel]` 对外层 `[data-panel]` 轨道过渡 `flex-grow`（鼠标 `260ms`、键盘 `⌘⌥B` `220ms`），并同步过渡 `ResizableHandle`（`w-0 ↔ w-2`）、对话容器 `md:mr-2 ↔ md:mr-0` 与顶栏右侧展开按钮；手动拖拽分隔线时立即关闭 transition 保持 1:1 跟手。
  - 开/关期间锁定 `SidePanel` 内部容器为目标像素宽度，避免动画逐帧触发 `xterm.js`、`@pierre/diffs`、`FilesTab` 重排；收起落位后再卸载；支持中途反向打断与焦点往返。
  - 移动端：接入 `@base-ui/react/drawer`（`swipeDirection="right"`，`380ms`），含右侧 `3rem` bleed 与安全区域边距。
  - 减弱动态效果下关闭轨道推拉，使用 `150ms` 淡入淡出。

### Commit 4（#4）：空对话 Composer 居中与沉底的 FLIP
- **Commit**：`583d822` — `feat(web): animate composer docking between center and bottom`
- **改动文件**：
  - `apps/web/src/components/chat/ChatView.tsx`
  - `apps/web/src/components/chat/ChatColumn.tsx`
  - `apps/web/src/components/composer/Composer.tsx`
- **要点**：
  - 仅在 `isEmpty` 翻转时对承载 Composer 的 `ChatColumn` 做 FLIP：`translateY(deltaY) → translateY(0)`，桌面 `260ms` / 移动 `380ms`，`--ease-continuity`。测量的是 `data-slot="composer-frame"` 的顶边，避免项目行与底栏在卡片两侧挂载时把卡片顶偏。
  - 动画进行中再次翻转时，先读当前帧的 `getBoundingClientRect().top` 再 `cancel()`，从该位置接管。历史会话互切（`isEmpty` 一直为 `false`）不播。窗口 resize 与 `768px` 断点取消进行中的位移并记下新的静止顶边（静态豁免）；输入框长高只更新静止顶边，不打断别的动画。
  - 从空态进入有消息时，`MessageList` 在位移约 `45%` 后以 `160ms` 淡入（减弱动态效果下立刻 `150ms` 淡入、无纵向位移）。未给 `index.css` 加 keyframe，淡入同样走 WAAPI。

### Commit 5（#5）：标签栏与分段控件的共享选中胶囊
- **Commit**：`16c3794` — `feat(web): slide a shared selected pill across tab bars`
- **改动文件**：
  - `apps/web/src/hooks/use-sliding-indicator.ts`（新增）
  - `apps/web/src/components/side-panel/PanelTabs.tsx`
  - `apps/web/src/components/plugins/PluginsPage.tsx`
  - `apps/web/src/components/plugins/McpForm.tsx`
  - `apps/web/src/components/settings/SettingsPage.tsx`
- **要点**：
  - `useSlidingIndicator` 用 `offsetLeft` / `offsetTop` / `offsetWidth` / `offsetHeight` 把一枚 `aria-hidden` 胶囊放到当前项上（横向滚动不看 `scrollLeft`）。选中变化时用 WAAPI 的 `translate3d` + `scale` 滑过去：沿行进方向中段伸展，交叉轴压到约 `85%`，落位后复原。桌面 `270ms` / 移动 `400ms`，`--ease-continuity`。连点从当前渲染框接管。
  - `ResizeObserver`、`layoutKey`（标签增删、设置搜索过滤）以及设置页 `768px` 横/纵轴切换都静默对齐，不滑。`prefersReducedMotion()` 时不位移、不缩放，只做 `150ms` 淡入淡出。
  - `PluginsPage` 与 `McpForm` 的面板内容从新标签同侧 `±12px → 0` 并淡入（桌面 `240ms` / 移动 `320ms`；减弱动态效果下只淡入）。设置页只移动胶囊，内容不滑。

---

### Commit 6（#6）：侧边栏搜索展开与筛选重排
- **Commit**：`e5e4b67` — `feat(web): slide the session list when search opens and filters`
- **改动文件**：
  - `apps/web/src/components/sidebar/Sidebar.tsx`
  - `apps/web/src/components/sidebar/SidebarHeader.tsx`
  - `apps/web/src/components/sidebar/SessionSearch.tsx`
  - `apps/web/src/components/sidebar/SessionList.tsx`
- **要点**：
  - 搜索图标或 `⌘K` 打开搜索时，搜索框淡入，其下方整块列表用 FLIP `translateY` 下移让位（桌面 `220ms` / 移动 `320ms`，`--ease-continuity`）。关闭时原路收回。窗口 resize 取消进行中的位移。
  - 筛选时，视口内仍保留的会话行按上次布局纵坐标 FLIP（`180ms ease-in-out`）。不再匹配的行在前 `30%`（约 `54ms`）淡出。新出现在视口里的行在位移过半后淡入。超过 `100` 行时只测量视口内的行，并在滚出视口后停止继续测量。

### Commit 7（#7）：菜单、选择器与命令面板
- **Commit**：`c221004` — `feat(web): open menus from their anchor and follow the highlight`
- **改动文件**：
  - `apps/web/src/index.css`
  - `apps/web/src/components/ui/dropdown-menu.tsx`
  - `apps/web/src/components/ui/highlight-follower.tsx`（新增）
  - `apps/web/src/components/composer/SlashMenu.tsx`
  - `apps/web/src/components/composer/Composer.tsx`
  - `apps/web/src/components/composer/ModelPicker.tsx`
  - `apps/web/src/components/composer/ProjectPicker.tsx`
- **要点**：
  - 下拉菜单、ModelPicker 与 ProjectPicker 从 `origin-(--transform-origin)` 以 `240ms`、`--ease-continuity` 缩放展开（不再叠一层滑入）。前 8 项间隔 `25ms` 淡入。
  - `HighlightFollower` 只用 `translateY` 跟着高亮行走，`pointer-events: none`，点击热区留在原行。`/` 打开的 SlashMenu 为 `180ms`，并补了退场；关掉后再卸载。
  - ModelPicker 的 Effort / Model 侧栏进场 `220ms`、退场 `180ms`。减弱动态效果下这些位移与缩放关掉，只留淡入淡出。

### Commit 8（#8）：折叠卡片不再逐帧改 height
- **Commit**：`415ce43` — `feat(web): expand traces and cards without animating height`
- **改动文件**：
  - `apps/web/src/hooks/use-expand-flip.ts`（新增）
  - `apps/web/src/components/ui/trace.tsx`
  - `apps/web/src/components/chat/AssistantMessage.tsx`
  - `apps/web/src/components/chat/FilesChangedCard.tsx`
  - `apps/web/src/components/sidebar/SessionList.tsx`
- **要点**：
  - 去掉 `TraceCollapsibleContent` 的 `transition-[height]`。高度只在一帧里落到新值，随后用 `clip-path` 露出内容，后面最多 12 个兄弟节点用 `translateY` 补上这段位移（`220ms`，`--ease-continuity`）。
  - 同一套 `useExpandFlip` 用在 `ErrorCallout`、`FilesChangedCard` 的 Show more，以及侧栏 `ProjectSection`。从 0 高度展开时，子项在过半后按 `25ms` 交错淡入。减弱动态效果下只淡入。未改 `MessageScroller` 的 `content-visibility` 或吸底逻辑。

### Commit 9（#9）：路由级视图切换
- **Commit**：`d1fb6b0` — `feat(web): transition the vessel between chat, review, plugins, and settings`
- **改动文件**：
  - `apps/web/src/hooks/use-hash-route.ts`
  - `apps/web/src/components/layout/AppShell.tsx`
  - `apps/web/src/components/settings/SettingsPage.tsx`
  - `apps/web/src/components/sidebar/Sidebar.tsx`
  - `apps/web/src/components/sidebar/UserMenu.tsx`
  - `apps/web/src/index.css`
- **要点**：
  - 仍是 hash 路由。`navigate` 在 `document.startViewTransition` 里用 `flushSync` 提交；没有该 API 时直接更新。浏览器后退自己再开一次过渡。同一页面里的插件分段或设置分节不播（胶囊已经在滑）。
  - 左侧栏、`UserMenu`、主白色 vessel 共用 `view-transition-name`。栏和账户卡保持不动，只有 vessel 轻位移并淡入（桌面 `240ms` / 移动 `360ms`，`--ease-continuity`）。回到聊天时方向反过来。减弱动态效果下去掉位移，时长收到 `150ms`。

### Commit 10（#10）：右侧面板标签腾位与内部子栏
- **Commit**：`e2b69e0` — `feat(web): slide side-panel tabs and ease the inner trees`
- **改动文件**：
  - `apps/web/src/components/side-panel/PanelTabs.tsx`
  - `apps/web/src/components/side-panel/FilesTab.tsx`
  - `apps/web/src/components/side-panel/changes/ChangesTab.tsx`
  - `apps/web/src/index.css`
- **要点**：
  - 标签增删时，还在的标签按 `offsetLeft` FLIP 沿 X 轴腾位（`200ms ease-in-out`）。新标签淡入。拖宽面板只更新坐标，不滑。
  - 宽屏文件树沿用「轨道 `flex-grow` 过渡 + 内部定宽」：显示/隐藏 `220ms`，拖拽分隔线时关掉过渡。Changes 的文件树同样只在开关时过渡宽度，窗口变窄把它收起时不播。
  - 窄屏点开文件，内容从右侧 `translateX(28px)` 推入；Back 从左侧退回。减弱动态效果下只淡入。

---

## 2. 本批之后

#4–#10 都已落在上面的 commit 里。计划里列出的连续性条目到此做完。
