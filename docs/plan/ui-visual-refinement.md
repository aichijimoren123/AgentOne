# UI 视觉规范与交互分步优化记录

状态：全部 5 步已完成并通过实机终检（基准与核验于 `http://10.31.26.101:3000/`，对应前端目录 `apps/web/src`）。

---

## 0. 核心设计决策与工作纪律

基于首轮全页面实机浏览（空状态新对话、模型/项目切换、长对话阅读流、代码块与表格、Tool Trace 展开、API 报错现场、设置页三栏、390px 移动端视口）与源码审查，确立以下三条总原则：

1. **视觉方向：极度纯净、克制（Pure & Restrained）**
   - 延续并提纯精密工具软件（如 Cursor / Linear）的**无彩色石墨灰阶体系**：大面积干净画布、克制的表面明度差、精确的 `1px` 微描边。
   - **有节制的语义彩色原则（Earned Chroma）**：禁止在同级常规按钮或卡片中使用无语义杂色（如单独染绿的建议胶囊、突兀亮紫头像）；**保留并提纯清晰的功能彩色**——包括**亮蓝色（Signal Blue `#2563eb`）**用于超链接、运行状态脉冲、聚焦光环与设备徽章，**朱红色（Vermilion `#d4402b`）**用于删除/解绑/错误警示，以及就绪绿/审批琥珀色用于真实状态与 Diff。
2. **规范先行：沉淀正式的 `DESIGN.md`**
   - 将色彩、表面层级、描边阶梯、字号排版、圆角与核心组件规范固化到仓库根目录 `DESIGN.md`（及 `apps/web/.impeccable/design.json`），杜绝组件内继续散落硬编码的 `bg-black/[0.035]`、`border-black/[0.07]` 等随意数值。
3. **工程节奏：分步实施，步步留痕**
   - 按「Token 与规范 → 对话与输入核心区 → 模型选择器 → 侧边栏与快捷键 → 设置页与移动端终检」拆分为 5 个独立步骤推进。
   - **每一步完成后**：必须通过 `ego-browser` 实机验证视觉与交互效果，并在本文档 **§4 步骤执行记录** 中登记改动文件、实际效果与遗留决策，确认无误后再进入下一步。

---

## 1. 现状问题诊断清单

### 1.1 色彩系统与视觉 Token（Color & Tokens）

| 编号 | 问题摘要 | 现状表现与代码定位 | 优化方案 |
|---|---|---|---|
| **C1** | **偶发高饱和杂色破坏纯净感** | 1. 新对话首个建议胶囊被单独写成浅绿底 `bg-emerald-50 text-emerald-800`（`Composer.tsx:251`），与旁边的白底胶囊割裂，像误处于激活态。<br>2. 左下角设备头像固定亮紫 `bg-violet-100 text-violet-700`（`UserMenu.tsx:31`），与全站黑白灰脱节。<br>3. Markdown 链接使用刺眼纯蓝 `#2563eb`，划词选区 `#dbe6ff`（`index.css:101,180`），状态圆点混用 `sky-500` / `emerald-500` / `amber-500`。 | 1. 建议胶囊统一为纯净中性弱描边样式，悬停时轻微提亮表面。<br>2. 设备头像改为克制的石墨灰阶徽章（如深灰底白字或浅灰底深灰字 + 细内描边）。<br>3. 收敛链接样式（深色正文 + 精致下划线偏置，悬停加深）与柔和中性选区色；状态色统一走语义变量。 |
| **C2** | **透明黑阶硬编码散落，Token 未闭环** | `index.css` 虽定义了基础变量，但业务组件直接硬编码了十几种近似透明度：`bg-black/[0.035]`、`bg-black/[0.04]`、`bg-black/[0.045]`、`bg-black/5`、`border-black/[0.06]`、`border-black/[0.07]`、`border-black/[0.08]`、`border-black/[0.09]`、`border-black/10`。导致同类控件悬停态和描边深浅不一。 | 在 `index.css` 中建立统一的表面与描边语义阶梯（`--surface-subtle`、`--surface-muted`、`--surface-hover`、`--border-subtle`、`--border-default`、`--border-strong`），全量替换散落的硬编码透明度。 |
| **C3** | **代码块与画布黏连，Diff 缺少语义区分** | 1. `MarkdownCode.tsx:18` 使用 `bg-card`（`#ffffff`）配极浅描边放在 `#fdfdfd` 画布上，代码块几乎融进背景；无语言标识的代码块（如目录树、终端输出）无顶栏，视觉像普通输入框。<br>2. `code-block.tsx:167` 中 Diff `added` 行仅用中性灰 `bg-muted`，与高亮行完全无法区分增删。 | 1. 代码块统一采用微灰表面底色 + 清晰 `1px` 描边，优化顶栏与复制按钮悬浮质感。<br>2. Diff 补齐低饱和度、高可读性的语义着色（新增行极浅绿底 + 绿标 `+`，删除行极浅红底 + 红标 `−`）。 |

