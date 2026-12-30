# 独立消息与主动消息：实现现状及后续方案

> 状态更新（2026-11-13）：独立消息（`send_message`）和唤醒层都改为 Bots 特有，计划整体从 Desk 移到 Bots，见 [docs/plan/bot-model.md](plan/bot-model.md) §1.5、§3.3、§8。本文第 4、5 节描述的机制在 Bots 里沿用，行为不变。

## 1. 目标与版本范围

产品目标是基于 Pi agent 做像 Grok Bot 一样的产品。Agent 在一次对话回合里可以连续发出多条独立消息，而不是把所有内容挤进一条长回复。后续再支持用户未提问时，由定时任务、外部事件或后台任务完成触发 Agent 判断是否主动告知用户。

两项能力分阶段交付：

- 第一阶段已完成：会话运行期间，通过本地 `send_message` 工具产生独立助手消息行。
- 第二阶段已实现（见 5.0）：持久唤醒队列、规则预检（开关、免打扰、频率预算）、模型判断是否值得打扰、主动发言；触发源包括手动、定时、webhook、后台任务完成；送达包括对话内标记、未读提示和 Web Push。

本文对应 MC1 上的 `/Users/albertmo/Projects/AI/agent-desk`，分支为 `feat/send-message-bubbles`。实现基线是 `4fffce6043d0a9afe380fa62690f8a351df963b9`，简称 `4fffce60`。第一阶段代码 HEAD 是 `d2b93d07039cd20ab7167e4a304d1fd665ae35e8`，包含 `a000c32`、`841200c`、`d2b93d0` 三个本地提交。

本文档另作一个 docs 提交，不修改第一阶段代码。文档提交后的 HEAD 用 `git rev-parse HEAD` 读取，完整 SHA 随交付报告提供。文件不能预先写入包含自身内容的提交 SHA，因此不在这里伪造该值，也不为回填 SHA 修改既有提交。

## 2. 为什么用官方扩展，而不改 pi-mono

agent-desk 负责产品界面、展示投影、SQLite 和 SSE。Pi 负责模型调用、工具执行和规范会话记录。独立消息属于产品展示需求，官方扩展接口和现有公开事件足以实现第一阶段，不需要改 Pi 内核。

`apps/server/package.json` 声明 `@earendil-works/pi-coding-agent: ^1.5.1` 和 `@earendil-works/pi-ai: 1.5.1`，`bun.lock` 及实际安装的 coding-agent 都是官方 1.5.1。第一阶段没有改依赖文件。

此前 pi-mono 的特性分支只是交互语义参考，不是运行依赖。本方案不修改 pi-mono，不复制其内核、共享 mapper 或 bubble 事件，也不依赖该 checkout 的文件、workspace 或自制包。

官方 1.5.1 提供 `pi.registerTool()`、`DefaultResourceLoader.extensionFactories`、`session.subscribe()` 和 `SessionManager`。它没有本功能所需的 `presentation` 标志、`isMessageTool` 导出或 `bubble_start`、`bubble_update`、`bubble_end` 事件。agent-desk 因此维护自己的展示注册元数据，消费普通助手和工具事件，再向浏览器发自己的 DTO。

## 3. 已落地的整体架构

后端通过嵌入式 SDK 运行 Pi，不启动 Pi CLI，也不通过 RPC 转接。`apps/server/src/agent.ts` 打开或创建 `SessionManager`，调用 `createAgentSession()`，订阅公开事件，再通过 `session.prompt()` 处理当前用户输入。

各模块的职责如下：

- `apps/server/src/message-tools.ts` 注册工具并保存本地展示元数据。
- `apps/server/src/message-projection.ts` 把一条来源 AssistantMessage 的内容和完整调用边界转换为展示项。
- `apps/server/src/projection-store.ts` 将展示快照事务化保存并生成权威投影事件。
- `apps/server/src/db.ts` 保存消息行、来源身份和展示顺序。
- `apps/server/src/types.ts` 定义 `MessageDTO`、`ProjectionEvent` 和服务端事件。
- `apps/server/src/hub.ts` 与 `apps/server/src/app.ts` 将变更送到会话 SSE。
- `apps/web/src/hooks/use-session-stream.ts` 和 `apps/web/src/state/ChatProvider.tsx` 接收事件并更新状态。
- `apps/web/src/lib/transcript.ts` 应用替换、撤回、snapshot 和排序。浏览器不解析 Pi 工具参数，也不再次去重。
- `apps/web/src/components/chat/MessageList.tsx`、`MessageItem.tsx`、`AssistantMessage.tsx` 和 `ToolTrace.tsx` 沿用现有消息、Markdown 和工具展示组件。

