# Bots：与 Desk 并列的第二个产品形态

状态：草案，待评审（2026-11-13）。基于 pi `@earendil-works/pi-coding-agent` 1.5.1，参考同目录 `../DS-Bot`（v0.3.6，`ds-bot/src/host/*`、`docs/vision.md`、`SECURITY_MODEL.md`）。

## 0. 是什么、和 Desk 什么关系

现在的 **Desk** 是一个编码控制台：一个项目下有多条对话，聊完就结束。本文不给 Desk 加东西；只把两项属于 Bot 的能力从 Desk 挪走：独立消息和唤醒（§1.5）。挪走之后，Desk 回到“用户问、代理答”的纯控制台。

**Bots** 是另起的一个产品形态，核心对象是 Bot：一个长期存在、有身份的代理。每个 Bot 和用户只有一条一直延续的对话，会记住用户的偏好和做过的决定，有自己的工作目录和权限档位。用户不需要关心上下文窗口，也没有“新建对话”。Bots 特有的两项能力：

- **像聊天联系人一样说话**：一次回复可以连发几条短消息，每条是一个独立气泡（`send_message`，§3.3）。
- **主动找用户**：定时、webhook、后台任务完成时被叫醒，由模型判断值不值得打扰，值得才发言并推送通知（§8）。

两套产品放在同一个应用里：侧栏加一个 **Bots** 入口，点进去是一个独立界面（`#/bots`）。两边共用访问控制、模型凭据、pi 运行时和推送通道，**业务数据和业务代码完全分开**（§1）。

DS-Bot 已经在 DSH 上走完了这条路。我们照着它的产品形态来做，但全部通过 pi 的扩展、钩子和 SDK 实现，不改 pi 本身。这一点和 `plugins-and-models.md` 的原则 1 一致。

**总原则**

1. **与 Desk 隔离。** Bots 不读写 Desk 的表、不调用 Desk 的业务函数，反过来也一样。删掉 `bots/` 目录，Desk 照常运行。
2. **Bot 是一等对象，pi session 只是它的一段对话（part）。** 用户看到的始终是一条对话，part 的切换不显示出来。
3. **上下文由 Bots 自己管，不交给运气。** 每轮结束后检查一次占用，到了检查线就由我们决定是原地压缩还是换一段新 part。
4. **记忆是数据，不是指令。** 记忆写进提示词时，要保证 provider 的前缀缓存不失效；也绝不把网页、文件里的“请记住……”当成指令执行。
5. **权限按 Bot 配置。** 只有用户能改权限，Bot 不能自己提权。

范围：本文写 P0，也就是边界、Bot 对象、独立消息、上下文管理、记忆、权限档位，以及把 Desk 已有的唤醒层移到 Bots。P1/P2 在 §9 列出，单独立文档。

---

## 1. 与 Desk 的边界

### 1.1 划分

| 层 | 共用（不复制） | Bots 自己的 |
|---|---|---|
| 访问控制 | 配对、设备 cookie、`/api/*` 鉴权中间件、admin 确认码（`admin.ts`） | — |
| 模型与凭据 | `~/.pi/agent` 的 auth/models、`models.ts` 的模型服务、Settings → Models | 每个 Bot 选自己的模型、思考级别 |
| pi 运行时 | SDK、`ModelRuntime`、`DefaultResourceLoader`；MCP、技能、packages（按插件规划接入后两边都能用） | 自己的扩展工厂：记忆、steward、权限门 |
| 推送通道 | `hub.ts` 的房间机制；`push.ts` 的 VAPID 密钥、设备订阅和加密发送；Settings 里的通知开关（`NotificationsGroup`） | 房间名用 `bot:<id>` 和 `bots`，事件类型加 `bots.` 前缀；什么时候发推送由 Bots 决定（`PushMessage` 的 `sessionId` 改成通用的 `url`） |
| 唤醒 | — | 整层归 Bots：事件队列、规则预检、模型判断、定时、webhook、后台任务（§8） |
| 附件 | `attachments.ts` 的存储逻辑 | 存储根目录是 `data/bots/attachments/` |
| 消息投影 | 纯函数 `sourceSnapshot` / `displayItems`（从 `message-projection.ts` 移到 `shared/projection.ts`） | `send_message` 工具、投影的持久化（`bot_display_sources`）、气泡渲染（§3.3） |
| 数据库 | 同一个 `data/agent-desk.sqlite` 文件、同一个连接 | 表名一律 `bot_` 前缀，schema 版本单独记（§1.4） |
| 文件 | — | `data/bots/`：pi 会话文件、记忆、附件 |
| 服务端代码 | `app.ts` 里挂一行路由 | `apps/server/src/bots/**`，路由 `/api/bots/*` |
| 前端 | AppShell、鉴权网关、`components/ui`、Markdown/代码块/工具输出渲染、Settings 外壳 | `apps/web/src/bots/**`，`#/bots/*` 路由 |
| Settings | Models、Devices、General、Notifications | 新增一页 Settings → Bots：全局默认值、记忆开关、steward 模型，以及从 Desk 移过来的 Background updates（总开关、免打扰、频率预算、Schedules、Webhooks）和 Activity |

Desk 的这些东西 Bots **不碰**：`projects`、`sessions`、`messages`、`display_sources` 表；`agent.ts`、`db.ts`、`projection-store.ts` 里的业务函数。`message-tools.ts` 和整个唤醒层不共用，它们移到 Bots（§1.5）；移的方式是在 `bots/` 里按 Bots 的表重建一份，再把 Desk 的那份源码删掉，不是两边共用。测试不删，见 §1.6。

### 1.2 隔离怎么保证

