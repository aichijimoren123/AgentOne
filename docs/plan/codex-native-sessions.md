# Codex 原生会话：从工作空间打开，回到同一个 thread

状态：M0 本地协议已验证，真实账号隔离和桌面客户端仍待验证；M1 只读实现已接入隔离测试环境，正式环境默认关闭。基线：[现有运行时](codex-runtime.md)，Codex CLI 0.179.0，`app-server generate-ts --experimental`。

## 用户看到什么

进入已添加的工作空间，当前电脑、当前 Codex 账号在这个目录里的原生会话，与 Default 和 AgentOne 创建的 Codex 会话一起按现有规则排序、分组、搜索。点开看最近的消息，上滑读更早的。确认能安全写入时，在原 thread 续聊，不重新发送历史。无需导入或创建副本。

列表顶部只显示工作空间名和匹配数量，不依赖 Agent 分类触发发现。右上角 Customize 以后可以放筛选，但本次不加。铅笔沿用上次选择的 Agent，与正在浏览的会话无关。已有会话不能改运行时。

## 0. 协议验证（2027-01-02，macOS）

运行 `bun scripts/codex-probe.ts`，或追加另一个 Codex 可执行文件的绝对路径作为写入端。需要本机 Codex 和 Bun，不需要登录。脚本复用平台的 stdio 连接器，进程仅继承 PATH，HOME、CODEX_HOME 和工作区都在临时目录，模型为本地 Responses 测试服务，所有审批均拒绝。CI 用 `fixtures/fake-codex.ts --native` 回放简化的只读样本。以下“补测”为脚本以外的独立实验。

**可重复的结果**

- 同版本 0.179.0 和 VS Code 扩展附带的 0.164.0-alpha.11.1 写入 → 0.179.0 读取都能发现会话。索引与普通列表在测试目录返回同一 ID，查父目录不匹配。这里测的是扩展的二进制，不是操作 VS Code 界面。`codex exec` 会话需显式包含 `exec`，默认交互列表没有它；显式查到后可以在原 thread 续聊。
- **账号门槛还没通过。** 自定义本地 provider 下 `account/read` 的 account 和 userId 都是 null，`currentAccountOnly: true` 仍返回本地测试会话。这个过滤参数不能代替身份校验。真实 ChatGPT 账号之间是否隔离尚未验证，未知身份先不展示外部数据，不影响现有平台会话。
- 两条相同输入的原生 ID 不同；按轮取默认从新到旧，按条目取默认从旧到新。重启后保留下来的条目与实时 turn/item ID 和顺序一致。旧版本写入时，历史中少了实时出现过的被拒命令，不能把某条记录缺失解释为用户删除。
- **summary 不是完整消息列表**：一次两文件 patch 被拒，摘要中只看到用户和助手消息，`thread/items/list` 返回一个带两项 changes 的 fileChange。不能等用户点开一张根本没渲染的卡片才发现工具。summary / notLoaded 在测试页有修订号，full 没有。`thread/revert` 后修订改变，旧游标报 invalid cursor。
- **独立进程**：A 正等审批，A 读到 active / waitingOnApproval，B 却读到 notLoaded、最后一轮 interrupted。A 空闲后 B 仍不能 resume；unsubscribe 也不立即释放写权。A 进程退出后 B 恢复了同一 ID，模型收到先前全部测试输入。两个新进程同时 resume，只有一个成功，另一个返回 `already has an active writer`。应处理恢复失败，不能先写平台消息再试，也不能按这段英文错误做授权判断。

**补测与边界**

- CLI 交互端（`--no-daemon`）创建的 thread 来源是 cli；退出后从平台连接器恢复、追加 45 轮，重启后每页 7 轮，读出 46 轮，追加的 90 个条目 ID 全部与实时事件一致。平台连接器创建的 thread 在这版上报 source=vscode、originator=agent_desk，所以不能根据 source 推断所有权。
- 四条记录按每页一条读完，两种索引模式均无重复。归档后默认列表不再返回，但按 ID 的 read、turns/list、items/list 仍能取到原数据。打开和刷新前用 `thread/list` 携带 `includedThreadIds`、账号、目录和非归档条件重新核对可见性，不能凭已知 ID 放行。
- 取消订阅后多次尝试，到第 35 秒仍被拒；无法推断最终释放时限。平台自己的共享进程也可能持续占用写权。M2 要验证反向交还，不能强停用户进程或为了释放一个 thread 停掉其他任务。
- **同一个测试 app-server** 上两个回环 WebSocket 客户端：B 能看到 A 等待审批，resume 原 thread 后收到同一待审批请求；只由 B 拒绝，收到 serverRequest/resolved 和 turn/completed。这证明共享服务模式可行，不代表现有独立客户端自动共享。独立 Unix proxy 实验初始化超时，未验证桌面端或真实 daemon 的连接、权限、审批争用和断线恢复。

**下一道验收**：在授权的隔离测试账号下验证登录、切账号、退出、相同目录下的旧缓存和直链；再用真实桌面端和编辑器确认存储范围。未通过前仅在测试环境开发只读发现和阅读。

## 1. M1 发现与保护（已实现，仅测试环境）

**开启条件。** 仅在隔离环境用 `createApp({ codexHistory: true, codexCommand: … })` 或同时设置 `AGENT_DESK_DEMO=1`、`AGENT_DESK_CODEX_HISTORY=1`、`AGENT_DESK_CODEX_BIN`（显式指定测试进程）。单设一个变量不会开启。演示的可执行文件可包装 `bun apps/server/src/fixtures/fake-codex.ts --native --cwd=<测试项目绝对路径> "$@"`。测试只允许具有 ChatGPT userId 和 workspaceRouting.chatgptAccountId 的身份；缺任一个不降级。真实双账号和桌面端联调通过前不要对用户开放。

