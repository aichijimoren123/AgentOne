# Intelligent UI：让回复自带界面

状态：P1 的功能都已完成（PR 1–5；PR 5 提前到 PR 3 之前做，好先用真实模型试），剩 PR 6 的收尾检查  
日期：2026-12-19  
参考：OpenAI《How we built Intelligent UI in ChatGPT》<https://openai.com/index/how-we-built-intelligent-ui/>  
范围：`apps/web/src/components/chat/`（渲染）、`apps/web/src/lib/ui-block/`（新增解析与组件）、`apps/server/src/runtimes/pi/`（内置扩展与 skill）

## 1. 背景

现在回复只有 Markdown（Streamdown 按块解析，流式自动补全，加尾部渐现，见 `smooth-markdown-streaming.md`）。代理跑完测试、做方案对比、汇报进度时，只能写表格和列表，读起来累，也没法点。

OpenAI 那篇文章的做法：

1. **格式**：Markdown 里嵌 JSX，组件来自自家的一套底层组件库，不是 HTML 标签。组件默认值很强，模型只写结构和数据。
2. **流式**：自动补全没闭合的标签，组件边写边显示。交互代码紧挨着它控制的控件，前面的控件不用等回复写完就能用。
3. **运行**：服务端编译成 JS，客户端在沙箱里执行；流式更新时保留组件状态；模型代码只能通过有限的 bridge 调用。
4. **兜底**：重型场景退回内联 HTML，并注入共享样式。

照搬到我们这里的条件不一样：

| | ChatGPT | Agent Desk |
|---|---|---|
| 模型 | 专门训练过这个格式 | 不能训练，靠 skill 和提示词，解析要宽松 |
| 客户端 | iOS/Android 原生渲染 | 只有 Web，手机也是浏览器，用 React 组件渲染就是"原生" |
| 会话 | 只在 ChatGPT 里看 | JSONL 和 `pi` 命令行共用，格式在纯文本里也要能读 |
| 场景 | 什么都问 | 编码代理：测试结果、对比、进度、架构、改动摘要、选项 |

## 2. 目标与非目标

**目标**

- 代理可以在回复里放一段声明式 UI，渲染成和 Desk 风格一致的卡片，浅色深色、桌面手机都好看。
- 流式时边写边显示，不闪、不跳，写坏了也能平稳回退。
- 不执行模型写的任何代码（P1）。
- 关掉这个能力时，系统提示不多一个 token，旧会话照常显示。
- 在 `pi` 命令行和复制出去的文本里仍然可读。

**非目标（P1）**

- 不做模型写 JS、state、回调（放 P2）。
- 不渲染模型写的 HTML（放 P3）。
- 不加载远程图片和外部资源。
- 不做服务端编译：Web 端解析够快，等 P2 需要预取（比如搜图）时再说。

## 3. 回复格式

### 3.1 放在 ` ```ui ` 代码块里

````md
测试全部通过，耗时比上次少了 18%。

```ui
<Row>
  <Stat label="用例" value="1,284" delta="+12" />
  <Stat label="耗时" value="41s" delta="-18%" tone="good" />
</Row>
<Choice options={["合并到 main", "先跑 lint"]} />
```
````

不在 Markdown 里裸写 JSX，原因：

- `pi` 命令行、JSONL、复制出去的文本里，它就是一个普通代码块，不会糊成一团标签。
- Streamdown 本来就按围栏切块、补全没闭合的围栏，`components.code` 拿到 `language === 'ui'` 就能接管，不用改 Markdown 解析。
- 一个回复里可以有多段 `ui`，中间穿插正文。正文照样走尾部渐现。

### 3.2 语法子集（P1）

类 JSX，只允许：

