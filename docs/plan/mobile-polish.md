# 移动端打磨与深色模式计划

状态：进行中（2026-12-10）。分支 `design/mobile-polish`，基于 `origin/main`（`ca1365f`）。依据：`apple-design` skill（`.agents/skills/apple-design`，HIG 引用写作 `文件.md › 小节`），以及在 390×664（iPhone 14 视口，demo 模式）下走过的完整流程：登录、会话列表、新对话、审批、回复、侧面板、设置、三个底部面板（模型、权限、`+`）和三个菜单（行操作、视图选项、账户）。

**主分支的移动端已经换了一套页面。** `ca1365f` 之后手机是一条页面栈：Remote Control（主机列表）→ Workspaces（工作区列表）→ 某个工作区的会话列表 → 聊天，配套 `MobileWorkspaces`、`RemoteControlPage`、`PhoneSessionRow`、`PhoneComposer`、`PhoneSheet`、`PhoneToolbar`、`PhoneSessionSearch`、`PhoneSessionCustomize`。计划 §2、§3 里针对旧页面的条目（会话列表被挤到下半屏、设置页的胶囊导航、侧面板工具页居中、底部面板标题）要按新页面重新走查后再定方案；已经做掉的条目和仍然有效的新问题在下面各自标注。

已经做完、不在本计划里：

| 提交 | 内容 |
|---|---|
| `433947e` | 侧面板的系统返回与 Back、审批卡片的 44px 按钮、项目名截断、三个小点击区 |
| `119bd71` | 手机端字重 400 阶梯与满字宽；修掉启动页样式覆盖全局 body 字体（桌面回到 450 / 94%） |
| `1f1569f` | 统一按压态、去掉 iOS 灰色点按闪块、长按不选中文字 |
| `e642fa7` | 浏览器自己播过返回动画时，不再播第二遍 |

---

## 0. 原则与顺序

1. **先修"手感"，再修"颜色"。** 用户现在最明显的感受是动效、交互和视觉不平衡，所以 P0 是字重、动效交互、视觉平衡；深色模式是 P1；安全区和字号缩放排在后面。
2. **一切走 token。** 字重、按压态、深色色值都改 token，不在组件里写数值（与 `DESIGN.md` 的 One Ink Rule 一致）。
3. **桌面不动。** 除深色模式外，本计划的改动都限定在 `< 768px` 或 `touch:`；桌面截图前后应一致。
4. **每条一个提交。** 每条：`bun run check` 全绿、用例数不减；390px 与 1280px 各截一次图；开 `prefers-reduced-motion` 再走一遍。

| 优先级 | 条目 | 规模 |
|---|---|---|
| P0 | §1 移动端字重 400 | 小，1 个提交 |
| P0 | §2 动效与交互（M1–M8） | 中，4–6 个提交 |
| P0 | §3 视觉平衡（V1–V6） | 中，4–6 个提交 |
| P1 | §4 深色模式 | 中，3–4 个提交 |
| P2 | §5 安全区与"添加到主屏幕" | 小，1–2 个提交 |
| P3 | §6 字号随系统缩放（只做规划） | 大，后续单独排期 |

---

## 1. P0：移动端基础字重改为 400

**现状。** 全站正文 `450`，强调 `550`，标题 `650`（`index.css` 的 `@theme inline`）。手机上字号本身已经放大（侧栏 15px、输入框 16px），再叠加 450 和 94% 的窄字宽，整体显得偏黑、偏挤。HIG 只要求小字不用细体（`typography.md`），没有要求加重；iOS 系统正文就是 Regular。

**目标字重阶梯（`< 768px`）：**

| Token | 桌面（不变） | 手机 | PingFang SC 落点（手机） |
|---|---|---|---|
| `--font-weight-light` | 350 | 300 | Light |
| `--font-weight-normal` | 450 | **400** | Regular |
| `--font-weight-medium` | 550 | **500** | Medium |
| `--font-weight-semibold` | 650 | **600** | Semibold |
| `--font-weight-bold` | 750 | 700 | Semibold |

整个阶梯一起下移 50，所以层级差保持不变（400 → 500 → 600），只是整体变轻。中文在手机上从 Medium 降到 Regular，这一点和 iOS 原生一致。