Pi 的 JSONL 是模型上下文的规范记录。SQLite 中多条助手行只是展示结果，不会拆成多条 AssistantMessage 回灌模型。浏览器没有引入 coding-agent 包。

## 4. 第一阶段：已完成

### 4.1 扩展加载与工具契约

`messageToolsExtension()` 通过 `pi.registerTool()` 注册 `send_message`。`agent.ts` 将它加入 `DefaultResourceLoader` 的 `extensionFactories`，与现有审批扩展一起加载，并把 `messageToolNames` 加入显式 `TOOLS` 名单。

调用契约是 `send_message({ text: string, last?: boolean })`。`text` 必填，`last` 可选，不允许其他参数；schema 没有非空限制。一次完整调用对应一条独立助手消息。空白内容仍受现有 UI 的空行过滤，不保证出现可见空气泡。

`last: true` 标记这次回复的最后一条消息：某一步里全是消息调用、且其中一条带 `last` 时，执行结果带 `terminate`，回合在这一步结束，不再多调用一次模型。模型没有标 `last` 时，如果紧跟在纯消息步骤之后的回复是空的错误（有的代理会把空回复报成 502），按正常结束处理：不显示错误行，也取消重试。错误回复在重放上下文时会被丢弃，不影响后续回合。真实模型（`cursor/gemini-4-carbon`）验收时，模型逐步发出三条消息，并自行在第三条上标了 `last`。

工具标注 `exposure: "model-only"`，执行函数只返回文本 `ok`。它不调用 `pi.sendMessage()`，也不重复返回消息正文。消息工具卡片和 `ok` 不出现在可见 transcript 中。

`isMessageTool()` 查询本地注册条目的 `presentation`，不是把任意带 text 参数的工具当作消息。`bash`、`edit`、`write` 仍进入原审批流程，send_message 不进入该流程。

### 4.2 事件如何拆成独立行

当前消费的是官方事件：

1. `message_start` 为每条 AssistantMessage 分配独立展示来源。一个用户回合可以包含多个来源。
2. `message_update` 更新来源快照。其中 `assistantMessageEvent.type === "toolcall_end"` 才把该调用标为参数完整。
3. 完整的消息工具参数立即投影为助手行，不等待 `tool_execution_end`，也不等待来源消息结束。
4. `message_end` 完成或中断该来源的展示状态，但保留待绑定信息。
5. `tool_execution_start`、`tool_execution_update`、`tool_execution_end` 继续维护普通工具行，消息工具的这些事件不生成工具卡。

同一来源出现消息工具时，每次完整调用都是一行。普通工具与消息行按来源 `content[]` 位置排序，不按执行完成时间排序。普通 text block 若与某条完整消息工具正文完全相同则不再展示；剩余普通文本按原字符内容连接，合并成至多一条尾部普通文本行。两次正文相同的 send_message 调用仍是两条独立消息，不互相去重。

没有消息工具时，保留原先的普通文本空连接符和文本在工具前的布局。`d2b93d0` 还保留了无消息工具时原有的截断展示行为。中止、错误或长度截断不会让尚未收到 toolcall_end 的参数变成可见消息。

### 4.3 持久化、来源绑定与迁移

默认数据目录为 `~/.agentone/`，可用 `AGENT_DESK_DATA` 覆盖。SQLite 位于其中的 `agent-desk.sqlite`；旧版本的 Pi JSONL 位于 `pi-sessions/`，新会话写在 `~/.pi/agent/sessions/`。

新增 `display_sources` 保存来源 ID、Pi entry ID、展示组序号，以及含完整调用边界、消息工具名单、内容和生命周期的快照。messages 新增 `display_order`、`item_order`、`source_id`、`source_entry_id`、`item_key`。DTO 使用 `{ group, position }` 表示顺序。

`recordDisplaySource()` 保存快照并重建该来源的展示行。`rebuildDisplaySource()` 可重复执行，不重复追加同一来源消息，也不覆盖仍存在的普通工具审批状态和结果。合法的正文替换、顺序变化和临时重复行撤回都在后端完成。