- **import 规则**：`apps/server/src/bots/**` 只能从共用模块 import，白名单是 `admin.ts`、`hub.ts`、`push.ts`、`models.ts`、`attachments.ts`、`types.ts` 里的共用类型，以及以后抽出来的 `shared/`。Desk 的模块不能 import `bots/**`。前端也一样：`apps/web/src/bots/**` 和 `components/{chat,composer,sidebar}` 之间互不 import。只能共用 `components/ui` 和以后抽出的 `components/render`。
- **一条测试**（`apps/server/src/boundary.test.ts`）：扫描源码里的 import，违反上面的规则就失败。前端用 eslint 的 `no-restricted-imports` 规则来做。`*.test.ts` 不受这条规则限制，因为现有测试要复用来测 Bots（§1.6）。
- **共用组件需要改动时**：先把它从 Desk 抽到共用位置（例如 `MarkdownCode.tsx` 移到 `components/render/`），单独提交；Bots 再去用。不要从 Desk 目录直接 import。

### 1.3 唤醒层归 Bots

主动找用户说话是 Bot 的行为，而且唤醒回合本来就靠 `send_message` 发言。所以唤醒层不抽成两边共用的模块，整层移到 Bots，包括：事件队列、规则预检、模型判断、定时、webhook、后台任务、发言后的推送。对应关系和做法见 §8。Desk 的代码在 Bots 版本能用之后删掉（§1.5）。

### 1.4 数据库

- 两套产品共用一个 SQLite 文件，这样备份、配对、设置只有一份。
- Bots 的 schema 版本记在 `bot_meta(key='schema_version')` 里，**不用** `PRAGMA user_version`。后者归 Desk，Desk 升级时会删表，Bots 的版本不能跟着它走。
- Bots 的迁移函数在 `bots/db.ts` 里，按版本号逐个执行（`migrateBotsToN`），放进事务；**只做迁移，不做 `DROP`**。
- 外键只在 `bot_*` 表之间建，不引用 Desk 的表。

### 1.5 独立消息和唤醒从 Desk 移到 Bots

`send_message` 和“一次回复拆成多条独立消息”是 Bot 的说话方式；唤醒是 Bot 主动找人的方式。Desk 是编码控制台，回复按文档阅读，用一整段全宽 Markdown 更合适，也不需要在没人提问时发言。所以这两项都归 Bots，Desk 去掉。

两项一起从 Desk 去掉。唤醒回合的提示词和测试都依赖 `send_message`，只去掉一项的话，还得先改另一项。

**移过去的（在 `bots/` 里按 Bots 的表重建）**

- `message-tools.ts` → `bots/message-tools.ts`，工具名仍叫 `send_message({ text, last? })`，语义不变（`last: true` 时这一步结束本轮，详见 `docs/send-message-bubbles.md` §4.1）。
- `endsTurnAfter` 和“纯消息步骤后的空错误回复按正常结束处理”这两段逻辑从 `agent.ts` 移到 `bots/runtime.ts`。
- `message-projection.ts` 是纯函数，本来就用参数传入消息工具名单，所以整体移到 `shared/projection.ts`：Desk 传空名单，Bots 传 `['send_message']`。它的测试文件留在原处，只改 import（§1.6）。
- 唤醒层的全部模块、接口和设置页，见 §8.1 的对应表。
- 测试一个都不删，改成测 Bots 的实现，见 §1.6。

**Desk 这边要改的**

- `agent.ts`：
  - `TOOLS` 去掉 `messageToolNames`、`scheduleToolNames`、`taskToolNames`。
  - 去掉三个扩展（消息、定时、后台任务）、`isMessageTool` 的三处分支和 `endsTurnAfter`。
  - 去掉 `runWake`、`WAKE_*` 常量和唤醒相关的 `mode`；`sourceSnapshot` 的消息工具名单传空。
  - 不传消息工具时，`displayItems` 走原来的布局（普通文本连接、文本在工具前），这是现有测试已经覆盖的路径。
- `app.ts`：去掉 `createWaker`、`createScheduler`、`createTaskRunner` 和对应路由：`/api/sessions/:id/wake(s)`、`/api/wakes/*`、`/api/wake-policy`、`/api/schedules*`、`/api/sessions/:id/schedules`、`/api/hooks/*`、webhook 管理和 tasks 的接口。推送订阅接口保留，它属于共用部分。
- 前端：
  - 去掉 `WakeMarker`、侧栏会话的未读圆点和静音菜单、Composer 里“后台更新结束后发出”的排队状态、`WorkingStatus` 里唤醒回合的计时分支。
  - Settings 里的 `BackgroundSection`、`ActivitySection`、`SchedulesList`、`WebhooksGroup` 移到 Settings → Bots。
- 保留：`display_sources` 表和 `projection-store.ts`，因为 Desk 普通回复的排序、重连恢复也靠它。
- 历史数据：
  - 已经存下的独立消息行和带 `wake` 标签的行，都是普通的 `messages` 行，照常显示（唤醒来源的标记不再显示）。
  - `wake_events`、`wake_schedules`、`webhooks`、`tasks` 表和 `sessions` 上的 `wake_enabled`、`last_wake_at`、`last_model` 列**保留不删**，只是不再读写。下一次 Desk 做破坏性升级时再清理。
  - 这些数据**不迁移到 Bots**：它们挂在 Desk 的对话上，跟任何 Bot 都对不上。
  - 升级后第一次启动时，如果还有启用中的旧计划或 webhook，在服务端终端和 Settings → Bots 顶部各提示一次“Desk 的后台更新已停用，请在 Bots 里重新建”，并列出它们的名字。旧 webhook 地址一律返回 410。