### 1.2 视觉层次与排版细节（Visual Hierarchy & Layout）

| 编号 | 问题摘要 | 现状表现与代码定位 | 优化方案 |
|---|---|---|---|
| **V1** | **API 报错消息裸吐原始 JSON** | 对话流中模型调用失败（如 429 限流）时，错误文本 `The model returned an error. magpie API error (429): {"code":null,...}` 被当作普通助手 Markdown 原样渲染（`AssistantMessage.tsx`），长串 JSON 撑满屏幕且内部邮箱被误渲染为蓝色 `mailto:` 链接。 | 识别错误回复结构（或错误状态），渲染为克制的 **Error Callout 卡片**：提炼清晰可读的错误主标题与摘要，原始 JSON/详情默认折叠可展开，屏蔽意外自动链接。 |
| **V2** | **对话顶栏与底部 Composer 边界感弱** | 1. `ChatHeader.tsx:26` 将会话标题包在 `bg-black/[0.045]` 小灰块里，既像按钮却不可交互，长对话滚动时顶栏与内容无过渡。<br>2. `Composer.tsx:177` 仅靠纯灰底 `bg-muted` 无描边、无聚焦反馈；回到底部按钮 `↓` 在滚动时紧贴输入框上沿压住正文。 | 1. 顶栏改为干净的纯文本标题层级（附带所属项目/分支弱上下文提示），滚动区顶部/底部保持干净留白与渐隐。<br>2. Composer 增加 `1px` 微描边与柔和 `focus-within` 描边加深效果，调整 `MessageScrollerButton` 悬浮间距与质感。 |
| **V3** | **新对话空状态构图偏散** | `ChatView.tsx:19` 空状态仅靠 `my-auto` 放置项目行、输入框与两个胶囊，上方留白空旷无视觉锚点，项目与分支切换条紧贴输入框左上方略显局促。 | 优化空状态垂直节奏与间距：保持极简前提下优化项目/分支上下文条与输入框的对齐关系和呼吸感，使首屏焦点沉稳集中。 |
| **V4** | **移动端溢出裁切与表格边框偏硬** | 1. 390px 视口下代码块与长命令右侧直接截断，缺少可滚动感知。<br>2. `.markdown table`（`index.css:199`）使用 `display: block` 配合直角单线边框，视觉生硬且与全站圆角体系不协调。 | 1. 优化代码块横向滚动容器与移动端内边距。<br>2. 升级 Markdown 表格样式：圆角外框包裹、柔和表头底色、精细行分割线，兼顾横向滚动与精致感。 |

### 1.3 交互体验与高频动作（Interaction & UX）