官方 SDK 的公开 message_end 先于其 entry 持久化，且没有持久化完成通知。后端因此在后续事件或 prompt 完成后查公共 SessionManager entries，单独绑定 `sourceEntryId`，不改变展示行 ID。重启后也可按唯一时间戳与内容匹配补绑定；匹配不唯一或从未持久化的来源保持未绑定，不猜测。

`migrateDisplayProjection()` 使用增量列、索引和新表，不提升历史 `SCHEMA_VERSION = 2`，也不借版本升级删除既有 v2 消息。历史 v1 模拟数据清理代码仍在原处，不能将本次非破坏性迁移解释为所有历史版本均无删除风险。运行旧数据库前仍应备份。

启动恢复将未结束来源标为中断，并保留已确认完整的消息边界。这是从 agent-desk 快照恢复，不是从任意 Pi JSONL 重建所有展示的导入功能。JSONL 本身没有保存这些本地完整调用边界。

### 4.4 SSE、重连与当前外观

会话端点是 `/api/sessions/:id/stream`。当前消息同步使用 `snapshot`、`upsert`、`projection` 和 `session`；Web 仍保留对 `token` 的兼容处理，本实现不再额外用 text_delta 发送同一份助手 token。

`projection` 是某一来源的整组权威替换，含 `sourceId`、`messages` 和 `retractedIds`。每条消息携带正文、状态、来源绑定和顺序。前端一次替换该来源全部行，包括空替换；重连 snapshot 直接恢复服务器状态，不把已经撤回的临时行并回来。普通消息 upsert 接受合法缩短，不再坚持保留更长的旧文本。

用户消息插入也发布 upsert，其他已配对浏览器能够收到。界面继续使用左侧全宽 Markdown，不增加彩色助手气泡，不重做 UI 样式。

### 4.5 启动与人工验收

以下是使用步骤，不表示本次文档任务已经启动服务。需要 Bun，以及可用的 Pi 模型凭据。依赖尚未安装时先按锁文件安装官方包，不链接本地 pi-mono。

在仓库根目录执行：

```bash
bun install --frozen-lockfile
bun run dev
```

打开 `http://127.0.0.1:3100`，输入终端打印的一次性配对码，选择可用模型。后端默认端口为 3110。也可分别使用 `bun run dev:server` 和 `bun run dev:web`。两者都属于本地服务，不代表部署到外部主机。

建议让模型执行以下请求：

> 请依次调用 send_message 发送“第一条”和“第二条”，再在普通文本通道写“补充说明”。不要在普通文本里重复前两条。

验收应看到两个独立助手行，随后一条补充说明，没有 send_message 工具卡和 ok。模型是否遵循请求仍取决于模型；确定性验证以测试为准。再检查普通工具的顺序和审批、刷新后内容、停止时未完成参数隐藏，以及不调用 send_message 时的旧展示。

`AGENT_DESK_DEMO=1 bun run dev` 是原有离线演示入口，其当前脚本不是多消息专项演示，不能据此声称完成了真实模型多消息验收。

### 4.6 测试和已知风险

第一阶段代码 HEAD 的已知验证结果为：

- `bun run test`：42 通过，0 失败。
- `bun run typecheck`：前端、后端均通过。
- `bun run --filter @agent-desk/web build`：通过，有 Vite chunk-size 警告。
- `git diff --check`：通过。

本次只增加文档；若在文档提交后复跑，最新结果以交付报告为准。测试位于 `apps/server/src/app.test.ts`、`message-projection.test.ts`、`projection-store.test.ts` 和 `transcript-sync.test.ts`，使用实际安装的官方 SDK、faux provider、临时 SQLite 和内存 HTTP/SSE。

测试覆盖工具声明与执行、规范模型记录、结束前提前显示、未完成参数、中止、自动重试、普通工具审批、顺序、尾部文本、精确去重、无消息工具回归、SSE 重放、替换、撤回、来源绑定、重启和 v2 数据迁移。

仍需区分以下边界：

- 没有真实模型和浏览器人工验收记录，构建与内存 SSE 测试不能替代全部交互验收。
- 整来源替换会重复传输正文，长回复可能需要进一步控制带宽和重绘；目前没有性能测量结论。
- 极端崩溃窗口可能留下未绑定来源，不能强行推断 Pi entry 身份。
- 当前 SSE 只将数据推到已连接界面，断线后依靠恢复；不是浏览器关闭时的操作系统通知。
- 第一阶段没有后台唤醒能力。没有调用 send_message 也不等于静默，普通助手文本仍会显示。