- 元素：`<Name prop=... />`、`<Name>children</Name>`，`Name` 必须在组件目录里。
- 属性值：字符串 `"..."`，或 `{}` 里的 **JSON 字面量**（数字、布尔、`null`、数组、对象、字符串）。不允许标识符、表达式、函数、模板字符串。
- 文本子节点：当作行内 Markdown（粗体、斜体、删除线、行内代码、链接），不支持块级 Markdown。用 `lib/ui-block/inline.ts` 的小解析器，不用 Streamdown：表格可能有两千个单元格，而且 Streamdown 会把 `1. Parse` 当成列表。`__x__` 不算粗体，免得 `__init__.py` 丢下划线；图片语法只显示成链接。
- 比 JSX 宽松两点：不是标签开头的 `<`（`a < b`）算文字；行内代码里的内容（`` `<Row>` ``、`` `{ a: 1 }` ``）原样保留。
- 注释 `{/* ... */}` 忽略。

为什么是这个子集：模型写 JSX 和 JSON 都很熟，基本不用教语法；只有字面量，所以 P1 完全不需要执行代码。P2 再把 `{expr}` 放开交给沙箱。

### 3.3 容错

- **没写完**：解析器以流式为前提，没闭合的标签自动补齐，写到一半的属性和文本先丢掉，等下一帧再解析。
- **未知组件**：渲染成一个小的 "Unsupported: `<Foo>`" 占位，子节点照常渲染。
- **未知属性**：忽略，记进 Source 视图下方的问题列表。
- **属性类型不对**：按组件 schema 校验，不合格就用默认值。
- **语法错误**：退回成普通 `MarkdownCode` 代码块，下方写明 "Couldn't render" 和原因。错误一出现就退回，不等流结束：后面的内容再多，错误也不会消失（有测试保证）。
- **回复被截断**（没有闭合标签）：已经写完的组件照常显示，不算错误。
- **超限**：节点 > 400、深度 > 12、单个数组 > 500 项、源码 > 20 KB 时，退回代码块。

桌面上鼠标移到块上，右上角出现 "Source" 按钮，可以看原文、问题列表并复制。触屏上没有这个按钮（会一直盖在内容上），用回复下方的 Copy。

只有代理自己的回复会渲染（`Markdown` 的 `richUi`）。PR 描述、skill 文档里的 ` ```ui ` 是别人写的内容，仍然显示成代码。

## 4. 组件目录（P1）

原则：**不传属性也好看**，tone 和大小用枚举，不开放 `className`、`style`、颜色值。样式全部用 `DESIGN.md` 里的 token，自动适配深色和 Increase Contrast。

| 组件 | 主要属性 | 说明 |
|---|---|---|
| `Card` | `title?` `subtitle?` | 带细边框的卡片，默认就是整个 `ui` 块的外框 |
| `Stack` | `gap?: sm\|md\|lg` | 纵向排列 |
| `Row` | `gap?` `wrap?` | 横向排列；< 768px 自动换行或改成纵向 |
| `Grid` | `cols?: 2\|3\|4` | 等宽网格；手机上最多 2 列 |
| `Heading` | `level?: 1\|2\|3` | 卡片内的小标题 |
| `Text` | `tone?: default\|muted` `size?: sm\|md` | 文本，子节点为行内 Markdown |
| `Stat` | `label` `value` `delta?` `tone?: good\|bad\|neutral` | 指标数字，tabular-nums |
| `Badge` | `tone?: neutral\|good\|warn\|bad\|info` | 状态胶囊 |
| `Table` | `columns: string[]` `rows: (string\|number)[][]` `align?` | 比 Markdown 表格多了对齐、数字列、横向滚动 |
| `Chart` | `type: bar\|line\|area` `data: {x, y}[] \| {x, ...series}[]` `unit?` | 自绘 SVG，不引图表库；悬停或点按显示数值 |
| `Progress` | `value` `max?` `label?` | 进度条 |
| `Steps` | `items: {title, status: done\|active\|todo\|failed, note?}[]` | 步骤或检查清单 |
| `Callout` | `tone?: info\|warn\|bad\|good` `title?` | 提示条 |
| `Tabs` | 子节点为 `<Tab label="...">` | 切换几组内容；手机上用 Segmented |
| `Compare` | 子节点为 `<Option title recommended?>` | 两到三个方案并排对比；手机上纵向堆叠 |
| `FileLink` | `path` `line?` | 点击在侧边栏打开文件（`useSidePanel.openFile`）；手机上走现有文件查看入口 |
| `Choice` | `options: string[]` `prompt?` | 一组按钮，点了就把选项文字作为用户消息发出（见 §6.3） |
| `Divider` | — | 分隔线 |

每个组件导出 `name`、属性 schema（几行手写校验，不引 zod 也行）、默认值和一段示例。skill 文档从这份注册表**生成**，组件和说明不会对不上（§7.1）。

P1 不加 `Image`：模型可以把数据编码进图片 URL 外传（文章里红队用诱饵端点测的就是这类外传），加载远程资源一律放到 P2 之后，走代理和白名单。

## 5. 前端架构

```
Markdown.tsx  (Streamdown, components.code)
   │ language === 'ui'
   ▼
