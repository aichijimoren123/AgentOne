# Changes 标签页方案

状态：已实施（v0.7.0 之后）  
关联：`docs/plan/side-panel-files.md`（右侧面板标签页）、`docs/plan/terminal.md`  
组件：[`@pierre/diffs`](https://diffs.com/docs)（`CodeView` / `MultiFileDiff`，Shiki 高亮，浅色主题）

## 1. 目标

1. 右侧面板的 **Changes** 标签页：上面一栏选择**看哪些改动**，显示分支名和改动行数；下面是**文件列表**，每行一个文件，点开就是这个文件的 diff。
2. 工具栏右侧：⋯ 菜单、查找、刷新、自动换行、忽略空白、Unified / Split 切换、**Show files / Hide files**。
3. **Show files** 从右边滑出**变更文件树**：按目录分组，可以过滤，点文件就滚到它的 diff。
4. 对话里，agent 每一轮改了文件，回复结尾就加一张 **files changed** 卡片：点 **Review** 打开 Changes 并显示这一轮；点某个文件就跳到这一轮里的那个文件。

本期**只看不改**：不做接受/撤销、暂存、提交，也不做逐行评论。

## 2. 已确认的决定

| # | 问题 | 结论 |
| :- | :- | :- |
| 1 | 数据从哪来 | **只用 git 未提交的改动**，不存快照。“某一轮”的改动 = 这一轮里 agent 用 `edit` / `write` 写过的文件 ∩ 现在还没提交的改动 |
| 2 | 下拉里的选项 | **Last Turn**（最近一轮）、**更早某一轮**、**Uncommitted**；同一套 git 逻辑顺带支持 **Unstaged**、**Staged**、**Branch**（和截图一致） |
| 3 | 范围 | 只读。接受/撤销放到下一版 |

“用未提交改动算某一轮”的含义（如实写在界面上）：
- 对话卡片只列这一轮写过的文件名，打开会话时不查 git、也不标 committed / 未提交。点 Review 或文件名才打开 Changes，那时才跑 git、看 diff。
- 某一轮改过的文件**提交之后**，Changes 里就不再有它的 diff（面板仍可能说明已经提交）。卡片上的文件名还在。
- 同一个文件被几轮先后改过，每一轮看到的都是它**现在**和 HEAD 的完整差异，不只是这一轮那几行。
- agent 用 `bash` 改的文件（`rm`、脚本生成）不算进某一轮，但会出现在 Uncommitted 里。
- 项目外的文件（比如 `~/.cursor/...`）git 管不到：卡片上列出来、标 “outside project”，Changes 里没有 diff。

## 3. 界面

### 3.1 改动栏（标签栏下面那一栏）

```
[Uncommitted ⌄] +4,803 −273  [⎇ feat/albert-channel-page-ui → origin/master]      [⋯][🔍][⟳][↵][␣][▥] │ [▤]
```

- **模式下拉**：`Last Turn` ／ `Turns ›`（子菜单：这个对话里改过文件的每一轮，显示那一轮的提问开头）／ 分隔线 ／ `Uncommitted` `Unstaged` `Staged` ／ 分隔线 ／ `Branch`。当前项打勾。
- **+n −n**：当前模式下的总行数。
- **分支**：当前分支名；Branch 模式下显示 `当前分支 → 对比基准`（上游分支，没有就用 `origin/HEAD`、`main`、`master`）。不是 git 仓库时整栏只显示一句说明。
- 右侧按钮（都有 tooltip）：
  - **⋯**：Layout（Unified / Split 子菜单）、Ignore Whitespace、Word Wrap 开关；Expand All / Collapse All；Find in Changes ⌘F；Refresh Changes ⌘R。
  - 快捷按钮：查找、刷新、自动换行、忽略空白、Unified/Split。
  - **Show files / Hide files**：右边的文件树，状态记在浏览器里。
- 显示设置（Layout、Ignore Whitespace、Word Wrap、文件树开关）存 localStorage，所有项目共用。

### 3.2 文件列表

- 每行：文件图标、`目录/`（灰色）+ **文件名**、`+n −n`、状态（Created 绿 / Deleted 红 / Renamed 灰；修改不标）、👁 在 Files 标签页打开、⋯（Copy Path / Copy Relative Path）。
- 默认全部折叠，看起来是一个列表；点一行展开或收起它的 diff。文件不超过 3 个时默认展开。
- diff 用 `@pierre/diffs` 渲染，浅色主题、行号、语法高亮；只渲染屏幕上可见的部分。
- 二进制文件、超过 1 MiB 的文件：只显示一行说明，不显示内容。

### 3.3 文件树（Show files）

- 顶部 `Filter files…` 输入框，按路径过滤。
- 根节点 `Changed files`，下面按目录逐层分组；只有一个子目录的目录不合并（和截图一致）。
- 文件名按状态着色：新增绿、修改蓝、删除红；后面是 `+n −n`。
- 点文件：在左边展开它，并滚到它那里。当前看的文件高亮。

### 3.4 对话里的 files changed 卡片

- 某一轮里 agent 用 `edit` / `write` 改过文件，就在这一轮**最后一条回复的下面**加卡片。
- `N files changed` …… `Review`；每个文件一行：图标、文件名（hover 显示完整路径）。没有行数，也没有 committed / outside 标记。超过 4 个折叠成 `⋯ Show N more`。
- 点 **Review**：打开右侧面板，切到（没有就新开）Changes 标签页，模式设为**这一轮**。
- 点文件：同上，再展开这个文件并滚过去。
- 正在进行的那一轮不显示卡片，结束后才出现。

## 4. 服务端接口

都在已配对设备的登录校验之后。通过 hub 访问时照常转发。

| 接口 | 说明 |
| :- | :- |
| `GET /api/projects/:id/changes?mode=&session=&turn=` | 文件列表和总数。`mode`：`uncommitted` `unstaged` `staged` `branch` `turn`；`turn` 模式要带 `session` 和 `turn`（用户消息 id，或 `last`） |
| `GET /api/projects/:id/changes/patch?mode=&session=&turn=&ignoreWhitespace=1` | 同一范围的 unified diff 文本（`git diff`，未跟踪文件算新增），前端用 `parsePatchFiles` 解析后交给 `CodeView`。超过 8 MiB 在文件边界截断并标 `truncated` |
| `GET /api/projects/:id/changes/file?mode=&path=&oldPath=` | 一个文件改动前后的完整内容：`{ oldFile, newFile }`，展开未改动的上下文时按需读取（`loadDiffFiles`）；二进制或太大时只给标记 |
| `GET /api/sessions/:id/turn-changes` | 这个对话里每一轮写过的文件名（终端 SQLite 的 `turn_changes`），给卡片和 Turns 子菜单。不跑 git |

返回的文件项：`{ path, oldPath?, status: 'added'|'modified'|'deleted'|'renamed', additions, deletions, binary }`。

### 4.1 git 命令

| 模式 | 改动前 | 改动后 | 命令 |
| :- | :- | :- | :- |
| uncommitted | `HEAD` | 工作区 | `git diff -M HEAD` + 未跟踪文件 |
| unstaged | 暂存区 | 工作区 | `git diff -M` + 未跟踪文件 |
| staged | `HEAD` | 暂存区 | `git diff -M --cached` |
| branch | `merge-base HEAD <基准>` | 工作区 | `git diff -M <merge-base>` + 未跟踪文件 |
| turn | `HEAD` | 工作区 | uncommitted 的结果只留这一轮写过的路径 |

- 行数用 `--numstat -z`，状态用 `--name-status -z`；未跟踪文件用 `git ls-files --others --exclude-standard -z`，行数按文件行数算（超过 1 MiB 不数）。
- 还没有提交的新仓库：`HEAD` 换成空树。
- 文件内容：改动前用 `git show <ref>:<path>`（暂存区是 `:<path>`），改动后读工作区（staged 模式读暂存区）。
- 最多 2000 个文件，超出就截断并标 `truncated`。每条 git 命令有超时。

## 5. 什么时候刷新

- 打开标签页、切换模式、点刷新（⌘R）。
- agent 一轮结束（全局 `session` 事件状态变成 settled）时，自动刷新当前项目的 Changes 和卡片。
- 浏览器窗口重新获得焦点时。

## 6. 测试

- 服务端：临时 git 仓库里造出新增、修改、删除、重命名、未跟踪、暂存/未暂存、二进制、分支分叉，检查每种模式的文件、状态、行数和文件内容；非 git 项目；新仓库还没有 HEAD；“某一轮”的路径筛选（绝对路径、相对路径、项目外路径）；路径不能逃出项目目录。
- 前端：类型检查、lint；在浏览器里实际看一遍。