| 编号 | 问题摘要 | 现状表现与代码定位 | 优化方案 |
|---|---|---|---|
| **U1** | **桌面端模型选择器无搜索且严重截断** | 服务端 `magpie` 含 **156 个模型**，但 `ModelPicker.tsx:41` 仅在手机端做了带搜索的 `BottomSheet`，桌面端仍是无搜索的 `w-72 max-h-80` 普通下拉框；触发器限制 `max-w-48` 导致显示为 `Claude Sonnet 5.5 · rou...`，菜单内也大量截断且不展示 Thinking / Vision 能力。 | 桌面端升级为**带实时搜索框的命令面板式下拉层**（加宽至 `w-80`~`w-96`）：<br>1. 打开即聚焦搜索框，支持按名称/ID/Provider 过滤。<br>2. 结构化拆分主名称与次级后缀（如弱化 `· routing group`），右侧对齐展示能力微标与选中态。 |
| **U2** | **侧边栏字号平铺 & 历史会话无管理操作** | 1. `ProjectList.tsx:15` 与 `SessionList.tsx:31` 的分组标题（`Projects`、`Today`）使用 `13px`，与下方列表项完全同字号，层级粘连。<br>2. `SessionItem.tsx:22` 给每个已完成会话左侧都画了一个静态灰点 `bg-foreground/20`，极易被误认为“未读圆点”。<br>3. 会话列表无重命名、删除入口（前后端均未提供 `PATCH/DELETE /api/sessions/:id`）。 | 1. 分组标题收敛为 `11.5px` / `font-medium` / 柔和灰字，拉开导航层级。<br>2. 移除已完成会话的多余静态灰点，仅在 `working` 状态显示脉冲指示点。<br>3. 为会话补齐悬停 `···` 菜单（重命名 / 删除）及对应的轻量服务端接口。 |
| **U3** | **高频动作缺少快捷键与键位提示** | 作为开发者高频使用的工作台，`New Chat`、`Search chats`、`Close/Open sidebar` 均无全局键盘快捷键，Tooltip 也仅显示纯文字。 | 建立轻量全局快捷键监听并在 Tooltip 中展示精致按键提示（如切换侧边栏 `⌘B`、搜索会话 `⌘K`、新建对话 `⌘⇧O`），不干扰输入框原生编辑快捷键。 |

---

## 2. 目标视觉规范纲要（将沉淀至 `DESIGN.md`）

在 **Step 1** 中，我们将按以下基准建立 `DESIGN.md` 与 `index.css` 变量体系：

- **设计北极星（Creative North Star）**：**“The Quiet Workbench（静谧工作台）”**——界面退后，代码、思考过程与对话内容向前。不靠渐变、彩色徽章或厚重阴影刷存在感，而靠毫厘不差的灰阶对比、字重秩序和干脆的交互反馈建立专业感。
- **中性色阶（Monochrome Scale）**：
  - 画布底色 `background`：`#fdfdfd`（极净近白，避免 `#ffffff` 全屏眩光）
  - 一级浮层/卡片 `card` / `popover`：`#ffffff`
  - 侧栏底色 `sidebar`：`#f7f7f7`（较主画布退后半阶）
  - 弱容器表面 `surface-subtle`：`#f5f5f5`（代码块、设置分组卡片、次级底框）
  - 输入区/用户气泡 `muted` / `bubble`：`#f1f1f1`
  - 交互悬停态 `surface-hover`：`rgb(0 0 0 / 0.04)`；激活态 `sidebar-accent`：`#eaeaea`
  - 文本三阶：主文本 `#171717`（正文/标题） · 次级文本 `#525252`（辅助操作/路径） · 弱文本 `#737373`（时间戳/占位符/分组标签）
  - 描边三阶：弱分割 `--border-subtle` (`#efefef`) · 标准边框 `--border` (`#e6e6e6`) · 强调/聚焦边框 `--border-strong` (`#cfcfcf`)
- **语义状态色（Strictly Semantic Only）**：
  - 仅用于真实状态反馈：危险/删除 `--destructive` (`#c93b2b`)、新增/就绪 `--success` (`#1f7a4c`)、等待审批 `--warning` (`#b45309`)。常规 UI 控件一律保持无彩色。
- **排版阶梯（Typography）**：
  - 字体栈：UI `-apple-system, BlinkMacSystemFont, "Inter", sans-serif`；代码 `Menlo, Monaco, "SF Mono", monospace`；数字统一启用 `tabular-nums`。
  - 字号纪律：分组微标签 `11.5px` · 辅助元信息/代码 `12px–12.5px` · 应用界面基准 `13px` · 对话阅读流与输入框 `14px`（行高 `1.65`） · 页面级主标题 `16px`。
- **深度与圆角（Elevation & Shapes）**：
  - **默认零阴影（Flat at Rest）**：静态模块（侧边栏、代码块、设置组、Composer）一律通过微表面色差 + `1px` 描边区分层级；阴影仅出现在浮层（Dropdown、Dialog、Toast、悬浮滚动按钮）。
  - 圆角梯度：内嵌小控件 `6px` · 列表项/按钮/代码块 `8px–10px` · 设置卡片/弹窗 `12px–14px` · 对话输入框 `20px` 柔和胶囊框。

---

## 3. 分步实施路线图