UiBlock.tsx
   ├─ parseUi(source, { partial: true })        lib/ui-block/parse.ts
   │     → { nodes, complete, error }
   ├─ resolveUi(nodes) + reuseNodes(...)        lib/ui-block/registry.ts
   │     → 不合法属性回落默认值、未知组件占位
   └─ <UiNodes nodes />                         components/chat/ui-block/nodes.tsx
         └─ 失败 → <MarkdownCode language="ui" /> + Couldn't render
```

### 5.1 解析器 `lib/ui-block/parse.ts`

- 手写递归下降，单遍扫描，大约 300 行，不依赖 Babel 或 acorn（太大，而且我们只要字面量子集）。
- `partial: true` 时到结尾就补齐所有打开的标签，丢掉写到一半的属性。
- 返回的节点带稳定的 `key`：同级同名组件用序号（`Stat#0`、`Stat#1`），流式过程中 key 不变，React 不会重建已经显示的组件。`Tabs` 当前页、`Chart` 悬停点这类局部状态因此不会被下一帧冲掉（对应文章里"滑块不弹回"）。
- 每个 `ui` 块按源码做 memo：流式时只有最后一块在变，前面的块不会重新解析。块内已经闭合的组件由 `reuseNodes` 沿用上一次的节点，React 直接跳过。

### 5.2 和流式渲染的配合

- `safeSliceIndex`（`lib/markdown-slice.ts`）加一条规则：` ```ui ` 开围栏后要等到**第一个看得见的组件**写完才放出来（`<Row>` 这类空容器不算），避免先冒出一个空卡片。位置由 `heldUiReveal` 一次算出，吐字循环直接跳过去，不逐字符试探。
- 吐字按源码字符计时，而 UI 源码长、显示内容少，所以 `ui` 块的字符几乎不占时间（`UI_TIME_WEIGHT`），否则一张大表会把后面的正文卡住好几秒。
- `ui` 块整体按代码块的方式入场（`data-md-tail-block` 的 180ms 淡入）。块内文字 P1 不做逐字渐现，新出现的组件各自淡入 180ms，只变透明度，不做位移（嵌套组件同时位移会叠加）。
- 流式中的块高度只增不减：新组件追加在后面，已经显示的不会因为重新解析而塌下去。解析器保证节点只增不减（逐字符截断的测试），不需要另外防抖。

### 5.3 动效与连续性

按 `ui-continuity-animation` skill：`Tabs` 和 `Chart` 的切换不做整块替换。遵守 Reduce Motion。

### 5.4 历史消息

重新打开会话时，服务端默认把每条回复裁到 480 字（`chat/history.ts`）。含 ` ```ui ` 的助手回复不裁，整条返回，否则刷新后表格和卡片会断在中间。

## 6. 交互（P1 只做三种，不执行模型代码）

### 6.1 宿主动作

模型不写回调，只声明"这是哪种动作"，由宿主执行。P1 只开放：