## 5. 第二阶段：唤醒层

### 5.0 已实装部分

已落地 5.4 中的第 2、3 步，以及第 5 步中与手动入口相关的验收：

- `apps/server/src/wake-store.ts`：`wake_events` 表（增量迁移，不提升 `SCHEMA_VERSION`），以 `(session_id, dedupe_key)` 唯一索引去重；原子领取、退避重试、过期、取消和重启恢复查询。`sessions` 新增 `last_model` 列，供后台唤醒时沿用用户上次选择的模型。
- `apps/server/src/wake.ts`：每会话一个处理循环，一次领取所有到期事件为一批。判断阶段用 `modelRuntime.completeSimple()` 和唯一的 `decide({ notify, reason })` 工具，不写入 Pi 会话；输出格式不合法即视为静默。静默只写 `wake_events.reason`，不产生任何消息行。
- `apps/server/src/agent.ts`：`runWake()` 调用官方 `sendCustomMessage({ customType: 'agent-desk.wake', details: { batchId } }, { triggerTurn: true })`，不插入用户行，复用 `running` 互斥和第一阶段投影链路。唤醒回合中 bash、edit、write 直接被拒（标记 denied，不终止回合），模型仍可通过 send_message 告知用户。
- 会话忙时事件保持 pending，待该会话 `settled` 后再处理；判断期间用户抢先开始回合时整批退回重判。
- 判断失败按 30s 起指数退避，最多 3 次；生成回合失败不重试，避免重复通知。重启时 judging 批次重新排队；speaking 批次若 Pi JSONL 中已有同 `batchId` 的 custom entry 则不再重放，否则重新排队。
- 入口：`POST /api/sessions/:id/wake`（非本机设备需 admin 验证码）、`GET /api/sessions/:id/wakes`（审计）、`POST /api/wakes/:id/cancel`。
- 前端只改了 `WorkingStatus` 的计时起点；唤醒回合没有用户行时，从会话进入 working 的时间起算。
- 测试：`apps/server/src/wake.test.ts`、`apps/server/src/wake-policy.test.ts`、`apps/server/src/schedule.test.ts`、`apps/server/src/background.test.ts`。

规则预检（`apps/server/src/wake-policy.ts`）已实装。规则只能拦下或推迟事件，不能替模型决定发言，在判断前和发言前各检查一次：

- **总开关**（设置页“Background updates”）和**按会话静音**（`sessions.wake_enabled`；侧边栏会话菜单不再提供静音，只给已静音的会话留了 “Allow background updates”）：关闭时事件照常记录，直接标为 `suppressed`，不调用模型。
- **免打扰时段**：按 IANA 时区的 `HH:MM` 区间，可跨午夜，默认关闭。时段内事件回到 `pending`，带 `hold = 'quiet-hours'`，`available_at` 推到时段结束，结束后合并成一批处理；过期的照常过期。
- **频率预算**：每会话滚动 1 小时（默认 3 次）、全部会话滚动 24 小时（默认 20 次），按批次计数，计入已通知和正在发言的批次。超出时推迟到最早一次移出窗口，`hold` 为 `chat-limit` 或 `daily-limit`。
- 推迟不算重试次数。修改规则或会话开关后立即重新检查被推迟的事件。
- 规则存于新表 `desk_settings`。`wake_events` 因 CHECK 约束新增 `suppressed` 和 `hold` 列，迁移时整表重建并原样复制已有行。
- 接口：`GET/PUT /api/wake-policy`；`PATCH /api/sessions/:id` 接受 `wakeEnabled`。

定时触发源已实装（`schedule.ts`、`schedule-store.ts`、`scheduler.ts`、`schedule-tools.ts`）：