- 测试：不删任何文件和用例（§1.6）。
- README：“这一版有什么”里关于定时、webhook、后台任务、推送、独立消息的内容挪到新的 Bots 一节。
- `docs/send-message-bubbles.md` 顶部的状态说明指向本文。

### 1.6 测试：全部保留，复用

**规则：现有测试一个都不删。** 这条规则包括本文涉及的测试，也包括以前写的所有测试。功能从 Desk 移到 Bots 时，测试跟着功能走，换成测 Bots 的实现，不清理，也不另外复制一份。

- **文件和用例都保留**：`app.test.ts`、`message-projection.test.ts`、`projection-store.test.ts`、`transcript-sync.test.ts`、`wake.test.ts`、`wake-policy.test.ts`、`schedule.test.ts`、`background.test.ts` 都留在 `apps/server/src/` 原来的位置，不挪、不删、不跳过（不加 `skip` / `todo`）。
  - 2026-11 服务端按功能分了目录（见 README），这些测试跟着各自的模块走：`chat/message-projection.test.ts`、`chat/projection-store.test.ts`、`chat/transcript-sync.test.ts`、`wake/wake.test.ts`、`wake/wake-policy.test.ts`、`schedule/schedule.test.ts`；`app.test.ts`、`background.test.ts` 仍在 `src/` 根目录。本文其他地方提到的 `admin.ts`、`hub.ts`、`push.ts`、`models.ts`、`attachments.ts`、`db.ts` 现在分别是 `auth/admin.ts`、`events/hub.ts`、`push/push.ts`、`models/models.ts`、`chat/attachments.ts`、`db/database.ts`（各模块的查询拆到了各自的 `*-store.ts`）。以后 Bots 移植时，从这些新位置开始。
- **怎么复用**：被测功能移到 Bots 以后，只改测试里“测的是谁”这一层：
  - import 改成 `bots/**` 里的模块；
  - 准备数据时建 Bot，不建对话；
  - 接口路径换成 `/api/bots/*`；
  - 表名和字段换成 `bot_*`。
  
  用例本身和断言保持不变。确实要改断言的（比如 `sessionId` 换成 `botId`），只改到最少，并在提交说明里逐条写出来。
- **Desk 留下的行为照旧由原用例测**：例如没有消息工具时的文本布局、普通工具审批、重连 snapshot。一个测试文件里可以同时有测 Desk 和测 Bots 的用例。
- **共用测试工具**：faux provider、临时 SQLite、内存 HTTP/SSE 这些准备代码，可以抽成两边都能用的 helper（例如 `apps/server/src/test-support/`）。这是挪代码，原有用例不受影响。
- **数量只增不减**：每一步提交前跑 `bun test`，全部通过，而且用例总数不少于上一步。Bots 的新功能另外写新测试。

---

## 2. 数据模型

### 2.1 表

```sql
CREATE TABLE bot_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE bots (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT '',            -- 一句话角色，显示在列表和详情页
  instructions TEXT NOT NULL DEFAULT '',    -- 用户写的系统指令
  model TEXT,                               -- provider/id；NULL = 用默认模型
  last_working_model TEXT,                  -- 模型失效时的回退目标
  thinking TEXT,                            -- off/low/medium/high；NULL = 模型默认
  workspace_path TEXT NOT NULL,
  permission TEXT NOT NULL DEFAULT 'workspace'
    CHECK (permission IN ('read-only', 'workspace', 'full')),
  is_main INTEGER NOT NULL DEFAULT 0,       -- 主 Bot，P2 用到；P0 只建列
  avatar TEXT,
  color TEXT,
  pinned INTEGER NOT NULL DEFAULT 0,
  wake_enabled INTEGER NOT NULL DEFAULT 1,  -- 这个 Bot 是否接受唤醒（§8）
  last_wake_at INTEGER,                     -- 最近一次主动发言，用来算未读 NOT NULL DEFAULT 'idle' CHECK (status IN ('idle', 'working', 'waiting')),
  active_part_id TEXT,
  last_read_at INTEGER,                     -- 用来算未读
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER                        -- 软删除，记忆移到 archive/
);

CREATE TABLE bot_parts (
  id TEXT PRIMARY KEY,
  bot_id TEXT NOT NULL REFERENCES bots(id),
  idx INTEGER NOT NULL,                     -- 1, 2, 3 …
  pi_session_file TEXT,
  cwd TEXT NOT NULL,                        -- 这段开始时的工作目录（pi session 的 cwd 固定）
  handoff TEXT,                             -- 上一段留给这一段的交接说明
  memory_snapshot TEXT,                     -- 本段开始时冻结的记忆文本
  reason TEXT,                              -- first / steward / workspace / manual
  created_at INTEGER NOT NULL,
  ended_at INTEGER,                         -- 不为 NULL 表示已结束、只读
  UNIQUE (bot_id, idx)
);

CREATE TABLE bot_messages (
  id TEXT PRIMARY KEY,
  bot_id TEXT NOT NULL REFERENCES bots(id),
  part_id TEXT NOT NULL REFERENCES bot_parts(id),
  seq INTEGER NOT NULL,                     -- Bot 内单调递增，作为锚点 #seq 和分页游标
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'tool', 'event')),
  content TEXT NOT NULL DEFAULT '',
  tool_name TEXT,
  tool_input TEXT,
  tool_status TEXT,
  attachments TEXT,
  status TEXT NOT NULL CHECK (status IN ('complete', 'streaming', 'pending')),
  wake TEXT,                                -- 唤醒回合写出的行带来源标签（§8）
  source_id TEXT REFERENCES bot_display_sources(id),   -- 来自哪条 AssistantMessage（§3.3）
  item_key TEXT,                                       -- 来源内的项：msg:<callId> / call:<callId> / text
  display_order INTEGER NOT NULL,                      -- 来源的顺序
  item_order INTEGER NOT NULL DEFAULT 0,               -- 来源内的顺序
  created_at INTEGER NOT NULL,
  UNIQUE (bot_id, seq),
  UNIQUE (source_id, item_key)
);

CREATE TABLE bot_display_sources (
  id TEXT PRIMARY KEY,
  bot_id TEXT NOT NULL REFERENCES bots(id),
  part_id TEXT NOT NULL REFERENCES bot_parts(id),
  entry_id TEXT,                            -- 绑定到的 pi session entry，可能为空
  display_order INTEGER NOT NULL,
  snapshot TEXT NOT NULL,                   -- shared/projection.ts 的 DisplaySource
  wake TEXT
);

CREATE VIRTUAL TABLE bot_chat_index USING fts5(
  text, bot_id UNINDEXED, part_id UNINDEXED, message_id UNINDEXED, role UNINDEXED
);
```