| 动作 | 组件 | 行为 |
|---|---|---|
| `send` | `Choice` | 发一条用户消息 |
| `openFile` | `FileLink` | 打开工作区里的文件，路径必须是相对路径或在工作区内 |
| `copy` | `Table`、`Stat`、Source | 复制到剪贴板 |

### 6.2 链接

和 Markdown 一致：只允许 `http(s)`，新窗口打开，`rel="noreferrer"`。

### 6.3 `Choice`

- 只有**最后一条**助手回复、并且会话空闲时可以点；代理还在工作时按钮不可用，不排队也不 steer。写在工具调用之间的 `Choice`（折叠在步骤里）永远不能点。
- 发出去的文字和按钮上显示的完全一样：看不见的字符（零宽、方向控制、Unicode tag 等）在显示和发送前都会去掉，换行变成空格；不解析 Markdown。
- 点过的选项高亮，其余变灰，从会话记录里能推出来：下一条用户消息的文字等于某个选项，就算选中。不需要额外存状态，刷新页面也一致。
- 手机上按钮高 44px，选项多时纵向排列。

## 7. 模型侧

### 7.1 内置扩展 `intelligent-ui`

在 `builtInExtensions()`（`apps/server/src/runtimes/pi/pi-runtime.ts`）里加一项：

```ts
{ name: 'intelligent-ui', factory: intelligentUiExtension(), builtin: true }
```

- 用 `resources_discover` 返回内置 skill 的路径 `apps/server/skills/intelligent-ui/SKILL.md`。系统提示里只多一条 skill 的名字、描述和路径（约 100 token），模型要画 UI 时才去读组件文档（约 2.3k token）。
- 关掉：和 codemode 一样，`settings.json` 里写 `-builtin:intelligent-ui`。"Rich replies" 开关写的就是这一项：手机在 Settings → Agent，桌面在 General → Replies（桌面没有 Agent 分组），接口是 `GET/PUT /api/rich-replies`。已打开的会话在下一轮生效：pi 在后面追加一段不含这条 skill 的新列表。关掉后已有回复照常渲染，只是模型不再被告知这个能力。
- `SKILL.md` 由脚本从组件注册表生成（`bun run ui-skill`，即 `scripts/ui-skill.ts`）。注册表里标了 `planned` 的组件还没做渲染，不写进 skill，测试里校验生成结果和仓库里的文件一致，组件改了文档就必须跟着改。

### 7.2 skill 写什么

1. **什么时候用**：对比（两个以上方案或版本）、趋势（三个以上数据点）、多步骤进度、汇总的指标、要用户在几个选项里选一个。
2. **什么时候不用**：短答案、单个数字、解释代码、只有一两行的列表、纯代码。能用 Markdown 说清楚就用 Markdown。
3. **怎么写**：结论先写在正文第一句，UI 只放支撑数据；一块 UI 不超过一屏；数据必须来自工具结果，不能编；不写样式。
4. 组件目录和每个组件一行示例（生成）。
5. 三到五个完整示例：测试结果、方案对比、改动摘要、进度清单、选择题。

### 7.3 和现有 `visualize` skill 的关系

用户目录里的 `visualize` skill 会产出内联 HTML，Desk 现在只当代码块显示。Rich Replies 打开时，我们的 skill 里写明"在 Agent Desk 里优先用 ` ```ui `"。HTML 的渲染留到 P3 再接，到时 `visualize` 的产物也就能显示了。

## 8. Token 成本

上一轮讨论的结论：输出比 Markdown 多一些，但比 HTML 少一个数量级；编码代理的大头是读文件和工具结果，整轮成本影响不大。P1 的做法：