**实现要点（已核实）。** `@theme inline` 会把字面量直接写进工具类：构建产物里是 `.font-normal{font-weight:450}`，所以光在媒体查询里覆盖 `--font-weight-normal` 不起作用。做法：

```css
@theme inline {
  --font-weight-normal: var(--weight-normal);   /* 其余四档同理 */
}
:root { --weight-normal: 450; … }
@media (max-width: 767px) { :root { --weight-normal: 400; … } }
```

`body`、表单控件、`.markdown` 已经引用 `var(--font-weight-normal)`，会自动跟着变。

**同时评估：手机上的字宽。** `font-stretch: 94%` 原本是为桌面密度加的。手机上建议试 `100%`，截图对比后再决定，作为同一提交里的可选项。

**要跟着改的文档：** `DESIGN.md` → Typography → Weight & CJK，以及 Sidebar 里"Phones keep `550`"这句（改成手机 `500`）。

**验收：** 会话列表、聊天、设置三页在 390px 下截图前后对比；桌面截图不变。

---

## 2. P0：动效与交互

| 编号 | 问题 | 依据 | 方案 |
|---|---|---|---|
| **M1** | **（已完成）** **iOS 左滑返回会播两次动画。** Safari 自己先播一次滑动返回动画，`popstate` 之后 `runViewTransition` 又播一遍淡入加 12px 位移，看起来像"闪一下" | `gestures.md › Best practices`："Handle gestures as responsively as possible" | 在 `use-hash-route.ts` 的 `popstate` 里读 `event.hasUAVisualTransition`，为 `true` 时直接更新页面、不播视图过渡。需要真机验证（iOS 18 Safari、Android Chrome） |
| **M2** | **侧面板没有转场。** 列表 ↔ 聊天是推入动画，侧面板却是瞬间出现、瞬间消失，同一个栈里有两种行为 | `motion.md`：动效要一致、有目的 | 侧面板和页面共用推入/返回的转场（view transition 或 `translateX` 加 `--ease-continuity`，360ms）；开启减弱动态效果时改为 150ms 淡入淡出 |
| **M3** | **（已完成）** **iOS 点按时会出现灰色闪块。** 全站没有设置 `-webkit-tap-highlight-color`，系统的点按高亮和我们自己的 `active:` 按压态叠在一起 | `feedback.md`：反馈只给一种 | `index.css` 的 `@layer base` 里加 `-webkit-tap-highlight-color: transparent`，统一交给 `active:` 按压态 |
| **M4** | **（已完成）** **按压态有四种写法**：`active:bg-foreground/12`、`/16`、`bg-surface-active`、`bg-surface-hover` 混用 | `DESIGN.md` One Ink Rule | 行和文字按钮统一用 `DESIGN.md` 已有的 `foreground / 0.12`（深色模式下 `foreground` 会自动翻转，不必另加 token）；图标按钮保持 `--surface-active`。按下立即生效（`active:duration-0`），松开后 150ms 淡出。 |
| **M5** | **（已完成）** **长按会触发 iOS 的文字选择和系统菜单。** 会话行长按本该打开操作菜单，但 iOS 会先选中标题文字，或弹出链接预览 | `gestures.md › Best practices` | 会话行、主机行和所有 `[data-touch-icon]` 加 `-webkit-touch-callout: none; user-select: none`；消息正文保持可选 |
| **M6** | **页面转场太"虚"。** 列表 ↔ 聊天是 360ms 的交叉淡化加 12px 位移，返回按钮和标题一起淡出淡入，顶栏看起来在闪 | `motion.md`；`toolbars.md › Navigation` | 给 app bar 单独设一个 `view-transition-name`，让它保持不动，只淡化标题文字；内容层位移加大到约 24px，旧页面反向移动 8px 做视差。时长不变 |
| **M7** | **iOS 软键盘弹出时，整页被推上去，顶栏移出屏幕。** 代码里没有处理键盘（没有 `visualViewport`、`interactive-widget`） | `layout.md › Adaptability`；`virtual-keyboards.md` | viewport 加 `interactive-widget=resizes-content`（Android Chrome）；iOS 上用 `visualViewport` 监听，把外壳高度设为可视高度（`--app-height`），composer 贴在键盘上方，顶栏保持可见。**必须真机验证** |
| **M8** | **从聊天返回列表后，那一行一直是高亮状态**，看起来像被选中了 | `lists-and-tables.md › Best practices`：导航用的行在返回后不应保留选中态 | 手机列表只在返回动画期间短暂高亮（约 300ms 后淡出），之后和其他行一样 |