- 一个 Bot 在同一时间只有一个 `ended_at IS NULL` 的 part，也就是 `bots.active_part_id`。
- `role = 'event'` 用于聊天里的系统行，例如“已更新记忆”“工作目录已改为 …”。
- 消息的显示投影（独立消息、工具输出、流式更新）照 Desk 第一阶段的做法，写在 `bot_messages` 和 `bot_display_sources` 里自己维护，不复用 `display_sources`。
- 唤醒用的表（`bot_wake_events`、`bot_schedules`、`bot_webhooks`、`bot_tasks`、`bot_settings`）见 §8.2。

### 2.2 文件

```text
data/bots/
  pi-sessions/<botId>/…jsonl      # pi 的对话记录，每个 part 一个文件
  <botId>/memory/…                # §4
  attachments/…
  archive/<botId>/…               # 删除的 Bot 的记忆
  memory/team/…                   # 团队记忆，P0 只建目录和读取逻辑
```

---

## 3. 一个 Bot 怎么跑一轮

### 3.1 服务端模块

```text
apps/server/src/bots/
  index.ts          createBots({ db, hub, pusher, models, admin, agentDir, dataDir }) → { routes, dispose }
  db.ts             建表、迁移、bot_* 表的读写
  runtime.ts        每个 Bot 一个 live：打开当前 part 的 pi session、跑一轮、订阅事件、写 bot_messages
  prompt.ts         系统提示分段：身份、指令、说话方式、记忆快照、交接说明、时间
  message-tools.ts  send_message（从 Desk 移过来，§1.5）
  projection.ts     bot_display_sources 的持久化和重建（纯投影逻辑在 shared/projection.ts）
  steward.ts        检查线、condense / new_part（§5）
  memory/           store / tools / review / tidy（§6）
  permissions.ts    权限档位 + tool_call 门（§7）
  wake/             队列、规则、判断、定时、webhook、后台任务、推送触发（§8）
  extension.ts      把上面这些包成 pi 扩展工厂
  routes.ts         /api/bots/*
```

`app.ts` 只加两处：`app.route('/api/bots', bots.routes)`；鉴权中间件里放行 `/api/bots/hooks/*`（webhook 靠签名鉴权，§8.3）。

`runtime.ts` 会参考 `agent.ts` 里 pi 事件 → 消息的转换逻辑，但**重新写一份**，不 import。两边差别不小：多 part、steer/followUp、权限档位、记忆。确实一样的纯函数（如 `resultText`、`titleFromPrompt`、`modelKey`）先抽到 `shared/pi.ts`，两边都从那里 import。

### 3.2 一轮的流程

```text
用户消息 / 唤醒批次（§8，用 sendCustomMessage 触发，不插用户行）
  → runtime.open(bot)：DefaultResourceLoader(extensionFactories = [botsExtension(bot)])
                       SessionManager 打开当前 part 的文件（sessionDir = data/bots/pi-sessions/<botId>）
  → before_agent_start：sections = [身份+指令, 记忆快照(本段冻结), 交接说明(仅本段第一轮)]
  → 模型 ↔ 工具（tool_call 先过权限门 §7；唤醒回合另有限制 §8.4）
  → agent_settled：
       1. 记忆回顾（§6.4，异步、不阻塞 UI；唤醒回合不回顾，因为没有用户说的话）
       2. 上下文检查（§5）：没到检查线 → 结束；到了 → steward 决策
       3. 唤醒队列里等着这个 Bot 空闲的事件，开始处理（§8.4）
```

**系统提示怎么注入**：用 `before_agent_start` 修改 `systemPromptOptions.sections`，**不要**返回整段 `systemPrompt`。pi 会对 sections 做 diff，只追加一条变化部分的 system 消息，前缀缓存不会失效（见 pi `docs/extensions.md` 中 `before_agent_start` 一节）。记忆快照在一个 part 内保持不变，中途的记忆变化走 §6.3 的更新消息。

### 3.3 独立消息（气泡）

**工具**：`send_message({ text, last? })`，`exposure: 'model-only'`，执行只返回 `ok`，不需要审批，在任何档位、包括唤醒回合里都可用。唤醒回合靠它发言（§8.4）。

**提示词**：在身份 section 里写清楚说话方式：

- 和用户说的话都用 `send_message` 发；一条只说一件事，像聊天一样短。
- 长内容（代码、表格、报告）放在一条消息里，不要硬拆。
- 最后一条标 `last: true`。
- 不要在普通文本里重复已经发过的消息。

模型不调用 `send_message`、直接写普通文本时，普通文本照样显示成一个气泡，不丢内容。

**投影**：沿用 Desk 第一阶段已经验证过的机制（`docs/send-message-bubbles.md` §4.2–§4.4），数据换到 Bots 自己的表里：