| 步骤 | 阶段目标 | 覆盖问题编号 | 主要涉及文件 | 状态 |
|---|---|---|---|---|
| **Step 1** | **沉淀 `DESIGN.md` + 收敛全局色彩/描边 Token 与杂色清理** | C1, C2 | `DESIGN.md`, `apps/web/.impeccable/design.json`, `apps/web/src/index.css`, `Composer.tsx`, `UserMenu.tsx`, `SidebarHeader.tsx`, `IconButton.tsx`, `SettingsGroup.tsx` | `[x] 已完成` |
| **Step 2** | **对话流视觉精修：代码块/Diff、表格、API 错误卡片、Header 与 Composer** | C3, V1, V2, V3, V4 | `MarkdownCode.tsx`, `ui/code-block.tsx`, `index.css`, `AssistantMessage.tsx`, `ChatHeader.tsx`, `Composer.tsx`, `ChatView.tsx`, `MessageList.tsx` | `[x] 已完成` |
| **Step 3** | **桌面端可搜索 `ModelPicker` 与模型名称/能力排版优化** | U1 | `ModelPicker.tsx`, `ProjectPicker.tsx`, `apps/server/src/models.ts` | `[x] 已完成` |
| **Step 4** | **侧边栏信息层级、全局键盘快捷键与会话管理（重命名/删除）** | U2, U3 | `Sidebar.tsx`, `SidebarHeader.tsx`, `ProjectList.tsx`, `SessionList.tsx`, `SessionItem.tsx`, `AppShell.tsx`, 以及 `apps/server` 会话更新/删除接口 | `[x] 已完成` |
| **Step 5** | **设置页细节对齐、移动端响应式终检与 `DESIGN.md` 同步校准** | V4 及全局一致性 | `SettingsPage.tsx`, `SettingsGroup.tsx`, `BottomSheet.tsx`, `DESIGN.md` | `[x] 已完成` |

---

## 4. 步骤执行记录（Step-by-Step Log）

> 协作约定：每完成一个 Step，在此处追加/更新实际改动摘要、构建与静态检查结果、`ego-browser` 实机截图核验结论，保持文档与代码严格同步。

### Step 0：全站实机巡检与规划立项
- **状态**：`[x] 已完成`
- **执行内容**：
  - 使用 `ego-browser` 遍历 `http://10.31.26.101:3000/` 全部核心视图（新对话空状态、模型下拉、项目下拉、账号菜单、已有长对话、Tool Trace 展开、API 429 报错段落、搜索会话、新建项目弹窗、Settings 三个子页、390×844 移动端视图）。
  - 运行 `impeccable detect` 扫描 `apps/web/src` 并结合源码逐文件核对样式实现。
  - 与用户确认三大方向：**① 极度纯净、克制的视觉风格；② 沉淀正式的 `DESIGN.md`；③ 采用本文档分步推进并逐步记录**。
- **产出物**：`docs/plan/ui-visual-refinement.md`（本文档）。

### Step 1：沉淀 `DESIGN.md` + 收敛全局色彩/描边 Token 与杂色清理
- **状态**：`[x] 已完成`
- **用户补充决策**：在极度纯净克制的灰阶基底上，保留有明确语义的**亮蓝色**（`#2563eb`，链接、焦点环、工作状态、设备身份微标）与**删除红**（`#d4402b`，解绑/撤销/移除密钥/报错）。
- **实际改动摘要**：
  - 新增根目录 `DESIGN.md` 与 `apps/web/.impeccable/design.json`，正式确立 *"The Quiet Workbench"* 视觉规范（含色彩、排版、布局、层级、圆角、组件与 Do/Don't 准则）。
  - 重构 `apps/web/src/index.css`：新增 `--surface-subtle`、`--surface-hover`、`--surface-active`、`--border-subtle`、`--border-strong`、`--accent-blue` / `--accent-blue-subtle`、`--destructive-subtle`、`--success` / `--success-subtle`、`--warning` / `--warning-subtle` 等完整语义 Token，并将 `--muted-foreground` 从 `#767676` 校准至 `#686868`（提升灰底可读性对比度至 ≥4.9:1）。
  - 清理突兀杂色并统一 Token 引用：移除 `Composer.tsx` 首个建议胶囊的孤立绿底，统一为纯净白底微描边胶囊；`UserMenu.tsx` 设备头像从突兀亮紫改为克制的亮蓝微标（`bg-accent-blue-subtle text-accent-blue`）；`GeneralSection` / `DevicesSection` / `ModelsSection` 中的删除与解绑操作强化清晰的删除红语义与柔和红底悬停反馈；替换 `SettingsGroup`、`IconButton`、`SidebarNavItem`、`Switch`、`AdminConfirmProvider` 等组件中的散落透明黑阶。
