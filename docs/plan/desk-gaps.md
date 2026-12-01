# Desk 能力补齐计划

状态：草案，待评审（2026-11-13）。参考 [Lody 文档](https://lody.ai/docs/)（约 40 页），对照 Desk 当前代码（`apps/server/src`、`apps/web/src`），基于 pi `@earendil-works/pi-coding-agent` 1.5.1。

> 2026-12-01：D1–D21 的进度核对和新的排期见 `docs/plan/lody-gap.md`。其中 D1 关于 pi “没有清空队列 API” 的判断已过时（`clearQueue()` 存在）。

## 0. 范围和原则

Desk 的定位是**在自己电脑上跑 pi，用手机或浏览器驱动编码代理**。本文只补这条线上缺的能力。

**不在本文范围**

- Lody 的团队、端到端加密、多台机器中继、GitHub App、ACP 多运行时：不符合“本机单人、基于 pi”的定位。
- 定时、webhook、主动唤醒：归 Bots，见 `docs/plan/bot-model.md` §8。
- 插件、MCP、模型配置：见 `docs/plan/plugins-and-models.md`。

**原则**

1. **先用 pi 现成的 API。** steer/followUp、思考级别、上下文用量、会话分叉、会话列表，pi SDK 都已经提供，Desk 只负责接到界面上。
2. **手机优先。** 每项能力都要在 390px 宽的屏幕上能用，桌面上再多给一栏。
3. **危险操作走 admin 确认。** 凡是等于“在这台电脑上执行任意命令”或“把本机端口开放给别的设备”的能力（终端、预览代理），从非本机设备发起时，都要通过现有的 `admin.ts` 一次性确认码。
4. **与 Bots 的边界照 `bot-model.md` §1 执行。** 本文新增的代码都在 Desk 一侧。两边都要用的界面组件（提问卡片、文件预览）放到 `components/render/`。
5. **测试只增不减。** 按 `AGENTS.md` 执行：不删除、不跳过任何现有测试，每项能力都要补测试。

## 1. 总览

| 编号 | 能力 | 优先级 | 工作量 | 依赖 |
|---|---|---|---|---|
| D1 | 工作中途插话（steer / followUp） | P0 | 小 | — |
| D2 | 完成、待审批、出错时推送；手机 https 和 PWA | P0 | 中 | — |
| D3 | 每轮改动汇总和 diff；会话 Changes 列表 | P0 | 大 | — |
| D4 | 文件面板：浏览、预览、快速打开 | P0 | 中 | D3 用来高亮改过的文件 |
| D5 | worktree 隔离 | P0 | 大 | D3 |
| D6 | 会话管理：归档、置顶、分叉、侧问、复制 | P1 | 中 | 分叉的“新 worktree”选项依赖 D5 |
| D7 | @ 引用：文件、对话、技能 | P1 | 中 | D4 的文件索引 |
| D8 | 任意文件附件 | P1 | 小 | — |
| D9 | 代理发回图片和文件 | P1 | 小 | D8 |
| D10 | 思考级别选择 | P1 | 小 | — |
| D11 | 上下文和用量统计 | P1 | 中 | — |
| D12 | 会话内搜索、命令面板 | P1 | 中 | — |
| D13 | dev server 预览 | P1 | 大 | D2 的 https 方案 |
| D14 | 提问卡片（ask_user） | P1 | 中 | — |
| D15 | 导入 pi 命令行的历史会话 | P1 | 中 | — |
| D16 | 内嵌终端 | P2 | 大 | — |
| D17 | diff 行内评论，发给代理 | P2 | 中 | D3 |
| D18 | GitHub：PR、CI、Issue 引用（用本机 `gh`） | P2 | 大 | D5 |
| D19 | 预设：模型、思考级别、权限、指令 | P2 | 小 | D10 |
| D20 | 空闲会话回收和资源页 | P2 | 小 | — |
| D21 | 在编辑器中打开、自定义快捷键 | P2 | 小 | D12 |

实施分 5 个里程碑，见 §5。

---

## 2. P0

### D1 工作中途插话

**现状**：代理在工作时再发消息，`agent.ts:582` 返回 409“还在工作”。

**做法**

- `POST /api/sessions/:id/messages` 增加 `mode?: 'steer' | 'followUp'`。空闲时忽略这个参数，照常 `prompt()`；工作中则调用 `session.steer(text, images)` 或 `session.followUp(text, images)`。
- 用户行立即写入 `messages`，状态为 `pending`，带 `queued: 'steer' | 'followUp'`。pi 把消息真正送进上下文时（`message_start` 里出现这条用户消息），改成 `complete`，并按实际位置重排到对应的 `display_order`。
- 正在等审批时也允许 steer，消息会在这次工具调用结束后送进去。
- **界面**：
  - 工作中输入框的发送按钮默认是“插话”，长按（或点下拉）可以选“排队”。
  - 排队中的消息以浅色显示在对话末尾，带“将在本轮结束后发送”。
  - 停止按钮保留。
- 这一版不做“撤回已排队消息”，因为 pi 1.5.1 没有公开清空队列的 API。等 pi 提供后再加。

**测试**：在 `app.test.ts` 里用 faux provider 构造“工作中发 steer / followUp”的场景，断言消息顺序、状态变化和 SSE 事件。

### D2 推送和手机访问

**现状**：Web Push 的发送通道（`push.ts`、`sw.js`、设置开关）已经有了，但只在唤醒时触发，而唤醒要移到 Bots。手机在局域网里用 http 访问时，浏览器不允许订阅推送；也没有 PWA manifest。

**推送触发**

- 新建 `apps/server/src/notify.ts`，订阅 Desk 自己的事件，三种情况发推送：
  - **一轮结束**：会话从 working 变成 settled，并且这一轮不是被用户停止的。正文是最后一条回复的前 120 字。
  - **等待审批**：出现 `pending` 的工具调用。正文是“想运行：`<命令前 80 字>`”或“想修改：`<路径>`”。
  - **出错**：一轮以模型错误结束。
- 同一个会话的推送用 `tag: session:<id>` 合并，新的一条覆盖旧的。
- 有聚焦的 Desk 标签页时不弹通知，这一点 `sw.js` 已经实现。
- Settings → Notifications 增加三个开关，对应上面三种，默认都开，存进 `desk_settings`。
- `PushMessage` 的 `sessionId` 改成通用的 `url`（与 Bots 共用，见 `bot-model.md` §1.1），点击通知打开 `/#…` 定位到对应会话。
- 推送通道和设备订阅仍然两边共用。Bots 的唤醒推送和这里的推送互不影响。

**https**

- 服务端支持 `AGENT_DESK_TLS_CERT` / `AGENT_DESK_TLS_KEY` 两个环境变量。设置后，Vite 开发服务器和生产静态服务都走 https。
- README 新增“在手机上使用”一节，给三种做法：
  1. 用 `mkcert` 生成局域网证书，把根证书装到手机上。
  2. 用 `tailscale serve`。
  3. 用任意内网穿透，前提是穿透服务能转发 `X-Forwarded-For`，否则本机判断会失效。这一点要写清楚。
- 启动时如果检测到没有配置 https，终端里打印一行提示：“手机通过局域网 http 访问时无法使用通知”。

**PWA**

- 增加 `manifest.webmanifest`（名称、图标、`display: standalone`、主题色）和 192/512 图标，`index.html` 里引用。
- iOS 只有“添加到主屏幕”后才能收 Web Push，在设置页的通知分组里提示这一点。

**测试**：`notify.ts` 用假的 pusher 测三种触发、合并 tag、开关关闭时不发。

### D3 每轮改动汇总和 diff

**现状**：只有 `edit` 工具调用里带一段 diff（`ToolTrace.tsx`）。`bash` 改的文件看不到，也没有整轮或整个会话的汇总。

**快照**：在 git 仓库里，一轮开始和结束时各做一次工作区快照，不碰用户的暂存区和工作区：

```sh
GIT_INDEX_FILE=<data>/git-index/<sessionId> git add -A        # 用临时索引，遵守 .gitignore
GIT_INDEX_FILE=<data>/git-index/<sessionId> git write-tree     # 得到 tree 哈希
```

- 两个 tree 存进新表 `turn_snapshots(session_id, turn_id, before_tree, after_tree, created_at)`。为了不被 `git gc` 回收，同时写一个引用：`refs/agent-desk/<sessionId>/<turnId>`。删除会话时把这个前缀下的引用一起删掉。
- `git diff --numstat <before> <after>` 得到每个文件的增删行数；`git diff <before> <after> -- <path>` 得到单个文件的 diff。
- 限制：
  - 快照超过 5 秒或未跟踪文件超过 20,000 个时放弃快照，这一轮显示“改动太多，无法统计”。
  - 单个 diff 超过 1 MB 时只给统计数字。
- **不是 git 仓库时**：退化为只统计 `edit` / `write` 工具改过的文件。在 `tool_call` 处理器里先读一份修改前的内容（最多 1 MB），工具执行完再读修改后的内容，用 `diff` 库生成。`bash` 改的文件统计不到，界面上注明“这个目录不是 git 仓库，命令改动的文件不会出现在这里”。

**“一轮”怎么界定**：从用户发出消息（或 steer 进入）到会话 settled 为一轮，turn_id 就是这条用户消息的 id。

**接口**

```text
GET /api/sessions/:id/turns/:turnId/changes        文件列表 + 增删行数
GET /api/sessions/:id/turns/:turnId/diff?path=     单个文件的 unified diff
GET /api/sessions/:id/changes                      整个会话：第一轮 before 到最后一轮 after
GET /api/sessions/:id/diff?path=
```

**界面**

- 每轮最后一条回复下面显示“改了 4 个文件 +38 −215”，可以展开文件列表，点一个文件打开 diff。
- diff 视图：
  - 桌面在右侧面板，手机全屏推入。
  - 默认折叠没改的行，可以展开。
  - 复用现有的 `code-block.tsx` 增删着色。
- 右侧面板的 **Changes** 标签显示整个会话的累计改动。
- 新事件 `turn_changes` 通过 SSE 推送，一轮结束后立刻出现，不用刷新。

**测试**：在临时 git 仓库里测：改已跟踪文件、新建未跟踪文件、`.gitignore` 里的文件不计入、删除文件、二进制文件；非 git 目录的退化路径；超限时的降级。

### D4 文件面板

**接口**（所有路径先用 `realpath` 解析，必须落在会话的工作目录内，越界一律 403；符号链接指向目录外的也拒绝）

```text
GET /api/sessions/:id/files?dir=           列一个目录：名字、类型、大小、是否改过（来自 D3）
GET /api/sessions/:id/files/index          全部文件路径（快速打开和 @ 引用用）
GET /api/sessions/:id/file?path=           文本内容（≤ 1 MB）；二进制只返回元信息；图片返回原始字节
GET /api/projects/:id/files…               同上，不需要会话（新对话前浏览项目）
```

- git 仓库里用 `git ls-files -co --exclude-standard` 得到文件列表；不是 git 仓库时自己遍历目录，跳过 `node_modules`、`.git` 等常见目录，最多 50,000 个文件。
- 索引按会话缓存 30 秒，每轮结束后失效。

**界面**

- 右侧面板的 **Files** 标签显示文件树，改过的文件带 `M` 标记。
- 文件预览用现有的 `use-highlighted-code` 做语法高亮，长行自动折行。Markdown 文件可以在源码和渲染之间切换。
- 快速打开：在面板里，或在命令面板（D12）里按文件名模糊匹配。
- 聊天里的文件路径（行内代码或代码块的文件名）如果能在索引里找到，就变成可点链接，点了打开预览。
- 这一版只读，不做在线编辑。

**测试**：路径越界、符号链接逃逸、大文件、二进制文件、`.gitignore` 过滤。

### D5 worktree 隔离

**现状**：同一个项目的所有会话共用 `workspace_path`，同时开两个会话就会互相覆盖改动。

**做法**

- 新建对话时，输入框的项目选择器旁边多一个开关“**独立工作区**”。项目是 git 仓库时可用，默认值按项目设置，初始为关。
- 打开时：

  ```sh
  git -C <repo> worktree add -b desk/<sessionId前8位> <data>/worktrees/<projectId>/<sessionId> <基准分支或 HEAD>
  ```

  然后在 worktree 里运行项目的初始化脚本，日志写进对话里一条可折叠的 event 行。
- 会话的 cwd 就是 worktree 路径，pi session 在这个 cwd 下创建。
- **数据**：
  - `sessions` 增加 `worktree_path`、`branch`、`base_ref`。
  - `projects` 增加 `setup_script`、`cleanup_script`、`isolate_by_default`。
- **脚本**：在 Settings → Projects 里编辑，在 worktree 目录里执行，提供环境变量 `AGENT_DESK_SESSION_ID`、`AGENT_DESK_WORKTREE_PATH`、`AGENT_DESK_BRANCH`、`AGENT_DESK_SCRIPT_PHASE`。编辑脚本算管理操作，从其他设备发起要 admin 确认。
- **归档会话时**（D6）：
  1. 运行清理脚本（失败不阻止后续步骤）。
  2. 工作区有未提交改动的话，在分支上提交一次备份，提交说明为 `agent-desk: backup before archive`。
  3. 删除 worktree 目录（`git worktree remove --force`）。分支和提交都保留。
- **恢复会话时**：`git worktree add <原路径> <分支>`，再跑一次初始化脚本。被 `.gitignore` 忽略的文件（比如 `.env`）不会恢复，界面上提示用户。
- **删除会话时**：worktree 还在的话，按归档的规则先备份再删目录；分支保留。删分支要用户手动操作，界面上给出命令。
- **界面**：
  - 侧栏会话项显示分支名。
  - 会话菜单里有“复制分支名”。
  - 对话标题栏显示“独立工作区 · desk/1a2b3c4d”。

**测试**：在临时仓库里走完 创建 → 改文件 → 归档（备份提交存在、目录已删除）→ 恢复（目录和提交都回来了）→ 删除 的全流程；初始化脚本失败时会话仍然可用并给出提示；不是 git 仓库时开关不可用。

---

## 3. P1

### D6 会话管理

- **归档 / 恢复**：
  - `sessions` 增加 `archived_at`，侧栏默认不显示已归档的会话；底部有“已归档”入口，可以搜索、恢复、彻底删除。
  - 有 worktree 的会话，按 D5 的规则处理。
  - 现在的“删除”改为只能在已归档列表里操作，减少误删。
- **置顶**：`sessions` 增加 `pinned_at`，置顶的会话排在各分组最前面。
- **分叉**：
  - 每条已完成的回复下面有“从这里分叉”。
  - 服务端用 pi 的 `SessionManager.createBranchedSession(entryId)` 生成新的 session 文件，新建一条 Desk 会话指向它，并把这条回复之前的 `messages` 和 `display_sources` 行复制过去，id 重新生成。
  - 新会话的标题是“原标题（分叉）”。
  - 有 D5 时可以选“当前工作区”（共用目录）或“新 worktree”（从当前 HEAD 新建分支）。
- **侧问**：
  - 在右侧面板里开一个分叉对话，不出现在侧栏，用 `sessions.parent_id` 关联到主会话。
  - 侧问只开放只读工具（read/grep/find/ls），不会和主任务抢着改文件。
  - 可以同时开多个，关掉就归档。
- **复制**：每条消息下面有复制按钮；会话菜单里有“复制为 Markdown”“复制工作目录路径”“复制分支名”。都在前端完成。

### D7 @ 引用

- 在输入框里输入 `@` 弹出菜单，分三组：
  - **文件**：数据来自 D4 的索引，模糊匹配路径。插入后显示为 `@src/app.ts` 胶囊；发送时转成“`<完整路径>`”写进正文。
  - **对话**：其他会话，按标题搜索。发送时附上一段说明：“用户引用了对话 `<标题>`（id: …），需要时用 `read_chat` 读取”。新增一个只读工具 `read_chat({ id, query?, limit? })`，返回那个会话的消息文本（不含工具输出），最多 20,000 字。
  - **技能**：等同于现有的 `/skill:name`，另外支持 `$name` 快捷输入。
- 键盘操作和现有斜杠菜单一致：方向键选择，Enter / Tab 确认，Esc 关闭。

### D8 任意文件附件

- 输入框的“+”菜单增加“上传文件”，也支持拖入。每条消息最多 8 个文件，单个文件不超过 50 MB。图片仍走原来的路径。
- 文件存在 `data/attachments/` 里。发送时复制到工作目录的 `.agent-desk/attachments/<id>/<原文件名>`，并在消息正文末尾附上“附件：`<路径>`”。文件内容不直接塞进提示词。
- 第一次在某个 git 仓库里写入附件时，把 `.agent-desk/` 加进 `.git/info/exclude`，避免附件被提交。
- 对话里显示为附件卡片：文本文件可以预览，其他类型提供下载。

### D9 代理发回图片和文件

- **图片**：工具结果里如果有图片内容（pi 的 `read` 读图片文件时就会返回图片），在 ToolTrace 里直接显示缩略图，点击看大图，手机上可以长按保存。
- 新增工具 `share_file({ path, caption? })`：把工作目录里的文件复制到附件存储，在对话里显示成附件卡片（图片直接显示）。不需要审批，只能分享工作目录里的文件。
- 在系统提示里加一句：用户要截图或文件时，用 `share_file` 发回来。

### D10 思考级别

- 模型选择器里，支持推理的模型多一行“思考”选项，可选值来自 `session.getAvailableThinkingLevels()`；还没有会话时，按模型的 `reasoning` 标志给出 pi 默认的级别列表。
- 选择记在会话上（`sessions.thinking_level`）。每轮开始前调用 `session.setThinkingLevel()`。
- 新会话的默认值在 Settings → Models 里设置，写进 pi 的 `defaultThinkingLevel`，和命令行共用。

### D11 上下文和用量

- `message_end` 时把助手消息的 `usage`（输入、输出、缓存读写 token、费用）写进新列 `messages.usage`。
- 每轮最后一条回复的脚注显示“上下文 34% · 本轮 $0.02”。上下文占用来自 `getContextUsage()`，超过 80% 时变成琥珀色，并提示可以用 `/compact`。
- Settings → Usage 新增一页：按天、按模型、按项目统计 token 和费用，支持最近 24 小时、7 天、30 天、全部。数据来自 `messages.usage`。旧会话可以手动“从 pi 记录回填”：读 session 文件里每条助手消息的 usage。

### D12 搜索和命令面板

- **命令面板**（Cmd/Ctrl+K）：可以找会话（标题、项目、分支）、找文件（D4）和执行命令（新对话、打开设置、切换右侧面板、归档当前会话等），每条命令旁边显示快捷键。侧栏现有的搜索按钮也打开它。
- **会话内搜索**（Cmd/Ctrl+F，会话菜单里也有“在对话中查找”）：
  - 在前端搜已加载的消息文本，包括用户消息、回复和思考，不搜工具输出。
  - 高亮所有匹配，显示“3 / 12”；Enter 跳到下一个，Shift+Enter 跳到上一个；命中内容在折叠区里的话自动展开。
  - Esc 按一次清空，按两次关闭。

### D13 dev server 预览

- 新增工具 `open_preview({ port, path? })`：代理启动 dev server 后调用它，对话里出现一张“预览”卡片。用户也可以在会话菜单里手动输入端口。
- **代理方式**：服务端为每个预览单独开一个监听端口（从 3100 起分配），把根路径整体反向代理到 `127.0.0.1:<port>`，包括 WebSocket（HMR 要用）。
  - 用独立端口而不是子路径，是因为大多数前端项目写的是绝对路径，放到子路径下会失效。
  - 浏览器的 cookie 不区分端口，所以配对 cookie 在预览端口上同样有效，没配对的设备访问会被拒绝。
- **安全**：
  - 只能代理到本机 `127.0.0.1` 的端口。
  - 从非本机设备打开预览，要走 admin 确认。
  - 预览可以在卡片上关闭；会话归档时自动关闭。
- **界面**：
  - 预览在右侧面板里用 iframe 显示，桌面 / 平板 / 手机三种视口可选，可以横竖切换。
  - 提供“在新标签页打开”和“复制地址”。
  - 有些页面禁止被嵌入，这时提示用新标签页打开。
- 页面批注（点击元素写意见发给代理）放到 P2。

### D14 提问卡片

- 新增工具 `ask_user({ questions: [{ id, question, options?, multiple?, allowCustom? }] })`。
- 等待用户回答的方式和审批一样：工具执行挂起，会话状态显示“等你回答”，同时触发 D2 的推送。
- 卡片支持单选、多选和自由填写。提交后，答案作为工具结果返回，例如 `{"q1": ["选项A"], "q2": "自由文本"}`。
- 用户不回答直接发新消息，视为跳过，工具返回“用户没有回答，改为发了新消息”。
- 卡片组件放在 `components/render/AskCard.tsx`，Bots 以后可以直接复用。服务端工具两边各自实现。

### D15 导入 pi 命令行的历史会话

- Desk 和 `pi` 命令行共用 `~/.pi/agent`，但会话文件分开存：Desk 的在 `data/pi-sessions/`，命令行的在 pi 的默认目录。
- 项目详情里列出 `SessionManager.list(<项目目录>)` 找到的命令行会话，显示标题、时间和消息数。
- **导入**：用 `SessionManager.forkFrom()` 复制一份到 Desk 的目录（原文件不动），再从 entries 重建 Desk 的显示消息。助手消息用 `shared/projection.ts` 的 `sourceSnapshot` / `displayItems` 生成，和实时对话的投影走同一套逻辑。
- 导入后是一个普通的 Desk 会话，标题后面标“来自 pi”。之后两边各聊各的，不做双向同步。

---

## 4. P2（只列方向，做之前单独补设计）

- **D16 内嵌终端**：在会话目录里开 PTY，前端用 xterm.js。Bun 没有原生 PTY，要评估 `node-pty` 或 `script` 命令。从非本机设备打开终端必须走 admin 确认，会话归档时关闭。
- **D17 diff 行内评论**：在 D3 的 diff 里给某一行写评论，支持多条讨论、标记已解决，可以“发给代理”，以“`<文件>:<行>` 的评论：…”的形式插入输入框。
- **D18 GitHub**：用本机的 `gh` 命令行，前提是它已经登录。包括：从会话创建 PR（标题和正文由代理生成）、标题栏显示 PR 和 CI 状态、`@` 引用 Issue 或 PR、PR 合并后自动归档会话。
- **D19 预设**：把模型、思考级别、权限和默认指令存成一个命名预设，在输入框里一键选择。
- **D20 空闲会话回收**：现在 `lives` 只在删除会话时才清理，打开过的会话会一直占着内存。改成空闲 30 分钟后释放，下次发消息时重新打开。Settings → Devices 显示 Desk 进程的 CPU、内存占用和当前活着的会话数，可以手动释放某个会话。
- **D21 其他**：在 VS Code / Zed 中打开当前工作目录（只在本机浏览器里显示这个按钮）；Settings → Keyboard 自定义快捷键，存在浏览器本地。

---

## 5. 实施顺序

每一项单独提交，并补测试；涉及界面的要用浏览器实际看过，手机宽度也要看。每次提交前跑 `bun test` 和 `bun run typecheck`，全部通过，测试用例数不少于上一次（`AGENTS.md`）。

| 里程碑 | 内容 | 目标 |
|---|---|---|
| M1 快速见效 | D1 插话、D10 思考级别、D6 的置顶和复制、D2 的推送触发 | 一周内能用上的改进，都是小改动 |
| M2 看得见改动 | D2 的 https 和 PWA、D3 每轮 diff、D4 文件面板 | 在手机上能审阅代理改了什么 |
| M3 并行工作 | D5 worktree、D6 的归档 / 恢复 / 分叉 / 侧问 | 同一个项目可以安全地同时开多个会话 |
| M4 输入和输出 | D7 @ 引用、D8 附件、D9 发回文件、D11 用量、D12 搜索和命令面板 | 日常使用顺手 |
| M5 高级能力 | D13 预览、D14 提问卡片、D15 导入命令行会话 | 补齐与 Lody 的主要差距 |

P2 的各项在 M5 之后按需排期。

## 6. 数据变更汇总

全部是新增表或新增列（照现有 `migrateDisplayProjection` 的做法增量迁移），不删任何表和数据。

| 表 | 变更 | 来自 |
|---|---|---|
| `messages` | `queued`、`usage` | D1、D11 |
| `sessions` | `worktree_path`、`branch`、`base_ref`、`archived_at`、`pinned_at`、`parent_id`、`thinking_level` | D5、D6、D10 |
| `projects` | `setup_script`、`cleanup_script`、`isolate_by_default` | D5 |
| `turn_snapshots` | 新表 | D3 |
| `previews` | 新表：`session_id`、`target_port`、`listen_port`、`created_at`、`closed_at` | D13 |
| `desk_settings` | 通知开关 | D2 |

## 7. 待决问题

- **Q1** D3 的快照会在用户仓库里留下 `refs/agent-desk/*` 引用和 git 对象。能接受吗？另一种做法是把对象写进 Desk 自己的一个裸仓库（`git --git-dir=<data>/snapshots.git --work-tree=<cwd>`），对用户仓库完全无痕，但每轮要多拷贝一次对象，大仓库会慢。建议先用引用的方式，把“完全无痕”做成设置项。
- **Q2** D5 的 worktree 放在 `data/worktrees/`，还是放在仓库旁边（比如 `<repo>/../.agent-desk-worktrees/`）？放在 `data/` 里更好管理，但编辑器和终端打开路径不直观。建议放 `data/`，并提供“复制路径”和“在编辑器中打开”。
- **Q3** D13 每个预览开一个端口，需要在防火墙或 Tailscale 上额外放行一段端口。如果用户只能开放一个端口，要不要退回到子路径代理（部分项目会失效）？
- **Q4** D14 提问卡片和 D1 插话同时出现时：卡片还在等回答，用户直接发了消息，应该当成对卡片的回答，还是跳过卡片？本文暂定为跳过，再把这条消息作为 steer 送进去。