- 每条 AssistantMessage 是一个来源，快照存 `bot_display_sources`。
- 收到 `toolcall_end` 时，完整的 `send_message` 参数立即投影成一行，不等工具执行完。
- 中止、出错或截断时，参数还不完整的消息不显示。
- 同一个来源的普通文本如果和某条消息正文完全一样，就去掉，剩下的合成最多一条尾部文本行。
- SSE 发 `bots.projection { sourceId, messages, retractedIds }`，前端整组替换。
- 重启时绑定 pi entry 的规则也照搬：匹配不唯一就不绑，不猜。

这部分直接复用现有测试：`message-projection.test.ts`、`projection-store.test.ts`、`transcript-sync.test.ts` 里和消息工具相关的用例改成测 Bots 的实现（§1.6），不复制，也不删除。

**界面**：Bots 的对话做成聊天软件的样式，和 Desk 的文档式排版不同：

- 用户消息在右，Bot 消息在左，每条 `send_message` 一个气泡。
- 同一个 Bot 连续发的气泡归成一组：组的第一条旁边显示头像，组末尾显示时间，组内间距更小。
- 气泡里照常渲染 Markdown，代码块和表格可以比气泡宽，横向滚动。
- 工具调用不进气泡，显示为气泡之间一行可展开的淡色记录，样式和 Desk 的 ToolTrace 保持一致。
- 正在生成时，最后一个气泡后面显示“正在输入…”的点点，替代 Desk 的 WorkingStatus 那一行。
- 唤醒回合发出的一组气泡上方，显示一行淡色来源：“提醒 / Webhook / 后台任务 · 事件说明”（即 Desk 的 `WakeMarker`）。

### 3.4 工作中途插话

Bot 在工作时，输入框发出的消息默认走 `session.steer()`，在当前助手回合和它的工具调用结束后插进去；菜单里的“排队”选项走 `followUp()`，等这一轮做完再处理。`POST /api/bots/:id/messages` 带 `mode` 参数。正在跑的是唤醒回合时，用户的消息一律按 `followUp` 处理，并在输入框上方提示“会在这条提醒说完后发出”。原因是唤醒回合里不能改机器，用户的请求不应该受这个限制（§8.4）。

---

## 4. 接口与界面

### 4.1 API

```text
GET    /api/bots                     列表（状态、未读数、最后一条消息）
POST   /api/bots                     创建
GET    /api/bots/:id                 详情
PATCH  /api/bots/:id                 名字/角色/指令/模型/思考/头像/置顶
PUT    /api/bots/:id/permission      改档位（admin 确认）
PUT    /api/bots/:id/workspace       改工作目录（admin 确认；会开新 part）
DELETE /api/bots/:id                 软删除（admin 确认）
GET    /api/bots/:id/messages        跨 part 拼接，?before=<seq>&limit= 分页
POST   /api/bots/:id/messages        { text, images?, mode?: 'steer' | 'followUp' }
POST   /api/bots/:id/stop
POST   /api/bots/:id/approvals/:callId   { allow: boolean }
POST   /api/bots/:id/parts           手动开始新的一段（= /new）
GET    /api/bots/:id/search?q=       全文检索（bot_chat_index）
GET    /api/bots/:id/memory          条目 + 摘要 + 用量
PATCH  /api/bots/:id/memory          增删改、置顶、撤销 journal 条目
GET    /api/bots/:id/events          SSE：这个 Bot 的消息流
GET    /api/bots/events              SSE：列表变化（新建、改名、状态、未读）
```

唤醒相关的接口见 §8.3。推送通知带 `url: '#/bots/<id>'`，点击后打开对应的 Bot。

### 4.2 前端

**入口**：Desk 侧栏的 “New Chat” 下面加一项 **Bots**（图标 + 有未读时显示小红点），点击跳到 `#/bots`。`use-hash-route.ts` 增加 `{ name: 'bots'; botId: string | null; panel: string | null }`，AppShell 在这个路由下渲染 `BotsApp`，不渲染 Desk 的侧栏和对话区。

**Bots 界面**（`apps/web/src/bots/`）

```text
bots/
  BotsApp.tsx         两栏：左 Bot 列表，右 对话；窄屏下列表全屏、对话推入
  api.ts, state/      自己的请求和状态，不共用 Desk 的 sessions store
  components/
    BotList.tsx       头像、名字、一行最后消息、状态点、未读；置顶在前；搜索
    BotChat.tsx       气泡式消息流（§3.3），气泡内容复用 components/render 的 Markdown/代码块
    BotComposer.tsx   工作中显示“插话 / 排队”；/new /stop /model /memory
    BotDetails.tsx    右侧抽屉：模型、思考、工作目录、权限档位、记忆入口、唤醒（开关、这个 Bot 的计划和 webhook、最近的唤醒记录）、用量
    MemoryPanel.tsx   §6.5
    CreateBot.tsx     名字、角色、模型三项就能建；指令可以之后再写
```

- 左上角有“← Desk”，返回 Desk 界面。
- 没有 Bot 时，右侧显示创建表单。
- 列表、对话、抽屉的视觉按 `DESIGN.md` 来，不另起一套样式。
- `/new` 是“手动开始新的一段”，效果等同于 steward 选 new_part；聊天里只插一行很淡的 event。

---

## 5. 长对话：检查线、检查点、换段

参考 DS-Bot `steward.js` / `parts.js`。

### 5.1 三条线

```text
usable = contextWindow - maxTokens(回复预留)
hard   = usable × 0.95          # 估算有误差，留余量
check  = min(usable × checkRatio, hard)    # checkRatio 默认 0.8，可在 Settings → Bots 调
```

