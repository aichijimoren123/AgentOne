# 右侧面板：标签页 + Files（只读）方案

状态：已实施（v0.5.0 之后）  
关联：`docs/plan/desk-gaps.md` D4（文件浏览与预览），本方案是它的第一步，先做项目级、只读。

## 1. 目标

1. 右侧面板顶部是**标签栏**：可同时开多个标签；每个标签 hover 时右侧出现 ×，点击关闭；关掉最后一个标签时收起面板。
2. 点击启动页的 **File** 后，标签栏出现 **Files** 标签，内容复刻截图：搜索框、New File、Recents。从中打开文件后显示文件内容（只读，不做编辑）。
3. 标签内容区右侧是**当前项目的文件树**，可隐藏，当前文件高亮。
4. 面板和聊天区之间可**拖拽调宽**。

不在本期：编辑/保存、新建文件/文件夹（按钮先置灰）、改动标记 `M`、聊天里的路径变链接、图片预览、文件监听。

## 2. 已确认的决定

| # | 问题 | 结论 |
| :- | :- | :- |
| 1 | 点文件在哪打开 | 像 Chrome：当前标签是 **Files 首页**时，就在当前标签打开，标签标题、图标变成文件名；当前标签已经是文件时，开新标签（见 §3.2） |
| 2 | 标签是否按项目分组 | **每个项目一套**。切到别的项目的对话就换一套；避免不同项目的同名文件、同名路径混在一个标签栏里 |
| 3 | 新建文件 | 显示但**置灰**。文件树标题栏三个按钮：**Refresh Explorer**（可用）、**New File**（置灰）、**New Folder**（置灰）；Files 首页的 New File 同样置灰 |
| 4 | `.env` 等敏感文件 | 默认**可以查看** |
| 5 | 面板宽度 | 最小宽度 `min(760px, 50vw)`，默认也是这个；支持拖拽调宽，用 shadcn 的 [Resizable](https://ui.shadcn.com/docs/components/base/resizable)（底层 `react-resizable-panels`） |

## 3. 交互细节（对照截图）

### 3.1 面板外框

```
┌ [📄 Files ×] [⚛ ProjectPicker.t ×] [+]                         [⤢] [▯] ┐  ← 标签栏 h-12
├ [←][→]  apps › web › src › components › ProjectPicker.tsx      [⋯][🔍][▯›] ┤  ← 工具栏
│                                          │ agent-desk        [⟳][🗋+][📁+] │  ← 树标题栏
│  主内容（Files 首页 / 文件查看器）           │ 📁 .claude                       │
│                                          │ 📂 apps                          │
│                                          ┆   ...   （文件树，可拖宽）          │
└──────────────────────────────────────────┴──────────────────────────────────┘
```

- **标签**：图标 + 名字（截断），激活态浅灰底；× 默认隐藏，hover / 激活 / 键盘聚焦时显示；中键也可关闭。标签多了横向滚动。
- **+**：新开一个 Files 首页标签，插在当前标签后面并激活。
- **⤢ 最大化**：面板占满聊天区，再点还原。
- **▯ 收起面板**：同 `⌘⌥B`。
- **关闭最后一个标签** → 收起面板；下次打开面板显示启动页（File / Terminal / Changes / Side Chat 四宫格）。

### 3.2 打开文件的规则（Chrome 式）

每个标签是一个能前进后退的页面，有自己的历史栈。

| 当前标签 | 在 Recents / 搜索结果 / 文件树里点文件 X |
| :- | :- |
| Files 首页 | **当前标签**跳到 X（压栈），标题和图标变成 X；← 可回到 Files 首页 |
| 文件页 | 这个项目已有标签开着 X → 切过去；否则**新开标签**打开 X，插在当前标签后面 |
| 任意 | ⌘/Ctrl+点击：总是新开标签（不切换焦点也可以后续再议） |

- 新开的文件标签历史只有 `[X]`，← 不可用。
- 标签标题跟着当前页面走：Files 首页显示 “Files”，文件页显示文件名。

### 3.3 工具栏

- 左：← →；文件页时显示面包屑 `apps › web › … › ProjectPicker.tsx`（根目录文件只显示文件名，如 `.env`），点目录段在文件树中展开并定位。
- 右：
  - **⋯** 菜单：复制路径、复制相对路径、重新载入文件。
  - **🔍**：当前是 Files 首页就聚焦搜索框；是文件页就在当前标签回到 Files 首页并聚焦（后续可改为页内查找）。
  - **▯›**：显示/隐藏文件树，状态存 localStorage。

### 3.4 Files 首页

- 搜索框 `Files, Folders...`：输入即按名字模糊匹配（服务端），结果替换 Recents 列表；↑↓ 选择、回车打开；选中文件夹则在树里展开定位。
- **New File**：置灰，tooltip “Editing is off for now”。
- **Recents**：本项目最近打开的文件（最多 10 个），文件名 + 灰色目录（根目录文件不显示目录）。

### 3.5 文件树

- **标题栏**：左边项目名（`agent-desk`），右边三个图标按钮，hover 出 tooltip：
  - **Refresh Explorer**：重新拉取所有已展开的目录，清掉服务端搜索缓存。
  - **New File** / **New Folder**：置灰，tooltip 后面加 “(editing is off)”。
- 按需加载：展开目录时才请求这一层。展开状态按项目保存。
- 排序：文件夹在前，文件在后；各自按名字排序，点开头的排前（`.claude .vscode apps data …`，`.env .env.example … AGENTS.md bun.lock`）。
- 显示隐藏文件，但不显示 `.git`。
- 被 `.gitignore` 忽略的条目（`node_modules`、`dist`、`data`、`.env`）文字变淡，仍可展开、可打开。
- 当前文件高亮（浅灰圆角底）；打开文件时自动展开它的各级父目录并滚动到可见。
- 键盘：↑↓ 移动，←→ 折叠/展开，回车打开。

### 3.6 文件查看器（只读）

- 行号 + shiki 高亮（复用 `lib/highlighter.tsx`，按文件名/扩展名选语言；补 `toml`、`ini`，`.env` 类用 `ini` 或 `bash`）。等宽字体，不折行，横向滚动。
- 大文件：> 1 MB 不返回内容，显示“文件太大，无法预览”；超过 ~3000 行只高亮前面一段，其余纯文本。
- 二进制：显示“二进制文件，无法预览”+ 大小。
- 文件被删了或读不到：显示原因 + “重新载入”按钮。
- 标签被激活时、智能体一轮结束时重新拉取内容（agent 改了文件能看到新内容）。
- 缩进参考线、页内查找放到后续。

### 3.7 文件图标

不加依赖，新增 `lib/file-icons.tsx`，约 15 种：TS / TSX(React) / JS / JSON / MD / `package.json`(npm) / `bun.lock`、`bunfig.toml`(bun) / `.gitignore` / Prettier / `.env*`(齿轮) / CSS / HTML / 图片 / 文件夹（开/合）/ 默认。lucide 图标 + 少量内联 SVG / 彩色文字徽标（如 `TS`）。

### 3.8 按项目分组

- 当前项目 = `activeSession?.projectId ?? newChatProject?.id`。
- 每个项目一套状态：标签（含各自历史）、当前标签、展开目录、Recents、文件树开关。切项目就换成那个项目的一套；那个项目没有标签时显示启动页。
- 存 localStorage，key 带上终端 id 和项目 id：`agent-desk.side-panel.<terminal|local>.<projectId>`，刷新后恢复。
- 面板宽度、文件树宽度、最大化是全局设置，不分项目。

### 3.9 拖拽调宽

用 shadcn Resizable（`bunx shadcn add resizable`，会装 `react-resizable-panels` v4，组件放在 `components/ui/resizable.tsx`）。

- **聊天区 ↔ 面板**（桌面端）：`AppShell` 里把 `<main>` 和 `<SidePanel>` 放进一个水平的 `ResizablePanelGroup`。
  - 面板：最小 `min(760px, 50vw)`、默认同最小值、最大为窗口去掉左侧栏后再留给聊天区 360px。
  - 聊天区：最小 360px。
  - 分隔线就是现在面板左边的那条边框线，hover / 拖动时加粗变色，双击恢复默认宽度。
  - 宽度存 localStorage（v4 的布局持久化或自己存）。
  - 窗口太窄、放不下“聊天 360px + 面板最小宽度”时，按最大化处理（面板占满），并提示可以收起。
- **最大化**：把聊天区那一栏折叠到 0，再点还原到原来的宽度。
- **文件查看器 ↔ 文件树**：同一个组件再套一层，树默认 260px，最小 180px，最大为面板宽度的 50%。
- 手机抽屉不用 Resizable（见 §3.10）。

> 实施时先确认 v4 的 `minSize` 能直接写 `"760px"` / 视口单位；不能的话在窗口尺寸变化时把 px 换算成百分比。

### 3.10 手机（窄屏抽屉）

面板是 90vw 抽屉，不能拖宽，放不下双栏：文件树默认隐藏，▯› 切换为“只看树”，选中文件后自动回到查看器。

## 4. 服务端接口

都挂在 `/api/projects/:id/...` 下，走 `node()` 后在 hub 上自动转发到对应终端，不用改 gateway。

```
GET /api/projects/:id/files?path=<相对目录>     列一层（path 为空表示项目根目录）
  → { path, entries: [{ name, kind: 'dir'|'file', size?, ignored }], truncated }

GET /api/projects/:id/file?path=<相对文件>      读文本
  → { path, size, content }                   文本
  → { path, size, binary: true }              二进制（前 8KB 含 \0）
  → { path, size, tooLarge: true }            > 1 MB

GET /api/projects/:id/files/search?q=<关键字>    按名字模糊匹配，最多 50 条
  → { results: [{ path, kind }] }

POST /api/projects/:id/files/refresh             清掉这个项目的搜索索引缓存（Refresh Explorer 用）
```

新建 `apps/server/src/projects/files.ts`（逻辑），在 `projects/routes.ts` 里加路由。

- **路径安全**：`path` 必须是相对路径；`realpath(workspace/path)` 后必须仍在 `realpath(workspace)` 之内（挡住 `..` 和符号链接逃逸），否则 400。`.git` 目录本身和里面的内容一律拒绝。
- **ignored 标记**：对这一层的条目跑一次 `git check-ignore --stdin`；不是 git 仓库则全为 false。
- **搜索索引**：git 仓库用 `git ls-files -co --exclude-standard`（再推出目录路径）；非 git 仓库自己遍历，跳过 `node_modules`、`.git`、`dist` 等，上限 50,000。按项目缓存 30 秒。匹配：文件名子序列匹配，按“文件名开头命中 > 连续命中 > 路径短”打分。
- 一层最多返回 2,000 条，超出 `truncated: true`。
- 权限：只读，不走 admin 确认（与 `/api/folders` 一致；已配对设备本来就能让 agent 读这些文件，`.env` 也一样）。

## 5. 前端结构

```
components/ui/resizable.tsx    shadcn add resizable 生成
components/side-panel/
  SidePanel.tsx          外框：标签栏 + 启动页 / 当前标签页（改造现有文件）
  PanelTabs.tsx          标签栏：标签、×、+、最大化、收起
  FilesTab.tsx           一个 Files 标签：工具栏 + 主内容 + 文件树（内层 Resizable）
  FilesHome.tsx          搜索框、New File、Recents、搜索结果
  FileViewer.tsx         行号 + 高亮，只读
  FileTree.tsx           树标题栏（Refresh / New File / New Folder）+ 按需加载的树
  Breadcrumbs.tsx
state/side-panel-store.ts  zustand：按项目的标签、历史、展开状态、Recents；全局宽度/最大化；持久化
lib/file-icons.tsx
api/endpoints.ts           listProjectFiles / readProjectFile / searchProjectFiles / refreshProjectFiles
types.ts                   FileEntry / FileContent / FileSearchResult
```

标签数据：

```ts
type PanelPage = { kind: 'files' } | { kind: 'file'; path: string }
type PanelTab = { id: string; tool: 'files'; history: PanelPage[]; index: number }
type ProjectPanelState = {
  tabs: PanelTab[]
  activeTabId: string | null
  expanded: string[] // 已展开的目录
  recents: string[]
  treeVisible: boolean
}
```

“打开文件”只有一个入口 `openFile(projectId, path, { newTab? })`，按 §3.2 的表决定当前标签跳转、切到已有标签还是新开。

Terminal / Changes / Side Chat 仍是 “coming soon”，但也改成标签形式打开，以后接入时只加 `tool` 类型。

`AppShell` 改动：`panelTool` 状态移进 store；桌面端用 `ResizablePanelGroup` 包住 `<main>` 和 `<SidePanel>`；关闭最后一个标签时调 `onCollapse`。

## 6. 实施中的调整

- **最大化不记忆**：刷新或关掉面板后恢复成普通宽度。实现上不用折叠聊天栏（`collapsible` 在窗口变窄时会被库自动折叠），而是把聊天栏最小宽度临时改成 0，再把面板拉到 100%。
- **面板最小宽度会让步**：`min(760px, 50vw)` 放不下时（窗口窄、左侧栏开着），最小宽度降到“可用宽度 − 聊天栏 360px”，至少 280px，保证聊天栏不被挤没。
- **最小宽度与默认宽度分开**（后续调整）：面板默认仍是 `min(760px, 50vw)`（双击分隔线回到它），但最小可拖到 320px；聊天栏最小 320px。两者的最小值加起来放不下时，聊天栏的最小值降到 0，面板仍能拖宽。
- **窄面板单栏显示**：Files 标签宽度不足 460px 时文件树和页面不再并排，像手机一样二选一；Changes 标签宽度不足 560px 时不显示右侧文件树，“Show files”按钮置灰。
- **面板和文件树都按像素保持宽度**（`groupResizeBehavior="preserve-pixel-size"`）：窗口变宽时多出来的空间给聊天栏 / 文件页，不按比例放大。
- **手机上文件树的开关单独记**（组件内状态，默认关），不影响桌面端按项目保存的开关。
- **存储**：所有项目的标签状态放在一个 localStorage key `agent-desk.side-panel.v1` 里（zustand `persist`），按 `终端 id:项目 id` 分组。

## 7. 实施步骤（每步一个提交，提交前 `bun run check`）

1. **服务端**：`files.ts` + 四个路由 + `files.test.ts`（列目录排序、隐藏 `.git`、ignored 标记、`..` 越界、符号链接逃逸、二进制、大文件、非 git 仓库搜索、搜索打分、刷新清缓存）。
2. **标签外框 + 调宽**：`shadcn add resizable`、store、PanelTabs；启动页 → 开标签、×、+、最后一个关闭即收起、最大化、聊天区 ↔ 面板拖宽并记住宽度。
3. **Files 首页 + 文件树**：搜索、Recents、New File 置灰、树标题栏三按钮、按需加载、ignored 变淡、图标、树宽可拖。
4. **文件查看器**：§3.2 打开规则、面包屑、前进后退、行号高亮、大文件/二进制/错误提示、激活和回合结束时刷新。
5. **打磨**：窄屏抽屉、键盘操作、空状态和错误状态（项目目录不存在、终端离线）。