- **三种规则**：一次性（`inMinutes` 或本地时间 `at`）、每天固定时刻（可限定星期，按时区计算并处理夏令时）、每 N 分钟（至少 15）。每会话最多 20 个启用中的计划，全部最多 100 个。
- **触发**：只用一个定时器对准最近一次运行。到期时在同一个事务里写入 `source = 'schedule'` 的唤醒事件并推进下次运行时间，去重键为 `schedule:<id>:<计划时间>`，崩溃既不会重复触发也不会丢失。此后照常走规则预检和模型判断。
- **错过与堆积**：服务停机期间错过的多次运行，启动后只补发一次，payload 带 `lateMinutes`，由模型判断是否还有意义。重复计划产生的事件在下一次运行时过期，免打扰期间不会堆积。
- **模型工具**：`create_schedule`、`list_schedules`、`cancel_schedule`，用户说“每天 9 点提醒我”时由模型创建，在对话里显示为普通工具行。只能操作本会话的计划，唤醒回合中一律拒绝，防止事件内容诱导模型不断追加唤醒。
- **界面**：设置页 “Background updates” 新增 Schedules 列表，可暂停或恢复、立即运行、删除，点会话名跳转到对应会话。恢复时从当前时间重新计算，不补发暂停期间的运行。
- **接口**：`GET /api/schedules`、`GET|POST /api/sessions/:id/schedules`、`PATCH|DELETE /api/schedules/:id`、`POST /api/schedules/:id/run`。
- **检查型计划**：计划可带一条经用户审批的命令（`create_schedule` 的 `command` 参数，带命令时该调用需要审批，HTTP 接口不接受）。到点时先运行命令，再把退出码和输出作为事件内容交给模型判断，因此可以做到“没问题就不说话”。会话静音或总开关关闭时命令不运行。

后台任务触发源已实装（`tasks.ts`、`task-store.ts`、`task-tools.ts`）：

- 模型工具 `start_background_task({ command, note, timeoutMinutes? })` 与 bash 一样需要用户审批，唤醒回合中一律拒绝。
- 命令用 `bash -c` 在会话工作目录、独立进程组中运行，最多同时 4 个、排队加运行最多 20 个，有超时，保留输出尾部。
- 结束后生成 `source = 'task'` 的唤醒事件：标题是用户的说明，payload 带退出码、状态和输出尾部。用户主动取消的不唤醒；服务重启时仍在运行的任务记为 interrupted 并唤醒会话。
- 设置页新增 Activity 分区，列出后台任务（可停止、查看输出）和最近的唤醒事件（来源、会话、去向和理由，等待中的可取消）。

Webhook 触发源已实装（`webhooks.ts`）：

- `POST /api/hooks/:id` 不走配对 cookie，按 hook 的密钥校验：原始 body 的 HMAC-SHA256（`X-Hub-Signature-256`，即 GitHub 的格式，或 `X-Agent-Desk-Signature`），或 `Authorization: Bearer <secret>`。未知、已关闭和签名错误一律返回同样的 401。
- 单次最大 64KB，每个 hook 每小时最多 60 次；按投递 ID（如 `X-GitHub-Delivery`）去重，没有 ID 时按 body 哈希加 10 分钟窗口去重。
- 在设置页创建（其他设备需要 admin 验证码），密钥只在创建时显示一次，附带可直接运行的 curl 示例。

其余已实装：

- **紧急事件**：只能由用户在 webhook 或计划上设置（`urgent` / `duringQuietHours`），不会从事件内容读取。紧急事件可以绕过免打扰，频率预算照常生效；一批里混有普通事件时，普通事件继续等待。
- **转录标记**：唤醒回合写出的行带 `wake` 标签，界面在第一行上方显示“Reminder / Webhook / Background task · 事件说明”。侧边栏对主动发言后还没打开过的会话显示未读圆点。
- **唤醒回合中用户发消息**：不再返回 409。消息以 pending 显示，并注明会在后台更新结束后发出；回合结束后移到其输出下方再开始处理。同一时间只能排一条。
- **唤醒回合结束**：唤醒提示要求模型在最后一条消息上标 `last: true`，回合就此结束；模型可以逐步发多条消息。重启恢复时，如果这批事件已经在对话里留下文字，就标为 notified。
- **Web Push**：VAPID 密钥存于 `desk_settings`，按 RFC 8291 加密，订阅按设备保存，收到 404/410 或设备被撤销时删除。唤醒回合发言后推送会话标题和第一条消息预览；`apps/web/public/sw.js` 负责显示，有聚焦的 desk 标签页时不弹。设置页可开关并发送测试通知。浏览器只在 https 或 localhost 下允许订阅，手机通过局域网 http 访问时不可用。

真实模型验收（隔离实例，模型 `magpie/cursor/gemini-4-carbon`）：后台任务完成后会话被唤醒并汇报结果；部署失败的 webhook 被判断为需要通知并用中文发言；例行日志轮转的 webhook 保持沉默并给出理由；检查型计划在文件存在时保持沉默、删除后报告异常。浏览器通知的权限需要用户本人在提示框里允许，这一步没有代为完成。