建议的提交拆分：M3 加 M4 加 M5（触摸基础层，一个提交）→ M1 → M2 加 M6（转场）→ M8 → M7（单独做，需要真机）。

---

## 3. P0：视觉平衡

以下都来自 390px 截图，只改手机端。

| 编号 | 问题 | 依据 | 方案 |
|---|---|---|---|
| **V1** | **聊天页顶部有一条灰带。** app bar 用的是托盘色 `#fafafa`，下面的内容是白色，手机上两层容器都铺满全屏后，这 48px 就成了一条和内容无关的色带；标题又是 650 字重，顶部显得很重 | `toolbars.md › Best practices`："Reduce the use of toolbar backgrounds"，用滚动边缘效果区分 | 手机 app bar 改成和内容同色（`bg-background`），只在内容滚到它下面时出现 1px 分隔线；标题 15px，用 `font-medium`（改完后是 500） |
| **V2** | **会话列表的主要内容被挤到屏幕下半部分。** 顶部依次是 Logo、搜索、头像，然后是 Code review、Plugins 两行导航、"Chats" 标题、"Today" 分组，第一条会话从 y≈245 开始 | `toolbars.md › Phone (iOS)`：用大标题帮助定位；`designing-for-ios.md`：减少屏幕上的控件 | 顶部改成大标题 "Chats"（28px，滚动时缩成 app bar 里的标题），搜索和头像留在右上角；Code review 和 Plugins 移到头像菜单里，或者放到列表底部做次级入口；去掉单独的 "Chats" 小标题，只保留日期分组 |
| **V3** | **页面头部写法不统一。** 聊天页和代码审查页是"图标 Back"，设置页是"← Back"文字按钮，侧面板（已修）是图标 Back 加标题，主机页是 Logo 加 28px 标题 | `toolbars.md › Navigation`："don't use a text label that says Back" | 抽一个 `MobileAppBar`（Back 图标、标题、右侧操作），四类页面共用；设置页改成标准 Back 图标 |
| **V4** | **（已完成，分支 `feat/phone-settings`）** **设置页的分区导航是横向滚动的胶囊**，一屏只能看到两个半 | `settings.md`；`lists-and-tables.md` | 手机改成两级页面：第一级是分组列表（General / Models / Background updates / Activity / Account），点击后推入详情页，复用 V3 的 app bar 和 M2 的转场 |
| **V5** | **侧面板的工具页**是 4 个大卡片在屏幕中间垂直居中，上下大面积留白 | `lists-and-tables.md › Best practices` | 手机改成靠顶部的分组列表行（图标、名称、一行说明），和主机列表同一种样式 |
| **V6** | **（已完成）** **底部面板的标题和强调不统一。** 标题有 "Model"（名词）、"How should actions be approved?"（问句）、"Add to message"、"Start in"；Full access 选项连说明文字整段都是红色 | `writing.md`；`color.md`：一种颜色只表达一种含义 | 标题统一用简短名词（Model / Permissions / Add / Project）；Full access 只把标题和图标标红，说明文字用 muted；当前选中项统一用右侧对勾 |

可选（先截图评估再决定是否做）：composer 在手机上同时有托盘、白卡片和 `--shadow-composer` 三层，底部偏重，可以考虑把阴影降到 Card Lift。

---

## 4. P1：深色模式

### 4.1 规则