- 终端通过 `/api/runtimes` 的可选 nativeSessions 标识通知新版前端。没有这个能力就不请求。原有 `GET /api/sessions`、SSE 和工作空间首页计数只覆盖平台会话，首页不扫描 Codex。手机进入工作空间才发现，桌面侧栏按已登记项目依次请求，回到前台重读。搜索只过滤本地列表。索引更新中显示 Updating chats…，失败可以单独重试，不阻塞普通会话。
- `GET /api/projects/:projectId/native-sessions/:runtime?cursor=…` 一次返回一页。复用运行时的 app-server，按项目与游标合并并发请求。服务端只从已登记项目根、已有会话的 worktree 和真实路径构造精确 cwd 列表，排除不存在的目录。`thread/list` 使用 currentAccountOnly、useStateDbOnly、updated_at、非归档、交互来源，排除子线程和临时会话。客户端以稳定 ID 去重，发现账号范围变化时丢弃跨页结果。
- **与初稿不同**：不会把外部会话写进可执行的 sessions。终端的 native_sessions 仅持久化平台只读 ID、项目、运行时、账号范围摘要、Thread.id 和隐藏标志。唯一键为运行时、范围、Thread.id。已有平台会话的 runtime_ref 优先，重复发现不生成第二个会话。平台写入路由查不到只读 ID；不执行删除、归档、重命名、worktree 恢复或清理。不会创建新任务、唤醒或审批。标题、预览、正文均不写入此表。
- 手机长按或桌面菜单 Hide from AgentOne 仅修改本机索引，Customize / View options 恢复当前列表隐藏的原生会话。`POST /api/native-sessions/:id/hide` 和 `…/restore` 也必须通过当前可见性核对。

## 2. M1 阅读（已实现，仅测试环境）

- `GET /api/native-sessions/:id/messages?limit=40&view=summary` 和 `…/messages/:messageId`。使用独立只读路径，浏览器沿用普通消息 DTO、向上翻页、分组与展开组件，不连接平台会话 SSE。每次打开、翻页和展开都按账号与工作区重新检查身份、目录和非归档状态（includedThreadIds），不接受浏览器指定 thread 或文件路径。读取前后重新核对账号。回到前台重新发现，不持续轮询。
- `thread/turns/list` 仅读最新轮的修订号，`thread/items/list` 跨轮倒序读真实条目，平台行按时间正序呈现。用会话、turn、item、行内序号定位，复用 rowsOf，额外还原 userMessage；一个 patch 可以拆成多行。命令和回复截短后用 `thread/items/read` 按需取单条。浏览不 resume，不重放工具。大文件正文仍可能从本机 Codex 传给终端进程，但不会整份送到手机。图片和附件当前只给占位，未知条目沿用运行时忽略策略。
- 平台游标为有界内存中的原生页位置、页内偏移、顺序与修订信息，不缓存历史正文。跨页要用相同 limit；重启、回滚或已知修订变化时作废并要求重新读取。独立进程的 interrupted 不代表真的中止，M1 不根据它推断实时运行状态，列表按非本平台运行的历史处理。
- 验证：`bun test apps/server/src/chat/native-sessions.test.ts` 覆盖路由、身份、目录、回滚、分页和只读约束；`bun scripts/codex-probe.ts` 使用真实进程、临时目录和本地模型验证消息转换和多文件详情，不验证真实账号。前端测试覆盖索引分页、账号变化、移动端只读界面和桌面菜单。

## 3. 安全续聊与后续接管

只有第 0 步验证出可靠的写入协调机制后才开放外部发送。服务端在写入平台用户消息之前校验账号、目录、归档、模型权限和写权；有冲突或不确定则保持只读并保留草稿。审批默认 Ask，不继承外部高权限。核对最新历史，处理 `codex-runtime.ts` 的 `loadedIn === connection` 快路径，不能因为本进程已加载就用过时上下文。

通过 `thread/resume({ threadId, excludeTurns: true, ... })` 恢复原 thread，再走现有 `turn/start` 和 SSE。恢复失败或返回不同 ID 时中止，不能退回 `thread/start`。发送确认丢失时先对账，不自动重发。其他客户端正在执行的任务不显示虚假的可审批、可插话、可停止按钮。跨进程实时订阅、审批归属、停止和插话另做联调；不假设共享 daemon 已可用。

## 交付和验收

1. **协议验证与测试桩**：给出各客户端实测的可见性、稳定 ID、账号隔离与并发结论。无法隔离账号不开放发现，无法协调写入不开放续聊。
2. **只读版本**：索引、隐藏保护、分页阅读和混合列表一起开放。用多项目、同前缀目录、worktree、切账号、重复刷新、归档、失联和重启测试。两个来源指向同一 thread 时只显示一次；外部删除请求不能触及原生记录和文件。未点开时历史 RPC 为零，首屏不等待 Codex 全量扫描。
3. **续聊版本**：原生端发一句 → 手机上看见并回复 → 原生端重新打开能读到同一 thread 的回复。验证等待审批、并发写、断线、重复文本、已有平台会话和旧终端回归。无法满足单写约束时只交付只读版本。
4. **后续独立项**：跨端重命名、明确归档、复杂附件、实时接管。用大量会话和超长单轮分别记录冷/热列表耗时、首屏消息耗时、RPC 次数和传输字节，先测基线再调页大小。每次合并前跑 `bun run check`，手机端验证浅色、深色、窄屏、搜索和返回。