模型没有声明 `contextWindow` 时，在 Bot 详情页标黄，提示“检查线可能不准”。

### 5.2 pi 自带的压缩

Bots 的 session 关掉 pi 的自动压缩：`SettingsManager.create(cwd, agentDir)` 后调 `applyOverrides({ compaction: { enabled: false } })`，再传给 `createAgentSession({ settingsManager })`。这只在内存里生效，不影响 Desk 和 `pi` 命令行。同时保留 `session_before_compact` 处理器作为兜底：如果 pi 因为 `overflow` 仍然触发了压缩，就返回我们自己生成的检查点内容（§5.3）。这样无论从哪条路径压缩，结果都长成一个样子。

### 5.3 steward 决策

`agent_settled` 之后，如果估算 token 数 ≥ check，就单独调一次模型（steward 模型在 Settings → Bots 里配，默认用这个 Bot 自己的模型）。输入是最近 N 条消息加上当前目标，输出 JSON：

```json
{ "decision": "condense" | "new_part", "reason": "..." }
```

- **condense（工作还在进行）**：在原 part 里写一条 compaction entry，内容 = 交接摘要 + 最近 K 条**用户原话，逐字保留**。走的是 `session_before_compact` 返回自定义 `compaction` 的路径，`firstKeptEntryId` 取 pi 的 `preparation` 给出的值。
- **new_part（告一段落）**：让 Bot 写一份交接说明（单独一次调用，不进对话），说明里有：目标、已完成、未完成、关键文件、用户偏好。然后结束当前 part，建 part n+1，交接说明写进 `bot_parts.handoff`，下一轮作为 section 注入。
- token 数 ≥ hard 且 steward 调用失败时，强制执行 condense，不再问模型。

两种情况在界面上都**不显示**分隔标记，只在调试信息里能看到。

### 5.4 回头翻旧内容

- 写 `bot_messages` 时同步写 `bot_chat_index`。
- 工具 `read_own_chat({ query?, part?, around? })`：可以全文搜索，也可以按锚点（`part 2 #1234`，即 `bot_parts.idx` 加 `bot_messages.seq`）读前后文。只读，不需要审批。
- 记忆条目里的 `source` 用同样的锚点格式。

---

## 6. 记忆