- **跟随系统，不加应用内开关**（`dark-mode.md › Best practices`："Avoid offering an app-specific appearance setting"）。用 `prefers-color-scheme: dark` 切换；`index.css` 里现在的 `@custom-variant dark (&:is(.dark *))` 改成同时匹配媒体查询，shadcn 自带的 `dark:` 样式随之生效。
- **托盘和容器的关系保持不变，但用"亮度"表达层级。** iOS 深色模式下，越靠前的层越亮（base → elevated，见 `dark-mode.md › Mobile`）。所以深色下：托盘最暗 → 容器 → 容器里的填充（代码块、气泡）→ 浮层（菜单、面板）最亮。浅色下代码块比容器"更暗"，深色下改成"更亮"，这与 iOS 的 `secondarySystemBackground` 做法一致。
- **墨色阶梯整体翻转。** 浅色是 `rgb(10 10 12 / α)`，深色换成 `rgb(237 237 239 / α)`，α 适当调高（深色背景上同样的 α 更不明显）。
- **主按钮反色**：浅色是墨色底白字，深色是 `#ededef` 底、`#0c0c0e` 字（Send、Approve、Save）。
- **正文不用纯白**：`#ededef`（`dark-mode.md`：深色下柔化白色）。

### 4.2 色值（已算对比度，WCAG 2.x）

| Token | 浅色（现有） | **深色** | 说明 / 对比度 |
|---|---|---|---|
| `--shell`（托盘）/ `--sidebar` | `#fafafa` | `#0c0c0e` | 最底层 |
| `--background` / `--card`（容器） | `#ffffff` | `#161618` | |
| `--popover` | `#ffffff` | `#1e1e21` | 浮层更亮（elevated） |
| `--foreground` / `--card-foreground` / `--sidebar-foreground` | `#0a0a0c` | `#ededef` | 容器上 15.5:1，托盘上 16.7:1 |
| `--primary` / `--primary-foreground` | `#0a0a0c` / `#fff` | `#ededef` / `#0c0c0e` | 16.7:1 |
| `--secondary` / `--secondary-foreground` | `#f0f0f1` / `#27272a` | `#27272a` / `#d4d4d8` | |
| `--muted` | `#f2f2f3` | `#222225` | |
| `--muted-foreground` | `#66666d` | `#9d9da6` | 容器 6.7、托盘 7.3、气泡 5.7、选中行 5.4（全部 ≥ 4.5） |
| Slate Secondary | `#3f3f46` | `#c4c4cc` | 容器 10.4 |
| `--accent` | `#f4f4f5` | `#232326` | |
| `--surface-subtle`（代码块） | `#f5f5f6` | `#1c1c1f` | |
| `--bubble` | `#f1f1f2` | `#252528` | 正文 13.1 |
| `--surface-hover` | `ink / 0.045` | `rgb(237 237 239 / 0.06)` | 容器上约 `#232325` |
| `--surface-active` / `--sidebar-accent` | `ink / 0.07` | `rgb(237 237 239 / 0.09)` | 容器上约 `#29292b` |
| `--border-subtle` / `--sidebar-border` | `ink / 0.06` | `rgb(237 237 239 / 0.07)` | |
| `--border` | `ink / 0.085` | `rgb(237 237 239 / 0.10)` | |
| `--border-strong` | `ink / 0.14` | `rgb(237 237 239 / 0.16)` | |
| `--input` | `ink / 0.12` | `rgb(237 237 239 / 0.14)` | |
| `--accent-blue` / `--ring` | `#2563eb` | `#5b93f7` | 容器 6.0、选中行 4.8 |
| `--accent-blue-subtle` | `#eff6ff` | `#202837` | 蓝字在上面 4.9 |
| `--selection` | `#dbeafe` | `#2b3c5b` | 正文 9.5 |
| `--destructive` | `#d4402b` | `#f26b55` | 容器 6.0 |
| `--destructive-subtle` | `#fef2f2` | `#30201f` | 红字在上面 5.2 |
| `--success` | `#16a34a` | `#4cc477` | 容器 8.2 |
| `--success-subtle` | `#f0fdf4` | `#1c2b23` | 绿字在上面 6.7 |
| `--warning` | `#d97706` | `#f2a33a` | 容器 8.7 |
| `--warning-subtle` | `#fffbeb` | `#30271c` | |
| `--warning-strong` | `#b45309` | `#f5b453` | 琥珀底上 8.1 |

阴影：深色背景上阴影几乎看不见，层级改由"更亮的表面加 1px 描边"表达。阴影 token 保留结构，只调高 alpha：

