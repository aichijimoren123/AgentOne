# 会话页 Markdown 丝滑流式输出方案

状态：已实施，按实测修订（见 §7）  
分支：`desk/p4ceckpl`  
日期：2026-12-17  
范围：`apps/web/src/components/chat/Markdown.tsx` 及相关流式渲染模块

## 1. 背景与问题

当前会话页使用 `streamdown@2.8.0` 配合 `animated={{ animation: 'fadeIn', duration: 180 }}` 和 CSS 方块闪烁光标（`caret-blink`）渲染助手流式回复。实际体验有三个明显短板：

1. **输出节奏“一块一块”**：`ChatProvider` 收到 SSE `token` 事件后直接整块追加进状态，模型或网关一次返回几十个字时页面瞬间多出一大段；`streamdown` 内置时间轴受 `maxBacklogMs: 320` 限制，突发时会把 `stagger` 压到 `4ms`，视觉上就是成块蹦出。
2. **灰底代码块与行内代码提前 3–4 行悬空出现**：`streamdown` 的 `animated` 是先把完整 DOM 插入页面，再只给文本节点包 `<span data-sd-animate>` 并设置 `animation-delay`。结果是：
   - 行内 `<code>` 的灰底胶囊（`background: var(--muted)`）不会一起隐藏，在文字还没轮到淡入时先冒出一排空灰块；
   - 围栏代码块（`<pre>` / `MarkdownCode`）在 `streamdown` 源码里直接被 `animated` 跳过，整张灰底代码卡片会比上面的正文提前三四行蹦出来；
   - 未闭合的开围栏 ```` ```lang ```` 或孤立 `` ` `` 被抢先补全时，也会闪出空壳。
3. **尾部硬闪烁光标与全篇 span 膨胀**：`.markdown[data-streaming] > :last-child::after` 是 `steps(1)` 硬闪方块，和渐现文字气质不搭；同时 `streamdown` 会把整篇回复的每个词/字都包一层 `<span data-sd-animate>`，长回复 DOM 节点膨胀严重。

## 2. 目标

- **平滑控速**：引入前端 `requestAnimationFrame` 自适应追赶缓冲，消除网络分片导致的块状跳跃；平时阅读感细腻，突发时自动提速，流结束后迅速收尾不拖尾。
- **尾部墨水渐现**：在当前正在吐字的末尾形成连续的透明度渐现带（类似“随最后一个字符滑动的半透明遮罩”），但直接作用在字符 alpha 上，在浅色/深色、行内代码灰底、表格、引用块、文本划选状态下均**零底色穿帮**，跨换行自然衔接，零 `Range.getClientRects()` 布局回流。
- **根治提前灰块**：未轮到上屏的字符不进入 DOM；配合 Markdown 安全切片边界保护，围栏代码块、行内代码、标题与列表标记不再提前露出空灰壳或裸符号。
- **去掉闪烁光标**：完全移除 `caret-blink` 方块光标，由尾部渐现本身承担“正在书写”的视觉引导。
- **保持低开销与块级记忆化**：保留 `Streamdown` 的块切分与已完成块 `React.memo`，仅在流式期间对活跃块末尾少量字符包裹轻量 `<span>`，流式完全收尾后自动清理为 100% 纯净语义 DOM。

## 3. 总体架构

```
SSE 原始 text (streaming)
   │
   ▼
1. useSmoothStream (rAF 自适应吐字 + 时间轴 --md-fade-now)
   ├── visibleText          → 传给 <Streamdown>（未到进度的字符不进入 DOM）
   ├── tailActive           → 尾部渐现是否处于活跃状态（含流结束后的 220ms 收尾）
   └── --md-fade-now (CSS)  → 每帧直接写入 .markdown 容器，60/120fps 驱动尾部渐现
   │
   ▼
2. safeSliceIndex (Markdown 语法安全切片)
   └─ 拦截空 ```lang\n、闭合围栏前导 ``、裸 `、空 ### / -、半截 ** / ~~、UTF-16 代理对
   │
   ▼
3. rehypeTailFade + TailBlock (仅包裹仍在渐现窗口内的尾部字符)
   ├─ 已完成块在流式期间不重渲染，其末尾字符依靠 --md-fade-now 平滑收亮至 1.0
   ├─ 新出现的行内 <code> 灰底与 <li>::marker 与首字同步淡入
   └─ 流式收尾后 tailActive 置为 false，整篇恢复零 span 静态 DOM
   │
   ▼
4. 样式与代码块入场
   ├─ 删除 index.css 中的 caret-blink 光标与 streamdown/styles.css 依赖
   └─ 流式期间新挂载的 CodeBlock 做 180ms 轻柔淡入，内部继续复用 Shiki 增量高亮
```