- **验证结果**：
  - `bun run typecheck` 与 `eslint` 零报错通过。
  - `ego-browser` 实机核验新对话页与设置页：建议胶囊整齐纯粹、左下角亮蓝徽章与删除红按钮克制醒目、设置组卡片微描边干净利落。

### Step 2：对话流视觉精修（代码块/Diff、表格、API 错误卡片、Header 与 Composer）
- **状态**：`[x] 已完成`
- **实际改动摘要**：
  - **代码块与 Diff（`MarkdownCode.tsx`, `ui/code-block.tsx`, `index.css`）**：代码块改为 `--surface-subtle`（`#f7f7f8`）微灰底 + `1px` `--border` + `10px` 圆角，语言顶栏加入弱分割线，彻底解决白色代码块与白色画布粘连的问题；Diff 行升级为清晰克制的语义色（`added` 采用 `bg-success-subtle` + `text-success` 的 `+`，`removed` 采用 `bg-destructive-subtle` + `text-destructive` 的 `−`）；补齐 `.scroll-fade-x` 横向滚动渐隐提示。
  - **Markdown 表格圆角化（`index.css`）**：表格升级为 `10px` 圆角独立卡片外框（`border-separate` + `--surface-subtle` 表头 + 内部细线分割），告别生硬直角网格。
  - **结构化 API 报错卡片（`AssistantMessage.tsx`）**：自动解析模型/运行错误回复，提取可读摘要展示在柔和朱红描边 `ErrorCallout` 卡片中，屏蔽邮箱误变 `mailto:` 链接的问题，并提供 `Show raw response` 折叠面板按需查看格式化后的原始 JSON。
  - **对话顶栏与 Composer 质感（`ChatHeader.tsx`, `Composer.tsx`, `ChatView.tsx`, `MessageList.tsx`）**：去掉顶栏标题突兀的灰底胶囊，改为干净的 `13.5px font-medium` 标题 + 次级所属项目名 + 滚动细底线；Composer 输入框增加 `1px` 边框与 `focus-within:border-border-strong` 聚焦提亮过渡；优化“回到底部”圆形悬浮按钮的描边与轻阴影层次。
- **验证结果**：
  - `bun run typecheck` 与 `eslint` 零报错通过。
  - `ego-browser` 实机核验「你好」长对话：顶部 `你好 agent-desk` 干净利落，两条 429 报错被规整收敛为带折叠原始响应的精致红色提示卡，底部目录树代码块与圆角表格层次分明，Composer 聚焦边框清晰稳重。

### Step 3：桌面端可搜索 `ModelPicker` 与模型展示优化
- **状态**：`[x] 已完成`
- **用户补充参考**：对齐参考图（Cursor 模型菜单风格）——无框嵌入式顶部搜索栏、按命名空间干净分组并带组间细分割线、主模型名 + 浅灰行内修饰词（如 `256K` / `latest`）、右侧仅保留纯净选中对勾，悬停/键盘上下导航时在侧面浮出模型详情小卡片（展示上下文窗口、最大输出与能力）。
- **实际改动摘要**：
  - **服务端补充模型元数据（`apps/server/src/types.ts`, `models.ts`, `apps/web/src/types.ts`）**：在 `/api/models` 返回的 `ModelDTO` 中透出 `contextWindow` 与 `maxTokens`。
  - **重构模型选择器（`ModelPicker.tsx`）**：
    - 底部触发器升级为精致的白底微描边圆角胶囊（`Claude Sonnet 5.5 v`），彻底消除 `Claude Sonnet 5.5 · rou...` 截断。
    - 弹出面板采用无内边框的顶部 `Search models` 搜索栏 + 组间 `1px` 弱分割线；自动识别网关子命名空间分组（`Auto`、`Cursor Models`、`Codex Models`、`Proxy Models`、`WorkBuddy Models`），剥离每行重复的 `· routing group` / `· Cursor` 噪音，并将 `@ 256k`、`(latest)` 提炼为紧跟主名称后的浅灰次级标签。
    - 列表行右侧去掉密集小图标，保持极度干净；鼠标悬停或键盘 `↑/↓` 移动时，在侧边联动展示 `ModelDetailCard`（模型名、Reasoning · Vision 能力、`1M context window · 128k max output` 及模型 ID）。
  - **项目/分支栏微调（`ProjectPicker.tsx`）**：分支名统一使用 `font-mono` `12px`，下拉选中对勾对齐语义色。