```css
--shadow-card: 0 1px 2px rgb(0 0 0 / 0.4), 0 4px 12px -6px rgb(0 0 0 / 0.5);
--shadow-composer: 0 2px 6px -1px rgb(0 0 0 / 0.4), 0 12px 28px -10px rgb(0 0 0 / 0.6);
--shadow-float: 0 1px 2px rgb(0 0 0 / 0.5);
--shadow-popover: 0 8px 24px -4px rgb(0 0 0 / 0.5), 0 2px 6px -1px rgb(0 0 0 / 0.3);
```

**需要决定的一点：composer 托盘。** 它现在用的是 `bg-shell`，放在白色容器里。直接套用上表的话，深色下它会比容器更暗，看起来像凹进去的槽，和"托着卡片"的本意相反。建议新增 `--tray-inset`：浅色 `= --shell`，深色 `#1c1c1f`，里面的白卡片在深色下用 `#222225`。其他把 `bg-shell` 放在容器里面用的地方同样处理（实施时用 grep 逐个确认）。

### 4.3 没走 token 的地方（已盘点）

| 位置 | 内容 | 处理 |
|---|---|---|
| **（已完成）** 主分支的手机页面（`components/mobile/*`） | 二十多种写死的 Figma 灰（约 100 处），其中 `#8a8a8e` 文字 3.2:1、`#b0b0b0` 占位 2.0:1、`#c5c5c8` 刷新按钮 1.6:1 | 新增 4 个 token（`--grouped`、`--control-fill`、`--faint`、`--status-offline`），其余映射到现有 token；对比度修到 ≥5.1:1；按压统一为 `foreground / 0.12` |
| `index.html` | 启动画面写死 `#fafafa`；没有 `theme-color` | 启动画面加 `@media (prefers-color-scheme: dark)`；加两个 `<meta name="theme-color" media=…>` |
| `index.css` | 滚动条 `rgb(10 10 12 / 0.16 / 0.28)`；`color-scheme: light` | 改成 token；`color-scheme: light dark` |
| `TerminalView.tsx` | xterm 主题 22 个硬编码色 | 补一套深色 ANSI 主题，跟随系统切换 |
| `lib/file-icons.tsx` | 19 个文件类型颜色 | 逐个检查在 `#161618` 上的可见度，太暗的提亮 |
| `CodeReviewView.tsx`、`ProjectPicker.tsx`、`ModelPicker.tsx`、`MessageList.tsx`、`HostsPage.tsx`、`HostOfflineNotice.tsx`、`GateLayout.tsx`、`ui/switch.tsx`、`ui/dialog.tsx` | 写死的 `shadow-[…rgb(0 0 0/…)]` 和 `bg-black/10` | 换成 `--shadow-*` token |
| `ImageLightbox.tsx`、`session-actions.tsx` | `text-white`、`bg-white/xx`、`bg-black/80` | 灯箱本来就是黑底，保留；`session-actions` 的删除按钮是白字配 `--destructive`，深色 `#f26b55` 上白字只有 3.0:1，需要新增 `--destructive-foreground`（深色用 `#0c0c0e`） |
| `Logo.tsx` | 2 处写死颜色 | 深色下反色 |
| 代码高亮（shiki）/ diff（pierre） | 已经有 `github-dark`、`pierre-dark` | 只需要确认切换条件改成跟随系统 |

### 4.4 提交拆分

1. **（已完成）** token 与 `.dark` 色值块（`index.css`），手机页面全部走 token，`DESIGN.md` 增加 Dark 小节。给 `<html>` 加 `class="dark"` 即可预览；还没有跟随系统
2. **（已完成）** 硬编码阴影和颜色换成 token（上表），新增 `--destructive-foreground`
3. **（已完成）** 终端（深色配色，随系统即时切换）、diff 视图、Logo；文件图标在深色底上都 ≥3.2:1，不用改
4. **（已完成）** 跟随系统：`prefers-color-scheme` 切换 `.dark`，`index.html` 的启动画面与 `theme-color`（分支 `design/dark-mode`）。`apps/web/.impeccable/design.json` 还没同步