## 4. 模块详细设计

### 4.1 `safeSliceIndex`（`apps/web/src/lib/markdown-slice.ts`）

负责把 `rAF` 推进到的目标字符索引 `targetLen` 修正为不会破坏 Markdown 结构或暴露空壳的安全位置：

1. **终态直通**：`!streaming && targetLen >= text.length` 直接返回 `text.length`，保证流结束后任何内容都不会被吞掉。
2. **UTF-16 代理对保护**：若 `targetLen` 落在高位代理（`0xD800–0xDBFF`）之后，回退 1 码元，防止 emoji 拆半出现 ``。
3. **围栏代码块保护（按行扫描至 `targetLen`）**：
   - **开围栏头部**：仍在 ```` ```lang ```` 首行，或虽已换行但正文尚未出现任何非空白字符时，回退至开围栏行首；等语言名完整且至少有 1 个可见代码字符再放行，彻底消除空灰代码卡片与语言标签闪跳。
   - **闭合围栏前导**：在代码块内、当前行刚吐出 1–2 个与开围栏相同的 `` ` `` / `~` 且后续还有字符时，回退至该行行首，避免把半截闭合符短暂当成代码行渲染。
   - **围栏外潜在开围栏**：行首刚出现 2 个以上 `` ` `` / `~` 且后续紧跟形成 3+ 字符围栏（或流式末尾刚停在 ` `` ` / `~~`）时，回退至行首。
4. **行首空结构标记保护**：围栏外的当前行若只有空标题前缀（`#{1,6}\s*`）或空列表项标记（`[-*+]\s*` / `\d+\.\s*`），回退至行首，待正文第一个字出现时一并上屏。
5. **行内语法尾部保护（仅围栏外当前行）**：
   - 停在刚打开的孤立反引号 `` ` `` 上（内部尚无内容）：回退至反引号前，避免闪出空灰胶囊；
   - 停在刚打开且尚无内容的 `**` / `__` / `~~` / `[` 上，或正好劈开连续的 `**` / `~~`：回退至标记前，防止斜体/加粗或裸符号闪烁。

### 4.2 `useSmoothStream`（`apps/web/src/hooks/use-smooth-stream.ts`）

基于 `requestAnimationFrame` 同时驱动**字符吐出进度**与**尾部渐现时钟**：

- **静态与历史消息零开销**：`streaming === false` 且此前未在流式，直接返回 `{ visibleText: text, tailActive: false }`，不启动 `rAF`。
- **首次进入流式策略**：
  - 初始 `text.length <= 64`（正常新回复的首包）：从 `0` 起步，首句也丝滑渐现；
  - 初始 `text.length > 64`（切回一个已输出半屏的进行中会话）：直接对齐 `text.length`，不重播历史半屏，只对后续新 token 平滑推进。
- **无障碍与异常回退**：
  - 监听 `useReducedMotion()`，开启 Reduce Motion 时直接全量直出；
  - 若 `text` 发生非前缀替换（如重连快照覆盖），立刻同步对齐 `text.length` 并重置尾部记录；
  - 切后台标签后回到前台（`visibilitychange`），按当前积压迅速追平，避免补播卡顿。
- **自适应弹性速率**：
  - 每帧步长 `dt = Math.min(frameDelta, 50) / 1000`；
  - `backlog = text.length - revealed`；
  - 流式进行中：`rate = clamp(48 + backlog * 4.5, 48, 900)` 字/秒——平时稳在 ~48 字/秒（约 0.8 字/帧），积压 100 字时自动提到 ~500 字/秒；
  - 流已结束仍有积压（`!streaming && backlog > 0`）：`rate = clamp(140 + backlog * 9, 140, 1200)` 字/秒，确保模型停下后 200–350ms 内顺滑收尾；
  - 仅当 `safeSliceIndex(text, Math.floor(revealed), streaming)` 发生变化时才更新 React state，其余帧仅更新 CSS 变量 `--md-fade-now`。
- **统一时间轴 `--md-fade-now`（单调毫秒时钟）**：
  - 渐现时长 `FADE_DURATION_MS = 220`；
  - 每次 `rAF` 推进 `fadeNow += frameDeltaMs`，直接写入 `container.style.setProperty('--md-fade-now', fadeNow.toFixed(1))`；
  - 当 `revealed` 已追平 `text.length` 且 `fadeNow >= latestBirth + FADE_DURATION_MS` 时：
    - 若仍在 `streaming`（模型停顿）：暂停 `rAF`，待新 token 到达时再唤醒，停顿期间零 CPU；
    - 若 `!streaming`：将 `tailActive` 置为 `false`，卸载所有尾部 `<span>`。

### 4.3 `rehypeTailFade`（`apps/web/src/lib/rehype-tail-fade.ts`）

采用**按字符出生时间（`--md-char-birth`）+ 容器全局时钟（`--md-fade-now`）**模型，彻底避免 React 重排 DOM 时 CSS `@keyframes` 闪烁重播：

```css
[data-md-tail-char] {
  opacity: clamp(0, calc((var(--md-fade-now, 0) - var(--md-char-birth, 0)) / var(--md-fade-ms, 220)), 1);
}
```

关键细节：

1. **为什么用时间轴而不是 CSS `@keyframes`**：
   当行内 Markdown 闭合（如 `[foo` 变成 `<a>foo</a>`，或 `**foo` 变成 `<strong>foo</strong>`）时，React 会替换包裹元素。使用 `@keyframes` 会导致整段字闪回 `opacity: 0` 重播；而使用固定 `--md-char-birth`，字符按原索引拿到完全相同的出生时间，透明度连续推进、零闪烁。
2. **仅包裹活跃窗口内字符**：
   - 跳过 `<pre>`、`svg`、`math`、`annotation` 子树（代码块不逐字加 span）；
   - 每个块在 `TailFadeRegistry` 中记录已分配过出生时间的字符数 `seenCount` 及近期字符的 `birth`（超出 `fadeNow - FADE_DURATION_MS - 32` 的记录自动裁剪）；
   - 新出现的字符按当帧步长做微错峰（若单帧吐出多个字，均匀分布在该帧的 16ms 窗口内，避免 3–5 个字同相位出现）；
   - 已完全不透明（`fadeNow - birth >= FADE_DURATION_MS`）的前缀字符合并为单个纯文本节点输出，不产生多余 `<span>`；
   - 单次最多包裹末尾 32 个活跃字符，防止极端突发时产生大量 DOM 节点。
3. **行内 `<code>` 与列表 `::marker` 同步淡入**：
   - 非 `<pre>` 内的行内 `<code>`，若其首个字符仍在渐现窗口内，给 `<code>` 标注 `data-md-tail-code` 与 `--md-code-birth`，用 `color-mix(in srgb, var(--muted) ...)` 让灰底胶囊随首字同步融出，不叠加压暗内部文字；
   - `<li>` 若首字仍在渐现窗口内，标注 `data-md-tail-marker` 与 `--md-marker-birth`，让项目符号/序号随首字同步出现。
4. **块级记忆化兼容（`TailBlock`）**：
   - 通过稳定引用的 `TailFadeContext`（仅在 `tailActive` 翻转时变更）向自定义 `BlockComponent` 传递 `{ active, registry }`；
   - 流式期间已完成块的 `content` 不变，命中 `Block` 的 `React.memo`，**绝不重渲染**，其末尾少量 `<span>` 仅靠容器 `--md-fade-now` 自然收亮到 `1.0`；
   - 流式收尾 `tailActive` 变为 `false` 时，所有块切换回基础 `rehypePlugins`，恢复 100% 纯净 DOM。

### 4.4 样式与代码块处理（`apps/web/src/index.css`、`Markdown.tsx`、`MarkdownCode.tsx`）

1. 移除 `apps/web/src/index.css` 中的 `.markdown[data-streaming] > :last-child::after` 光标规则与 `@keyframes caret-blink`。
2. `Markdown.tsx` 移除 `streamdown/styles.css` 引用（仅包含 `streamdown` 自带 `sd-*` 动画样式）与 `animated` prop，改用 `useSmoothStream` + `TailBlock`；保留 `parseIncompleteMarkdown`（已由 `safeSliceIndex` 挡住空围栏与空反引号）。
3. `apps/web/src/index.css` 新增：
   - `.markdown` 设置 `--md-fade-ms: 220`；
   - `[data-md-tail-char]` 连续透明度规则；
   - `.markdown :not(pre) > code[data-md-tail-code]` 与 `.markdown li[data-md-tail-marker]::marker` 同步渐入规则；
   - `.markdown[data-streaming] [data-slot='code-block']` 轻柔 `180ms` 淡入动画（`@media (prefers-reduced-motion: reduce)` 下禁用）。

## 5. 文件变更清单

| 文件 | 变更 |
| --- | --- |
| `apps/web/src/lib/markdown-slice.ts` | 新增：Markdown 安全切片边界 `safeSliceIndex` |
| `apps/web/src/lib/markdown-slice.test.ts` | 新增：围栏、行内代码、标题、列表、粗体、代理对与终态兜底测试 |
| `apps/web/src/lib/rehype-tail-fade.ts` | 新增：`TailFadeRegistry` 与 `createTailFadePlugin` rehype 插件 |
| `apps/web/src/lib/rehype-tail-fade.test.ts` | 新增：尾部窗口包裹、代码块跳过、同帧错峰、DOM 重构不闪烁、行内 code/marker 同步测试 |
| `apps/web/src/hooks/use-smooth-stream.ts` | 新增：`useSmoothStream`（`rAF` 自适应控速 + `--md-fade-now` 驱动 + 收尾/暂停/后台/Reduce Motion） |
| `apps/web/src/hooks/use-smooth-stream.test.tsx` | 新增：静态直出、首包渐现、长快照对齐、加速追赶、停顿收亮、流结束清理与 Reduce Motion 测试 |
| `apps/web/src/components/chat/Markdown.tsx` | 接入 `useSmoothStream` 与 `TailBlock`，关掉 `streamdown` 内置 `animated` |
| `apps/web/src/components/chat/Markdown.test.tsx` | 新增：组件级流式渲染与收尾 DOM 清理测试 |
| `apps/web/src/index.css` | 移除闪烁光标，新增尾部渐现与流式代码块淡入样式 |

## 6. 验证标准

1. `bun run check` 全量通过（Prettier、oxlint、TypeScript、所有服务端与前端测试，且测试数量只增不减）。
2. 流式长回复中不再出现提前 3–4 行的空灰底代码块或空行内代码胶囊。
3. 中英文混排、跨行折行、表格、引用块、行内代码与浅色/深色模式下尾部渐现连续平滑、无底色穿帮。
4. 停顿后末尾字符 220ms 内渐亮至 100%，续吐时无缝衔接不回闪；流结束后 DOM 中零 `data-md-tail-char` 残留。
5. `MessageScroller` 锚定与自动跟底正常，用户手动上滑不抢滚动。

## 7. 修订：排程时间轴（review 后）

第一版在浏览器里用突发流实测（每 40–260ms 来 4–40 个字，偶尔停 600ms），并不平滑：

| 指标 | 第一版 | 修订后 |
| --- | --- | --- |
| 每 100ms 上屏字数（字/秒） | `0 1 28 78 115 98 46 14 0 23 40 72 93 … 255 140` 忽快忽停 | `28 53 60 59 45 46 54 39 28 35 42 31 38 45 …` 平稳变化 |
| 每帧上屏字数的标准差（正文） | 1.23（均值 1.61） | 1.10（均值 1.29），剩余波动主要是速度随到达速率的缓慢变化 |
| React 提交 Markdown 的帧占比 | 71%（几乎每帧整篇重新解析） | 约 12%（每 ~110ms 一次） |
| 字符回退（已显示的字重新变淡） | 有（块内字数缩短后按序号重新分配出生时间） | 无 |

原因与改法：

1. **速度随积压跳变**：第一版 `rate = 48 + backlog × 4.5`，每来一块就猛冲、再指数回落，看起来一顿一顿。改为目标速度 `backlog / 0.4s`（稳态下等于到达速率），实际速度再以 300ms 时间常数缓动逼近；停顿期间速度保持不变，续吐时按原节奏接上。流结束后改用 `backlog / 0.15s`、90ms 时间常数快速收尾。
2. **逐帧提交 React**：第一版每露出一个字就 `setState`，整篇 Markdown（marked 分块 + remend + unified 管线）几乎每帧跑一次。改为**排程时间轴**：`TailFadeRegistry` 维护 `cursor`（下一个字的出生时间）和 `msPerUnit`（= 1000 / 当前速度）。当已排程的字领先时钟不足 70ms 时，一次交给 React 约 110ms 份量的文字；插件给这批字依次分配**未来的**出生时间，于是一次渲染进来的一段字仍然一个接一个地出现——逐帧的运动全部由 CSS 变量 `--md-fade-now` 完成。
3. **出生时间不回收**：块内字数暂时变少（表格分隔行未到前是一段文字、链接 URL 未到前只显示文字）时，不再删除并重新分配出生时间，避免已显示的字再淡入一次。
4. **代码与带边框的元素跟随时间轴**：代码文字不逐字包 span，但按半个字的时间占用时间轴，所以代码按提交节奏推进，后面的正文仍然排在它后面；代码卡片和表格框在时间轴走到它们的第一个字时整体淡入（`data-md-tail-block`），引用块左边线、列表符号、行内代码灰底同理。取代第一版固定 180ms 的 `md-block-in` 入场动画。
5. 渐现时长从 220ms 调为 200ms。

另：用户看到的“尾部光标”来自本机运行的 `main` 分支（不含本 PR）。本 PR 中已没有任何光标样式。