尚未实现：唤醒事件按会话的审计界面（目前只有全局 Activity 列表和 API）；Web Push 以外的送达渠道。

以下 5.1–5.4 为原方案，保留作为后续步骤的依据。

### 5.1 入口和持久任务

拟增加独立 wake 层，接收已授权的定时触发、经过验证的外部事件和后台任务完成事件。事件先保存为待处理任务，记录 wakeId、去重键、sessionId、来源、发生时间、摘要、权限和有效期。外部事件正文只能作为数据，不能取得修改权限或绕过审批。

执行器拟定位已有 desk 会话，在原工作目录和模型配置下打开或续上对应 Pi 会话。一个会话只允许运行一个生成任务。当前 `startTurn()` 遇忙返回 409，且会插入用户行，不能原样充当无人提问的 wake 接口。后续需增加明确区分用户输入与宿主事件的入口，并与现有会话占用控制协调。

会话忙时拟排队或合并事件，而不是直接中断用户回合。处理流程需要幂等领取、完成标记、失败重试、过期处理和取消；同一事件重试不得反复发出同一通知。具体表结构、队列实现和默认策略待下一阶段确认。

### 5.2 事件是输入，是否发言由模型判断

拟先进行不进入可见 transcript 的结构化判断，输入包括事件内容、会话上下文、用户订阅规则和近期通知记录。模型返回是否需要发言及理由。静默结果只写 wake 审计记录，不制造助手消息。

判定需要通知后，再由原 Pi 会话生成实际内容。不能用“没有 send_message 调用”充当静默协议，因为第一阶段会展示普通助手文本。判断阶段和可见生成阶段的边界必须显式定义，不能偷偷改变第一阶段普通文本行为。

事件不能伪装成人类发出的用户消息。官方 1.5.1 的扩展类型提供 `pi.sendMessage({ customType, content, display, details }, { triggerTurn, deliverAs })`。下一阶段可评估由 wake 专用入口插入标明来源的自定义事件上下文，并在会话空闲时触发生成。它与 send_message 工具执行函数是不同入口，工具执行函数仍只返回 ok。

当前未保存该 wake 调用入口，也未测试上述选项在无人输入、并发和恢复场景下的组合。实现前需验证官方 API 的具体触发时序、事件可见性和审计记录，不把 `appendEntry()` 误当模型输入；官方该接口仅记录状态，不进入模型上下文。

### 5.3 生成、写入与界面推送

模型决定通知后，拟通过同一会话调用 send_message。已有 SDK 订阅、展示投影、SQLite 和 projection SSE 负责把结果写入并送到界面。定时器和任务回调不能直接拼文本插入助手行，也不能绕过模型生成伪造一条回复。

界面未连接时先保留数据库结果，下次通过 snapshot 恢复。若要浏览器关闭时仍收到通知，应另行设计 Web Push 或其他渠道，并单独取得权限，不把当前 SSE 称为系统级主动推送。

唤醒规则还需约定免打扰时段、频率限制、重复事件合并、通知预算和用户关闭入口。机器修改工具继续走现有审批；无人在线不能被视为同意。

### 5.4 建议实施顺序与验收

以下步骤均需下一阶段确认后再实施：

1. 确认授权来源、静默协议、通知预算和会话忙时策略。
2. 验证官方自定义消息输入与触发机制，定义 wake 记录和幂等队列。
3. 接入无调度器的手动测试触发器，验证会话打开、续上和静默决定。
4. 复用第一阶段生成与 SSE 链路，再逐个接入定时、事件和任务完成来源。
5. 验证无需用户提问即可产生消息，并覆盖静默、重启恢复、重复投递、会话占用、拒绝审批、取消及断线恢复。

第二阶段验收必须证明“模型决定是否说”，而不是触发器一到就固定发一句话。本次没有实现其中任何步骤。

## 6. 非目标与约束

不改 Pi 内核，不复制 pi-mono 特性分支，不把展示行回灌模型记录。不在此文档提交中改第一阶段逻辑、UI 样式或依赖，也不实现第二阶段代码。

不自动部署，不创建新仓库、fork 或 PR，不改默认分支、远端地址或证书，不 amend，不强推。分支发布只使用现有 origin 的普通非强制 push；失败应原样报告并停止，不换协议或另一个远端重试。

更贴近实现的简要说明见 [第一阶段展示投影说明](../apps/server/src/chat/MESSAGE-PROJECTION.md)。本文补充产品边界、验收方法和尚未实施的唤醒层方案。
