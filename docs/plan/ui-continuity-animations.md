# UI 连续性动画改造计划与进度记录

状态：第一阶段（3 个基础与侧边栏核心条目）已在分支 `feat/ui-continuity-animations` 完成并提交；其余条目按优先级沉淀于本文档，后续按单条独立 commit 逐步推进。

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

## 1. 已完成条目（分支 `feat/ui-continuity-animations`）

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

---

## 2. 下一批待办（已核对方案，待逐条实现）

### #4 空对话发送首条消息时 Composer 居中沉底（Docking）过渡
- **所在位置与触发端**：`apps/web/src/components/chat/ChatView.tsx`、`apps/web/src/components/composer/Composer.tsx`；空对话发出首条消息，或从已有对话点 `New Chat` / `⌘⇧O` 回到空对话。
- **当前表现**：`ChatView` 切换 `isEmpty ? 'my-auto pb-[10vh]' : 'pt-1 pb-1.5'`，Composer 瞬间在屏幕中部与底部之间跳变。
- **对应模式与延续元素**：模式 h（布局重排）；延续元素为复用同一 React 节点的 `Composer` 外框容器。
- **实现方案**：
  1. 在 `ChatView.tsx` 给承载 `<Composer />` 的外层容器挂 ref，并记录上一次布局的 `top` 与 `isEmpty` 状态。
  2. 仅在 `isEmpty` 翻转（`true ↔ false`）时于 `useLayoutEffect` 执行 FLIP：测量 `prevTop`（若存在正在运行的 WAAPI 动画，读取其当前渲染中的实时 `getBoundingClientRect().top` 再 `cancel()`，保证中途切换无缝接管）与新落位 `nextTop`，计算 `deltaY = prevTop - nextTop`。
  3. 使用 Web Animations API 对容器播放 `transform: translateY(${deltaY}px) → translateY(0)`，桌面端 `260ms` / 移动端 `380ms`，`cubic-bezier(0.32, 0.72, 0, 1)`。
  4. 从空态切入非空态时，新挂载的 `<MessageList>` 在位移过半（约 45%，即延迟 `~110ms`）后淡入，避免首条消息在 Composer 尚未落位前硬闪出现。
  5. 过滤普通历史会话间切换（`isEmpty` 始终为 `false`）与窗口 resize（`isEmpty` 未变），避免误播动画；`prefersReducedMotion()` 为真时跳过 `translateY`，仅保留 `150ms` 淡入。
- **待修改文件**：
  - `apps/web/src/components/chat/ChatView.tsx`
  - `apps/web/src/index.css`（如需消息列表淡入 keyframe）
- **自检重点**：
  - 新对话发送首条消息沉底、发送后立即点 `New Chat` 中途折返回居中；
  - 切换两个已有历史会话时 Composer 静止不乱跳；
  - 减弱动态效果下无纵向位移。

### #5 标签栏与分段控件的共享选中胶囊滑动
- **所在位置与触发端**：
  - `apps/web/src/components/side-panel/PanelTabs.tsx`（右侧面板标签栏）
  - `apps/web/src/components/plugins/PluginsPage.tsx`（`MCPs` / `Skills` 分段控件）
  - `apps/web/src/components/plugins/McpForm.tsx`（`stdio` / `HTTP` / `JSON` 分段控件）
  - `apps/web/src/components/settings/SettingsPage.tsx`（移动端横向 / 桌面端纵向设置分节导航）
- **当前表现**：仅做 `transition-colors`，选中底块在旧项瞬间消失并在新项瞬间重现。
- **对应模式与延续元素**：模式 g（标签栏切换）；延续元素为单个共享的 `aria-hidden` 选中胶囊滑块。
- **实现方案**：
  1. 新增通用 hook `apps/web/src/hooks/use-sliding-indicator.ts`（零依赖）：
     - 接收 `containerRef`、`activeKey`、`selector`（默认匹配 `[data-active="true"], [aria-selected="true"], [aria-current="page"]`）与方向配置。
     - 基于 `offsetLeft` / `offsetTop` / `offsetWidth` / `offsetHeight` 定位单一绝对定位胶囊（天然兼容 `PanelTabs` 横向滚动容器，不受 `scrollLeft` 干扰）。
     - 切换时读取胶囊当前渲染位置，用 WAAPI 纯 `transform` 关键帧（`translate3d + scale`）从旧项滑向新项；水平切换时中段轻微伸展并将高度压缩约 `15%`（`scaleY(0.85)`），到达落位后复原。
     - 桌面端 `260–280ms` / 移动端 `400ms`，曲线 `cubic-bezier(0.32, 0.72, 0, 1)`；快速连点从实时渲染坐标中途接管。
     - 监听 `ResizeObserver`（及 `PanelTabs` 标签增删），容器尺寸变化时静默同步位置不播动画（静态豁免）。
     - `prefersReducedMotion()` 为真时关闭位移与压缩，仅做 `150ms` 淡入淡出。
  2. `PluginsPage` 与 `McpForm` 切换后的面板内容从新选中标签同侧轻位移（`±12px → 0`）并淡入（减弱动态效果下仅淡入）。