- skill 按需加载，不常驻。
- 组件默认值强，只写数据。
- `context-usage` 单独估算还在上下文里的 `ui` 块占多少 token，有的话显示在 composer 的上下文详情里（Rich replies），用数据决定要不要做历史压缩。
- **历史压缩（暂不做，留接口）**：pi 的 `context` 事件可以在送给模型前改消息，把旧回复里的 `ui` 块换成一行摘要，比如 `[ui: Stat×2, Choice]`，JSONL 不变。代价是改历史会让 prompt cache 失效一次，而且模型看不到自己之前画过什么。等统计显示 `ui` 块占上下文超过 5% 再做。

## 9. 安全

P1 不执行代码，风险面基本就是"模型能让页面显示什么"：

- 只渲染注册表里的组件，属性逐个校验；没有 `dangerouslySetInnerHTML`，文本走现有 Markdown 渲染。
- 不加载任何远程资源（没有图片、字体、iframe），防止通过 URL 外传数据。
- 链接只允许 `http(s)`；`FileLink` 的路径限制在工作区内，交给现有的文件读取接口校验。
- `Choice` 只能发**用户能看到的文字**，点之前就显示在按钮上，不能隐藏 payload。
- `FileLink` 只接受聊天所在文件夹里的路径（相对，或以该文件夹开头的绝对路径），其它的只显示名字；真正读取时服务端再校验一次。
- 体积和节点数有上限（§3.3），防止一段超大 UI 拖死页面。

P2 引入代码执行后再单独做威胁模型和红队测试（§11）。

## 10. 移动端与设计规范

按 `.agents/skills/phone-adaptation/SKILL.md` 走：

- `Row`、`Grid`、`Compare` 在 < 768px 时改成纵向或两列；`Table` 横向滚动，复用 `.markdown-table` 的边缘渐隐。
- 可点的东西热区至少 44px；`Chart` 点按显示数值，不依赖悬停。
- 字号跟随 Text Size 设置，用 Phone text styles。
- 在 iPhone 视口里浅色、深色各走一遍，截图放进 PR。
- `DESIGN.md` → Conversation Flow 加 **Rich Reply** 条目（卡片样式、各组件规格），Phone 一节补手机上的变化。

## 11. 分期

### P1：声明式组件（本方案主体）

拆成几个小 PR，每个都能独立合并：

1. **解析器和注册表**：`lib/ui-block/parse.ts`、`registry.ts` 及单元测试。不接入页面。✅
2. **基础组件和接入**：`Card Stack Row Grid Heading Text Stat Badge Callout Divider Table`，`Markdown.tsx` 里接 `language === 'ui'`，回退逻辑，Source 开关，`safeSliceIndex` 规则，含 `ui` 的历史回复不裁剪。还没有渲染的组件（PR 3、PR 4）先显示成 "Unsupported"。✅
3. **数据组件**：`Chart Progress Steps Tabs Compare`。✅
4. **交互组件**：`Choice FileLink`，接 composer 发送和侧边栏。✅
5. **模型侧**：`intelligent-ui` 内置扩展、生成的 skill、Settings 开关，`context-usage` 统计。✅
6. **设计和手机**：`DESIGN.md` 更新，手机适配检查。

验收：

- 准备 10 个典型回复（测试结果、基准对比、方案对比、迁移进度、改动摘要、选择题……），用真实模型跑一遍，至少 8 个第一次就能正确渲染，并且没有该用 Markdown 却用了 UI 的情况。
- 用模拟流（逐字符喂）跑这 10 个回复：不闪烁、高度不回退、没有空卡片。
- 浅色、深色、桌面、iPhone 视口截图检查。
- `bun run check` 通过，用例数只增不减。

### P2：交互状态

- 放开 `{expr}` 和一个代码块语法（例如 `<script>` 换成 `{% %}` 之类的专用分隔），支持 `useState`、绑定、事件。
- 在 Web Worker 里跑 QuickJS-wasm，模型代码在里面算出 UI 树，交给 §5 的同一套组件渲染。Worker 里没有 DOM 和网络，bridge 只有 §6.1 的动作。
- 按组件 key 保留状态，流式更新时不丢。
- 上线前单独写威胁模型，做一轮自动化红队（让模型尝试外传数据、逃逸 Worker、卡死页面）。