验收：浅色、深色各截一遍全部页面；macOS 开启"增强对比度"时再看一次（`dark-mode.md`：同时测试 Increase Contrast）。

---

## 5. P2：安全区（刘海、底部横条）要不要做？

**结论：要做，而且成本很低，但它的价值主要在"添加到主屏幕"之后。**

- **在 Safari 标签页里使用时：** viewport 没有 `viewport-fit=cover`，Safari 会自动把页面放在刘海和底部横条之外（横屏时两侧会留白边）。这时代码里所有 `env(safe-area-inset-*)` 都等于 0，不会出问题，只是没有利用到那块空间。
- **添加到主屏幕（独立窗口）时：** 没有 Safari 的工具栏，状态栏和底部横条直接盖在页面上，这时安全区就必须处理。
- **关键关联：iPhone 上的推送通知必须先添加到主屏幕**（iOS 16.4 起，网页推送只对加到主屏幕的 Web App 开放）。我们已经有 `sw.js` 和推送设置，但**没有 manifest**，iPhone 用户目前很可能根本开不了推送（需要真机确认）。

方案（一个提交）：

1. 新增 `manifest.webmanifest`：`display: standalone`、名称、图标（含 maskable）、`theme_color`、`background_color`。
2. `index.html`：加 `viewport-fit=cover`、`apple-touch-icon`、`apple-mobile-web-app-status-bar-style`。
3. 检查现有 14 行 `env(safe-area-inset-*)`（顶栏、列表、侧面板、底部面板、灯箱、主机页），补上横屏时的左右 inset（`px-[max(…,env(safe-area-inset-left))]`）。
4. 推送设置里加一句提示：iPhone 上需要先"添加到主屏幕"。

验收：iOS 真机 Safari 标签页和主屏幕独立窗口，竖屏、横屏各检查一次。

---

## 5.5 （已完成）手机字号统一为 iOS 文本样式

手机上原来同时有两套字号：列表页按 iOS（17 / 15 / 13 / 36），聊天页和底部面板沿用桌面（14 / 15 / 13 / 11.5），同样是底部面板，选项一个 17、一个 15。现在新增 `--text-large-title` 到 `--text-caption-2` 共 11 个 token，数值取 HIG `typography.md › Specifications` 的 Large（默认）档；`cn` 注册了这些名字，`text-body text-muted-foreground` 不会再被合并掉一个。手机专用组件直接用，共享组件用 `max-md:text-*`。对话正文、轨迹行、代码不在此列，保持 15px / 13px。细节见 `DESIGN.md` → Typography → Phone text styles。

§6 的第 1 步（收敛零碎字号）在手机端已经完成；桌面端的 `11.5 / 12.5` 等零碎值还在。

## 6. P3：字号随系统缩放（只做规划）

**现状：** 字号混用 Tailwind 的 rem（`text-sm`、`text-xs`）和 px 任意值（`text-[13px]` ×117、`text-[12px]` ×80、`text-[15px]` ×33、`text-[12.5px]` ×30、`text-[11.5px]` ×22，以及少量其他值）。浏览器缩放能用，但 iOS 的"更大字体"（Dynamic Type）完全不起作用（`accessibility.md › Vision`：至少支持放大到 200%）。

**方向：**

1. **先收敛字号种类。** 把 `11.5 / 12.5 / 13.5 / 14.5 / 10.5` 这类零碎值并入 `DESIGN.md` 已有的角色（Meta 12、Compact 13、UI 14、Prose 15），做成 `--text-meta`、`--text-compact` 等 token。这一步本身就能减少视觉上的不平衡，可以提前到 P1 做。
2. **再统一乘一个缩放系数。** 所有字号 token 写成 `calc(13px * var(--type-scale))`。iOS 上用一个隐藏元素设 `font: -apple-system-body`，读出它的实际字号，除以 17 得到 `--type-scale`；其他平台固定为 1。
3. **设上限。** 界面控件的缩放上限约 1.35；对话正文（Prose）可以放大到 2。行高、44px 点击区、会话行高度改用 `em` 或 `min-h`，保证放大后不会互相挤压。

单独立文档，等 §1–§4 完成后再排期。