- **待修改/新增文件**：
  - `apps/web/src/hooks/use-sliding-indicator.ts`（新增）
  - `apps/web/src/components/side-panel/PanelTabs.tsx`
  - `apps/web/src/components/plugins/PluginsPage.tsx`
  - `apps/web/src/components/plugins/McpForm.tsx`
  - `apps/web/src/components/settings/SettingsPage.tsx`
- **自检重点**：
  - 快速连续点击多个标签验证中途接管无残影；
  - `PanelTabs` 打开 5+ 个标签产生横向滚动后点击首/尾标签验证坐标精准；
  - 拖拽改变右侧面板宽度或缩放窗口时不触发胶囊误滑；
  - 减弱动态效果下无缩放与位移。

---

## 3. 后续候选改造清单（#6–#10）

以下 5 项已在首轮诊断中完成排查，可在完成 #4、#5 后按需排期：

### #6 侧边栏会话搜索框展开与实时筛选重排
- **位置**：`apps/web/src/components/sidebar/Sidebar.tsx`、`SessionSearch.tsx`、`SessionList.tsx`。
- **模式**：模式 d（搜索与筛选）+ 模式 h（列表重排）。
- **方案要点**：
  - 点击搜索图标或 `⌘K` 时，搜索框展开且下方会话区用 `transform` 平滑下移让位（桌面 `220ms` / 移动 `320ms`，`--ease-continuity`），避免整栏瞬间下跳。
  - 输入关键词筛选时，对视口可见范围内的保留 `SessionItem` 做 FLIP 纵向滑入（`180ms ease-in-out`），未匹配项在前 `30%` 淡出；避免全量 >100 条目测量开销。

### #7 弹出菜单、选择器与命令面板的连续展开与高亮跟随
- **位置**：`apps/web/src/components/ui/dropdown-menu.tsx`、`composer/ModelPicker.tsx`、`composer/ProjectPicker.tsx`、`composer/SlashMenu.tsx`。
- **模式**：模式 f（控件打开面板）+ 模式 d（桌面命令面板）。
- **方案要点**：
  - 面板自 `origin-(--transform-origin)` 边角以 `--ease-continuity` 展开（桌面 `220–260ms`，键盘 `/` 触发 `180ms`），前 6–8 项间隔 `25ms` 依次淡入。
  - `ModelPicker` 二级子面板（Effort / Model）增加平滑进退场；`SlashMenu` 补齐退场过渡，并为其与菜单增加单元素 `translateY` 高亮跟随块，确保快速滑过或键盘连按即时跟随且点击热区留在原位。

### #8 对话内折叠卡片与列表展开（并移除 `height` 重排动画）
- **位置**：`apps/web/src/components/ui/trace.tsx`、`chat/AssistantMessage.tsx`（`ErrorCallout`）、`chat/FilesChangedCard.tsx`（Show N more）、`sidebar/SessionList.tsx`（`ProjectSection` 折叠/展开）。
- **模式**：模式 b（卡片展开）+ 模式 h（列表展开/插入）。
- **方案要点**：
  - 将 `TraceCollapsibleContent` 现有的 `transition-[height]` 改为基于 `transform` + 裁切/FLIP 的无重排方案，并统一覆盖 `ErrorCallout`、`FilesChangedCard` 与 `ProjectSection`。
  - 展开过半后新增条目以 `25ms` 交错淡入；收起时先淡出内部内容再闭合。需重点回归验证 `MessageScroller` 的 `content-visibility: auto` 与自动吸底滚动不受影响。

### #9 路由级视图切换与设置页进出（Chat ↔ Code Review / Plugins / Settings）
- **位置**：`apps/web/src/hooks/use-hash-route.ts`、`layout/AppShell.tsx`、`settings/SettingsPage.tsx`、`index.css`。
- **模式**：模式 a（页面导航）。
- **方案要点**：
  - 保留现有 hash 路由架构，优先接入原生 View Transitions API（`document.startViewTransition`，不支持的环境自动降级直接更新）。
  - 为共享的左侧栏区域、`UserMenu` 底部卡片与主白色 vessel 设置 `view-transition-name`，仅在变化分栏内部执行轻量位移与淡入（桌面 `240ms` / 移动 `360ms`，`--ease-continuity`），返回时原路退回；注意与 React 同步提交及滚动位置衔接。

### #10 右侧面板内部子栏与标签增删重排
- **位置**：`apps/web/src/components/side-panel/FilesTab.tsx`、`side-panel/changes/ChangesTab.tsx`、`side-panel/PanelTabs.tsx`。
- **模式**：模式 a（面板内层级推进与返回）+ 模式 h（分栏与标签行重排）。
- **方案要点**：
  - `PanelTabs` 新增/关闭标签时，其余标签以 FLIP 沿 X 轴平移腾位（`200ms ease-in-out`）。
  - `FilesTab` 宽屏文件树与 `ChangesTab` 右侧 `ChangesTree` 沿用 #2 的「轨道过渡 + 内部定宽防抖」策略同侧推拉（`220ms --ease-continuity`）；窄屏下点开文件向左推入、点 Back 向右退回。