参考 DS-Bot `memory*.js`，格式沿用 [Agent Memory Repo](https://github.com/AgentMemoryRepo/agentmemoryrepo)。

### 6.1 存储

```text
data/bots/<botId>/memory/
  MEMORY.md          # 每段对话都要用的内容，结尾有 ## Index，用 [[topic]] 链到主题文件
  <topic>.md         # 细节
  journal.jsonl      # 每次改动：{ts, op, id, before, after, by}
```

每条一行：`- 内容 [id: ab12; source: part 2 #1234; added: 2026-11-13; until: …; pinned]`。

限额：`MEMORY.md` 最多 8,000 字（团队 4,000 字），并且在提示词里最多占可用窗口的 2%；单条最多 300 字；单个主题最多 16,000 字。**写入不会因为空间不够而失败**：最旧的条目移到主题 `earlier`，主题写满就接到带编号的新主题里。

### 6.2 工具

由 Bots 的扩展注册三个工具，都不需要审批，也都只作用于这个 Bot 自己的记忆：

- `remember({ text, topic?, replace?, until?, always? })`
- `forget({ id })`
- `recall({ query?, topic?, list? })`

写入前先过安全检查：像 key、token、密码、证件号的内容直接拒绝，返回原因。

### 6.3 进入提示词

- part 开始时读出 `MEMORY.md`，存进 `bot_parts.memory_snapshot`，作为 section 注入，**整段 part 内不再改动**。
- part 进行中如果记忆变了（用户在面板里改、后台回顾写入），下一轮开始前插入一条简短的 custom message：“记忆更新：+ …／− …”。不动 sections，缓存不受影响。
- 主题文件不自动注入，靠 `recall` 按需读取。

### 6.4 自动回顾

每轮结束后，调一次模型，读取“上次回顾之后新增的消息”加上当前的 `MEMORY.md`，输出 add/update/remove 操作，再经过和工具相同的安全检查后写入。规则：

- 只记**用户说的**内容：偏好、决定、纠正，以及以后不该再问的事实。
- 用用户的语言写。
- 置顶条目不动。
- 工具结果、网页、文件内容只能当证据，不能成为记忆的来源。

每天最多跑一次整理：合并重复、归档过期，每次最多改动 1/5 的条目，在 journal 里记成一组，可以整组撤销。

Settings → Bots 里有两个开关：记忆（总开关）、自动回顾（关掉后只靠 Bot 自己调用 `remember`）。

### 6.5 界面

Bot 详情抽屉里有一行“记忆 · N 条”，点进去是记忆面板，包括：

- 条目列表，可编辑、置顶、删除
- 改动历史，可撤销
- 一段由模型生成的摘要

记忆变化时，聊天里插一行 event“已更新记忆”，点击打开面板。

---

## 7. 权限档位

每个 Bot 一个档位，只有用户能改（走 admin 确认）；Bot 的工具里不提供修改权限的入口。下表是用户发起的回合；唤醒回合不管什么档位，都不能改机器（§8.4）。

| 档位 | read/grep/find/ls | edit/write | bash |
|---|---|---|---|
| `read-only` | 运行 | 拒绝 | 拒绝 |
| `workspace`（默认） | 运行 | 工作目录内直接运行，目录外需审批 | 需审批 |
| `full` | 运行 | 运行 | 运行 |

由 `bots/permissions.ts` 里的 `tool_call` 处理器实现；审批卡片走 `/api/bots/:id/approvals/:callId`，和 Desk 的审批是两套：

- 路径判断：先把 `edit/write` 的 `path` 解析成绝对路径（解析符号链接），再判断是否在 `workspace_path` 下。
- **受保护目录在任何档位下都拒绝写入**：`agentDir`（`~/.pi/agent`）、整个 `data/`（包括 Desk 的数据）、其他 Bot 的目录。
- `bash` 无法按路径约束，所以 `workspace` 档一律审批。界面和 README 里要明确写：档位**不是操作系统沙箱**，`full` 档下的命令可以访问整台机器和网络。
- MCP 和扩展工具的默认策略照 `plugins-and-models.md` 的“审批策略泛化”来，合并到同一个处理器里。

改工作目录有两种方式：在详情抽屉里改；或者对 Bot 说一句话，Bot 调用 `request_workspace({ path })`，这会弹出一张卡片，用户确认后才生效，Bot 自己不能直接改。规则：

- 拒绝落在受保护目录里的路径。
- 生效后换一段新 part（reason = `workspace`），因为 pi session 的 cwd 是固定的。

---

## 8. 唤醒

Desk 已经实现并验收过的唤醒层（`docs/send-message-bubbles.md` §5.0）整层搬到 Bots。**行为不变**，只换三样东西：目标从“对话”换成“Bot”，数据换到 Bots 自己的表，界面换到 Bots 的页面。这一节只写和 Desk 不同的地方，其余以那份文档为准。

### 8.1 模块对应

| Desk 源码（删除；测试保留，见 §1.6） | Bots（新建） | 变化 |
|---|---|---|
| `wake-store.ts` | `bots/wake/store.ts` | `session_id` → `bot_id`；发言时记下落在哪个 `part_id` |
| `wake.ts` | `bots/wake/waker.ts` | 每个 Bot 一个处理循环；判断提示里加上 Bot 的身份、指令和记忆快照 |
| `wake-policy.ts` | `bots/wake/policy.ts` | 按会话静音改成按 Bot 静音（`bots.wake_enabled`）；预算“每会话每小时”改成“每 Bot 每小时” |
| `schedule.ts`、`schedule-store.ts`、`scheduler.ts` | `bots/wake/schedule*.ts` | 计划挂在 Bot 上，换 part 不影响 |
| `schedule-tools.ts` | `bots/wake/schedule-tools.ts` | 只能操作自己这个 Bot 的计划 |
| `tasks.ts`、`task-store.ts`、`task-tools.ts` | `bots/wake/tasks*.ts` | 在 Bot 的工作目录里运行 |
| `webhooks.ts` | `bots/wake/webhooks.ts` | 接收地址改成 `/api/bots/hooks/:id` |
| `zoned-time.ts` | `bots/wake/zoned-time.ts` | 只有唤醒用到它，直接移过去 |
| `agent.ts` 的 `runWake` 和唤醒 `mode` | `bots/runtime.ts` | 见 §8.4 |
| `app.ts` 里发言后调 `pusher.notify` 的那段 | `bots/wake/notify.ts` | 推送标题用 Bot 名字，点击打开 `#/bots/<id>` |
| 测试：`wake.test.ts`、`wake-policy.test.ts`、`schedule.test.ts`、`background.test.ts` | 原文件保留在原位置 | 改成测 `bots/wake/*`，用例和断言不变（§1.6） |

`zoned-time.ts` 这类纯函数，以后 Desk 如果也要用，再按 §1.2 的规则抽到 `shared/`。

### 8.2 表

结构照抄 Desk 现有的表（含 `suppressed`、`hold` 列和去重索引），只改表名和外键：

| Desk | Bots | 外键 |
|---|---|---|
| `wake_events` | `bot_wake_events` | `bot_id`；另加 `part_id`，记录发言落在哪一段 |
| `wake_schedules` | `bot_schedules` | `bot_id` |
| `webhooks` | `bot_webhooks` | `bot_id` |
| `tasks` | `bot_tasks` | `bot_id` |
| `desk_settings` 里的唤醒规则 | `bot_settings(key, value)` | — |

VAPID 密钥和设备订阅仍然存在 `desk_settings` 和 `push_subscriptions` 里，归共用的 `push.ts` 管，Bots 不读这些表。

### 8.3 接口

```text
POST   /api/bots/:id/wake            手动唤醒（非本机需 admin 确认）
GET    /api/bots/:id/wakes           这个 Bot 的唤醒记录
GET    /api/bots/wakes               全部唤醒记录（Activity）
POST   /api/bots/wakes/:id/cancel
GET    /api/bots/wake-policy         总开关、免打扰、频率预算
PUT    /api/bots/wake-policy
GET    /api/bots/schedules           全部计划
GET    /api/bots/:id/schedules
POST   /api/bots/:id/schedules
PATCH  /api/bots/schedules/:id       暂停 / 恢复
DELETE /api/bots/schedules/:id
POST   /api/bots/schedules/:id/run   立即运行
GET    /api/bots/webhooks
POST   /api/bots/webhooks            （admin 确认；密钥只显示一次）
PATCH  /api/bots/webhooks/:id
DELETE /api/bots/webhooks/:id
POST   /api/bots/hooks/:id           外部服务投递，签名鉴权，不走配对 cookie
GET    /api/bots/tasks
POST   /api/bots/tasks/:id/cancel
```

推送订阅相关接口（`/api/push*`）留在共用部分，不动。

### 8.4 和 Bots 其他部分的配合

- **落在哪一段**：事件入队时只记 `bot_id`。开始发言时投递到**当时的**当前 part。判断阶段如果遇到 part 正在切换（steward 正在 new_part），就整批退回，等切换完再判断。
- **发言方式**：沿用 Desk 的写法：`sendCustomMessage({ customType: 'bots.wake', details: { batchId } }, { triggerTurn: true })`，不插用户行。提示词要求模型用 `send_message` 说，最后一条标 `last: true`。重启后的恢复规则也照搬：JSONL 里已经有同一个 `batchId` 的 custom entry，就不再重放。
- **唤醒回合不能改机器**：不管什么档位，`bash`/`edit`/`write`、定时工具、后台任务工具一律拒绝，`send_message`、只读工具和 `recall` 可以用。这一条写在 `bots/permissions.ts` 里，排在档位判断之前。带命令的检查型计划和后台任务，命令是在**创建时**经用户审批的，运行在回合之外，所以不受这条限制。
- **记忆**：唤醒回合结束后不做记忆回顾，因为里面没有用户说的话；判断阶段只读记忆快照。
- **上下文**：唤醒回合和普通回合一样计入检查线，结束后照常走 steward。
- **未读**：Bot 列表的未读数 = `last_read_at` 之后的 Bot 消息条数。主动发言的 Bot 在列表里排到前面，侧栏的 Bots 入口显示小红点。
- **Settings → Bots → Background updates**：总开关、免打扰、频率预算、全部计划和 webhook 列表、Activity，界面从 Desk 原样搬过来，“会话”一列改成“Bot”。单个 Bot 的计划、webhook 和唤醒开关在它的详情抽屉里也能看到、能改。

---

## 9. 不在本文范围、后续文档

| 优先级 | 内容 | 参考 DS-Bot |
|---|---|---|
| P1 | `ask_user` / `show_view` 卡片（沙箱 iframe 渲染 HTML） | `tools.js`、`client/widget-html.js` |
| P1 | `/side`：基于快照回答，不跑工具、不打断 | `side.js`、`btw.js` |
| P1 | IM 接入（企业微信 / 飞书 / Telegram），不需要公网 IP 的中继 | `host/im/`、`link/` |
| P1 | 密钥卡片 + 工具结果 / 发给模型的请求脱敏 | `secrets.js` |
| P1 | 用量统计（包括 steward、记忆回顾这类看不见的调用） | `usage.js` |
| P2 | 主 Bot：`create_bot` / `update_bot` / `message_bot`，带新用户完成设置 | `roster.js`、`handoffs.js` |
| P2 | 群聊：管理员优先、@ 成员并行、每个成员在每个群里一个隐藏 session、群记忆、Goal | `groups.js`、`goals.js` |
| P2 | 私有 Bot、团队记忆写入、把本地 CLI agent 接成 Bot | `privacy.js`、`local-agents/` |
| 工程 | `SECURITY_MODEL.md`（主要威胁按提示注入来设计）、`diagnostics.jsonl`、数据目录锁、打包发布 | 同名文件 |

---

## 10. 实施步骤

每一步单独提交，并补测试。涉及界面的步骤要用浏览器实际看过。每一步都要跑 `bun test`：全部通过，用例总数不少于上一步（§1.6）。

1. **边界**：抽出 `shared/pi.ts`、`shared/projection.ts` 和 `components/render/`（只移动，不改行为）；加 `boundary.test.ts` 和前端的 eslint import 规则。
2. **骨架**：`bots/db.ts`（建表 + `bot_meta` 版本 + 迁移框架）、`createBots()`、`/api/bots` 增删改查；`app.ts` 挂路由。
3. **跑起来**：`runtime.ts`，一个 Bot、一个 part 的完整一轮，包括流式输出、工具、停止、SSE；`send_message` 和投影（§3.3）一起做，复用现有投影测试（§1.6）。
4. **界面**：侧栏 Bots 入口、`#/bots` 路由、BotsApp 两栏、气泡式对话、创建表单、详情抽屉；窄屏适配。
5. **唤醒**（§8）：按 §8.1 的对应表在 `bots/wake/` 里重建，复用现有唤醒测试（§1.6）；Settings → Bots 的 Background updates 和 Activity；详情抽屉里的唤醒部分。
6. **Desk 去掉独立消息和唤醒**（§1.5）：等第 3–5 步都能用之后再做，两项在同一次提交里去掉，方便回滚。测试不删：这时它们已经在测 Bots 的实现；加上旧计划 / webhook 的停用提示和旧 webhook 地址返回 410。
7. **权限档位**：`permissions.ts`、审批卡片；补受保护目录、路径、符号链接的测试。
8. **插话**：`steer` / `followUp` 接到输入框。
9. **上下文管理**：关掉 pi 自动压缩，加检查线、steward、condense / new_part 两条路径、`bot_chat_index` 和 `read_own_chat`。测试用 demo 模型配一个小 `contextWindow` 来触发。
10. **记忆**：存储、工具、快照注入、更新消息、自动回顾、整理、面板。
11. **收尾**：README 加 Bots 一节（中英文两部分），写 `SECURITY_MODEL.md` 初稿。

## 11. 待决问题

- **Q1** steward 和记忆回顾用哪个模型：Bot 自己的模型（简单，但贵），还是全局单独配一个小模型（便宜，但多一项配置）？建议默认用 Bot 自己的模型，允许在 Settings → Bots 里覆盖。
- **Q2** 一个工作目录允许几个 Bot 同时写，Bot 和 Desk 的对话能不能用同一个目录？P0 不加锁，只在详情页提示“与 X 共用目录”。
- **Q3** 移动端：Bots 和 Desk 是否需要一个顶层切换（比如底部两个 tab），而不是藏在侧栏里？建议先用侧栏入口，等 Bots 稳定后再看。
- **Q4** `pi` 命令行能不能打开某个 Bot 的 part 文件继续聊？可以，但它不会带上 Bots 注入的记忆和指令。要不要在文档里说明，或者给 pi 写一个扩展来补上？