### P3：HTML 兜底

- ` ```html ` 块（以及 `visualize` 的产物）渲染进 `sandbox="allow-scripts"`、不带 `allow-same-origin` 的 iframe，CSP `default-src 'none'`，注入主题 CSS 变量，高度用 `postMessage` 自适应。
- 默认折叠成"点击运行"，避免一屏开好几个 iframe 拖慢手机。

## 12. 测试

遵守 `AGENTS.md` 的测试规则，只加不删。

- `lib/ui-block/parse.test.ts`：完整输入、每个前缀（逐字符截断）都不抛错、自动补全、字面量各类型、非法表达式拒绝、注释、超限。
- `lib/ui-block/registry.test.ts`：属性校验、默认值、未知组件和属性。
- `components/chat/UiBlock.test.tsx`：渲染、回退、Source 开关、流式时 key 稳定（模拟 Tabs 切换后继续追加内容，选中页不变）。
- `components/chat/Markdown.test.tsx`：加 `ui` 块的用例，复用现有手动 rAF 工具。
- `Choice`：只有最后一条可点、选中状态从下一条用户消息推出。
- server：`intelligent-ui` 扩展能发现 skill，`-builtin:intelligent-ui` 能关掉；生成的 `SKILL.md` 和注册表一致。

### 实测（2026-12-23，PR 5）

10 个问题，6 个适合用 UI、4 个不适合，只读工具、内存会话：

| 模型 | 判断正确 | 说明 |
|---|---|---|
| claude-opus-5-5 | 10/10 | |
| claude-sonnet-5-5 | 9/10 | 有一个对比题用了 Markdown |
| gpt-5.5 | 7/8 | 一题用了 Markdown；另有两题模型代理报错，不计 |
| gpt-5.4-mini | 4/8（较早的 8 题版） | 从不读 skill，一直用 Markdown |

三个大模型写出的 `ui` 块全部能解析，没有属性问题，也没有用到未支持的组件。没有一个模型在不该用的时候用了 UI。测完之后 skill 又加了一条“重要的列放前面”（手机上大约只放得下三列），没有重测。

### 实测（2026-12-23，PR 3）

换了一组题（趋势、任务进度、对比、测试结果，加 4 个不适合的）：claude-opus-5-5 10/10，claude-sonnet-5-5 9/10，gpt-5.5 6/10（4 题该用时用了 Markdown）。写出的 `ui` 块全部能解析、没有属性问题，不该用的地方都没有用。

做的时候发现并修掉两个解析问题：中文等非 ASCII 的键（`{ x: "周一", 请求量: 12 }`）会报错；图表里的版本号 `"1.10"` 会被当成数字 1.1。

### 实测（2026-12-23，PR 4）

2 题要用户做决定，1 题趋势，1 题指出 bug 位置，4 题不适合。claude-opus-5-5 和 claude-sonnet-5-5 都在该给选项时给了 `Choice`，其它时候没有；选项都是能单独看懂的整句。gpt-5.5 两道决定题都用了 Markdown。三个模型都没有在不该用时用 `ui` 块。

Sonnet 有一块末尾多了一个 `</parameter>`，整块退回成了代码。现在顶层多出来的小写闭合标签会跳过。

## 13. 开放问题

1. ~~开关放在哪~~：手机在 Agent，桌面在 General → Replies。
2. ~~按宿主还是按账号~~：按宿主，和其它 builtin 开关一致。
3. `send_message` 工具发出的消息里出现 `ui` 块要不要渲染？倾向渲染，和最终回复同一套。
4. `Chart` 自绘还是引一个小库？P1 自绘 bar/line/area 三种，够用；以后要散点、饼图再评估。
5. 需不需要导出：把一块 UI 复制成 Markdown 表格或图片，方便贴到 PR 和 IM。可以放到 P1 之后。