- **验证结果**：
  - `bun run typecheck`、`bun test`（22 项服务端单测全绿）与 `eslint` 全部通过。
  - `ego-browser` 实机核验默认展开、键盘导航详情浮卡、`grok` 实时搜索过滤，视觉与参考图高度一致。

### Step 4：侧边栏信息层级、全局快捷键与会话管理
- **状态**：`[x] 已完成`
- **实际改动摘要**：
  - **侧边栏信息层级校准（`ProjectList.tsx`, `SessionList.tsx`, `SessionItem.tsx`）**：将 `Projects`、`Today` 等分组标题收敛至 `11.5px` / `font-medium` / `0.01em` 字距，与下方 `13px` 列表项拉开清晰层次；移除已完成会话左侧容易误导为“未读消息”的静态灰点，仅在会话 `working` 时显示亮蓝脉冲圆点（`bg-accent-blue`）。
  - **会话重命名与删除全链路（`apps/server/src/{db,agent,app,types,app.test}.ts`, `apps/web/src/{api/endpoints,state/ChatProvider,components/sidebar/SessionItem}`）**：
    - 服务端新增 `DELETE /api/sessions/:id`（安全中止活跃会话、清理数据库记录及关联附件/pi 转录文件，并通过全局 SSE 广播 `session-deleted` 同步多端）并补齐单测。
    - 前端 `SessionItem` 增加悬停 `···` 操作菜单：支持**行内直接编辑重命名（Rename）**与**带二次确认弹窗的红色删除（Delete chat）**。
  - **全局快捷键与键位提示（`AppShell.tsx`, `IconButton.tsx`, `SidebarHeader.tsx`, `ChatHeader.tsx`, `SidebarNavItem.tsx`）**：新增 `⌘B`（折叠/展开侧栏）、`⌘K`（唤醒并聚焦会话搜索）、`⌘⇧O`（新建对话），并在对应按钮 Tooltip 与导航项悬停态展示轻量快捷键提示。
- **验证结果**：
  - `bun run typecheck`、`bun test`（22 项单测全绿，含新增会话删除断言）与 `eslint` 全部通过。
  - `ego-browser` 实机核验：分组字号层次分明，会话悬停 `Rename / Delete chat` 菜单清晰，悬停按钮浮现 `Close sidebar ⌘B` 提示，按下 `⌘K` 直接展开并聚焦搜索框。

### Step 5：设置页细节对齐、移动端终检与规范归档
- **状态**：`[x] 已完成`
- **实际改动摘要**：
  - **设置页与移动端细节校准（`SettingsPage.tsx`, `SettingsGroup.tsx`, `BottomSheet.tsx`）**：统一设置页主标题（`16px font-semibold`）与分组标签（`11.5px font-medium`）字重阶梯；移动端底部抽屉拖拽条对齐 `--border-strong`；内联代码圆角统一至 `6px`。
  - **视觉规范与静态扫描零漂移校准（`DESIGN.md`, `index.css`）**：将最终落地的 Cursor 风格可搜索模型选择器（含侧边详情浮卡）以及移动端 `sheet-item`（`15px`）等规范同步回 `DESIGN.md`，运行 `impeccable detect --json src` 达成 **0 findings（零规范偏离、零反模式警告）**。
- **验证结果**：
  - `bun run typecheck`、`bun test`（22 项单测全绿）、`eslint`、`impeccable detect` 全部零错误通过。
  - `ego-browser` 完成桌面端（新对话、长对话、错误折叠卡、模型搜索浮卡、会话菜单、快捷键提示、设置三栏）与 `390×844` 移动端（侧滑抽屉、代码块与圆角表格、底部模型选择面板）全场景实机终检，并清理关闭临时 TaskSpace。

### Step 6（追加）：Geist 字体、纯白背景、轻量错误条
- **状态**：`[x] 已完成`
- **实际改动摘要**：
  - **字体（`index.css`）**：通过 `@font-face` 从已安装的 `geist` 包加载 `Geist-Variable.woff2` / `GeistMono-Variable.woff2`（100–900 可变字重），`--font-sans` / `--font-mono` 统一切换为 Geist 系列，系统字体作回退。
  - **背景（`index.css`）**：`--background` 与 `--sidebar` 均改为纯白 `#ffffff`，侧栏与主区仅靠 `1px` 分割线区分；侧栏选中态 `--sidebar-accent` 调整为 `#f0f0f1` 以在白底上保持可见。
  - **错误提示（`AssistantMessage.tsx`）**：去掉红色底色与红字，改为白底 + `1px` 中性边框的 `32px` 单行细条（中性图标 + 标题 + 截断摘要 + 展开箭头），**默认收起**，点击展开完整摘要与原始 JSON。
  - **规范（`DESIGN.md`, `design.json`）**：同步字体族、纯白画布/侧栏与新错误条规范。
- **验证结果**：`typecheck` 与 `eslint` 通过；`ego-browser` 确认 `document.fonts` 中 Geist / Geist Mono 均已加载、`body` 背景为 `rgb(255,255,255)`，错误条默认收起、点击展开正常。`impeccable detect` 仅剩 2 条 “overused-font” 建议（Geist 为用户指定字体，按预期保留）。

### Step 7（追加）：去边框与侧栏精简
- **状态**：`[x] 已完成`
- **实际改动摘要**：
  - **标题栏（`ChatHeader.tsx`）**：去掉底部 `border-b` 与半透明模糊，改为纯白底，与画布融为一体。
  - **侧栏（`Sidebar.tsx`，删除 `ProjectList.tsx`）**：移除 `Projects` 分组（项目列表与 `New Project`）。项目仍可在新对话输入框上方的 `ProjectPicker` 中选择和新建。
  - **输入框（`Composer.tsx`）**：背景由 `--muted` 灰改为白色 `--card`，保留 `1px` 细边框作为唯一轮廓，聚焦时加深。
  - **模型选择按钮（`ModelPicker.tsx`）**：去掉 ring 描边与底色，改为透明 ghost 按钮，hover / 展开时仅显示 `--surface-hover` 浅底。
  - **下拉菜单（`UserMenu.tsx`, `SessionItem.tsx`, `ProjectPicker.tsx`）**：移除菜单项之间的 `DropdownMenuSeparator` 分割线。
  - **规范（`DESIGN.md`, `design.json`）**：同步无边框标题栏、白色输入框、ghost 模型按钮、无分割线菜单与侧栏结构。
- **验证结果**：`typecheck`、`bun test`（22/22）、`eslint`（0 errors）通过；`ego-browser` 实机确认对话页与用户菜单效果。

### Step 8（追加）：工具审批卡片改用 shadcn Confirmation 模式
- **状态**：`[x] 已完成`
- **实际改动摘要（`ToolTrace.tsx` 的 `ApprovalCard`）**：
  - 按 [shadcn AI Elements · Confirmation](https://ui.shadcn.com/docs/ai-elements/base/confirmation) 重写：`Item variant="outline" size="sm"` + `ItemMedia`（工具图标）+ `ItemContent`（`ItemTitle` 问句 + `ItemDescription` 说明）+ `ItemActions`（`Deny` / `Approve`）。
  - 标题由笼统的 “Run this command?” 改为直接展示命令（`Run <command>?`，等宽字体、单行截断、悬停显示全文）；为每种工具新增 `effect` 说明文案（如 `The command runs in this project.`）。
  - 完整命令 / diff / 文件预览默认折叠，由说明行尾部的 `Details ›` 展开，卡片默认只占一行高度。
  - `DESIGN.md` 新增 “Tool Confirmation” 组件规范。
- **验证结果**：`typecheck`、`eslint`（0 errors）通过；`ego-browser` 在真实待审批会话中确认收起 / 展开两种状态（未点击 Approve / Deny，不影响会话）。

### Step 9（追加）：收窄对话列
- **状态**：`[x] 已完成`
- **实际改动摘要**：对话列最大宽度由 `852px` 收窄为 `768px`（`MessageList.tsx` 消息流、`ChatColumn.tsx` 输入框列同步），正文内容实宽约 `736px`，与参考图（Cursor 对话列约 `736px`）一致；新对话空状态仍为 `700px`。`DESIGN.md` 同步更新。
- **验证结果**：`ego-browser` 在 1440px 视口下实测消息列 `768px`、输入框 `760px`，居中对齐。
