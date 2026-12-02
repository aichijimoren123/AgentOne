# SQLite 写入：单写进程、流式合并写、写失败不崩

状态：4.1–4.3 已实施；4.4 未做  
关联：`apps/server/src/chat/MESSAGE-PROJECTION.md`（显示投影）、`docs/plan/hub-and-terminals.md`  
参考：Lody（`github.com/LodyAI/Lody`）的 `apps/cli/src/lib/message-handler.ts`（ACP 更新缓冲与批量写）、`packages/shared/src/node/local-cli-host-lease.ts`（单实例租约）、`.agents/docs/failure-containment.md`、`.agents/docs/sessions-live-status.md`

## 1. 问题

现象：

1. 服务日志里出现 `SQLiteError: database is locked`（`SQLITE_BUSY`），随后整个服务退出，所有会话一起断。
2. 切换会话时提示 “The agent is still working in this chat”，但看不到底层在做什么，也看不出是不是已经卡死。

已经查明的原因：

| # | 原因 | 证据 |
| :- | :- | :- |
| 1 | **同一个库被多个服务进程同时打开**。`~/.agentone/agent-desk.sqlite` 当时有 3 个进程在用：正在用的 dev server（85727），以及两个之前调试时用 `--preload /tmp/trace.ts` 起的、父进程已退出的孤儿进程（44277、50276）。孤儿进程里的 scheduler、task runner、wake 仍在定时写库 | `lsof ~/.agentone/agent-desk.sqlite*` |
| 2 | **先读后写的事务一撞上别的进程写入就立即失败**。`recordDisplaySource` 等事务先读再写，期间只要别的连接提交过写入，就得到 `SQLITE_BUSY_SNAPSHOT`，不等 `busy_timeout`，直接抛错 | `/tmp/b12.ts`：另一连接写入只占几微秒，本连接 0.0ms 失败 |
| 3 | **写库异常会让进程退出**。`void runTurn()`、`runWake`、`runCompaction` 的 `finally` 里还要写库，失败就变成没人处理的 rejection；Bun 遇到未处理 rejection 或定时器、子进程回调里的同步异常都会退出进程 | `/tmp/b8.ts`、`/tmp/b9.ts`：exit 1 |
| 4 | **流式输出每个 token 都重写一次整条消息**。`message_update` 没有节流，每次都把“到目前为止的整条消息快照”写进 `display_sources` 并重建消息行，一条回复要写几百到上千次。工具输出有 200ms 节流，文本没有 | `agent.ts:372`（`handleEvent` 的 `message_update` 分支） |
| 5 | **“正在运行”只是内存里的一个布尔**（`running` Set），不带开始时间和当前阶段，409 提示里也没有 | `agent.ts:796` |

不是原因的：

- **“一个文件所以不能并发”**：在一个进程、一个连接里，模拟 20 个会话同时流式输出、每个 token 写一次，共 4000 次写入，0 错误，最慢一次 6ms（`/tmp/b14.ts`）。原因是 `bun:sqlite` 是同步调用、JS 是单线程，每个事务同步执行完才让出，事务之间不会交错；慢的是等模型，而等模型是异步的。
- **SQLite 写得慢**：单次 `recordDisplaySource` 约 0.02–0.05ms（`/tmp/bench-projection.ts`）。

另外一个实测结论：另一个**进程**持有写锁时，`busy_timeout` 的等待是同步的，会冻住整个事件循环（`/tmp/b13.ts`：阻塞 1014ms，这期间定时器只跑了 1 次）。所以靠 `busy_timeout` 解决不了多进程问题，只能**保证一个库只有一个写进程**。

## 2. 已确认的决定

| # | 问题 | 结论 |
| :- | :- | :- |
| 1 | 要不要拆库（每个会话一个库）、加连接池 | **不拆，不加**。单进程单连接是 SQLite 最快、最没有锁冲突的用法。拆库会让会话列表、wake 调度等跨会话查询都变复杂 |
| 2 | 流式内容先放内存，**等消息结束才写**，还是**定时批量写** | **定时批量写**（照 Lody）：第一批 10ms，之后每 100ms 一批。好处：打开会话、刷新页面仍然直接读库（最多落后 100ms），不需要把内存里正在输出的内容拼进快照；崩溃最多丢 100ms 的内容 |
| 3 | 单实例保护怎么做 | 在数据目录里**监听一个 Unix socket** 作为租约（照 Lody 的 Host lease）。进程死了操作系统会自动断开监听，不会有 pid 文件残留、误判“有人在跑”的问题。已验证：第二个进程被拒绝；`kill -9` 后留下的 socket 文件能被识别并接管 |
| 4 | 要不要把事务都改成 `.immediate` | **不改**。保证只有一个写进程之后，这类冲突不会出现；`.immediate` 只在多进程时才有用，而那时 `busy_timeout` 又会冻住事件循环 |

> 试过但放弃：用一个单独的 SQLite 文件做 `PRAGMA locking_mode = EXCLUSIVE; BEGIN EXCLUSIVE` 当锁，第二个进程照样拿到了锁，不可靠。

## 3. 现状：消息怎么写进 SQLite

两处存储：

- pi 的对话记录：`~/.agentone/pi-sessions/…/*.jsonl`，**每个会话一个文件**，由 pi SDK 自己写，是模型上下文的最终依据。
- 界面数据：`agent-desk.sqlite` 的 `sessions`、`messages`、`display_sources`，由我们从 pi 的事件转换而来（投影）。

写入时机：

| 时机 | 位置 | 写库 |
| :- | :- | :- |
| 用户发消息 | `startTurn`（`agent.ts:779`） | `INSERT messages`（user）、`UPDATE sessions SET status='working'` |
| `message_start` | `handleEvent` | `INSERT display_sources` |
| `message_update`（**每个 token**） | `projectAssistant` → `recordDisplaySource` | 一个事务：`UPDATE display_sources SET snapshot`（整条消息）→ 读出这个 source 的行 → 逐条 `INSERT`/`UPDATE messages` → `DELETE` 撤回的行 |
| `message_end` | 同上 | 同上，最终状态 |
| pi 把条目写进 JSONL 之后 | `bindSources` → `rebindDisplaySource` | `UPDATE entry_id` + 重建 |
| 工具开始 / 审批 / 进度 / 结束 | `ensureToolMessage`、`approvalGate`、`updateToolMessage` | `INSERT` / `UPDATE messages`（进度有 200ms 节流） |
| 一轮结束 | `runTurn` 的 `finally` | 同步游标、`status='settled'` |
| 打开会话、建立 SSE | `syncSessionFromPiFile` | 文件没变：不写；末尾追加：逐条插入；其他情况：一个事务里删掉这个会话全部消息再重新插入 |

## 4. 方案

分四步，每步单独提交，每步都跑 `bun run check`。

### 4.1 一个库只允许一个写进程（租约）

新文件 `apps/server/src/db/lease.ts`：

```ts
export type DeskLease = { release(): Promise<void> }
export type LeaseHolder = { pid: number; startedAt: number; role: string }
/** 拿到租约，或返回正在占用的进程。 */
export async function acquireLease(socketPath: string, role: string):
  Promise<{ ok: true; lease: DeskLease } | { ok: false; holder: LeaseHolder | null }>
```

流程（已用 `/tmp/lease.ts` 验证）：

1. socket 文件存在就先连一下：能连上、读到对方的 `{pid, startedAt, role}`，说明有人在用，返回 `ok: false`。
2. 连不上，说明是死进程留下的文件，删掉。
3. `listen(socketPath)`，有人连上来就回一行自己的 JSON，然后断开。
4. `release()`：关闭监听并删除文件。进程退出时由操作系统兜底。

接入 `apps/server/src/index.ts`：

- **在打开数据库之前**拿租约：standalone 和 terminal 用 `<dataDir>/desk.sock`；hub 用 `<dataDir>/hub.sock`。hub 和 terminal 跑在同一台机器上用的是不同的库，两者互不影响。
- 拿不到就打印 “Another Agent Desk (pid 85727, standalone, started 14:24) is already using ~/.agentone. Stop it first.”，然后 `exit(2)`。
- Unix socket 路径在 macOS 上最长约 104 字节。超长时改用 `os.tmpdir()/agentone-<dataDir 的 sha1 前 12 位>.sock`。
- `createApp` 不拿租约。测试在同一个进程里反复 `open()` / `close()`，不受影响。
- `bun --watch` 重启后 PID 不变（dev server 85727 跑了几个小时、重启过多次，PID 一直没变），推测是 `execve`：旧的监听会随之关闭，新进程把 socket 文件当作死进程留下的处理，正常接管。实现时要实际验证一次。

可选：遇到 `SQLITE_BUSY` 时用 `lsof` 把打开这个库的进程记进日志，每 60 秒最多一次（照 Lody 的 `sqlite-lock-diagnostics.ts`）。这次排查就靠手动 `lsof` 才找到孤儿进程。

### 4.2 写库失败不让进程退出

1. `index.ts`：`process.on('unhandledRejection')`、`process.on('uncaughtException')` 记日志，不退出（见第 7 节待确认 1）。
2. `agent.ts`：
   - `void runTurn(...)`、`void runCompaction(...)` 加 `.catch(log)`。
   - `runTurn`、`runWake`、`runCompaction` 的 `finally`：**先** `running.delete`、处理 `queued`，**再**写库；每处写库包一层 `safely(label, fn)`，失败只记日志，保证内存状态一定被清掉。
3. `tasks.ts` 子进程 `close` / `error` 回调里的 `finishTask` / `report` 加 try/catch，失败后照常 `pump()`。
4. `scheduler.ts` 的 `check()`、`wake.ts` 的定时回调：整体包 try/catch，出错照常重新设定时器。
5. `openDatabase` / `openHubDatabase` 加 `PRAGMA busy_timeout = 250`，只用于容忍外部临时打开库的工具（如 `sqlite3` 命令行）。设短一些，避免冻住事件循环。

### 4.3 流式写入合并（核心改动）

`Live` 增加：

```ts
/** 还没写进库的最新快照，按 source 存。只保留最新一份：快照是整体覆盖的。 */
pending: Map<string, DisplaySource>
flushTimer: ReturnType<typeof setTimeout> | null
/** 这个 source 是否已经写过第一批（第一批 10ms，之后 100ms）。 */
flushedSources: Set<string>
flushFailures: number
```

`handleEvent` 的改动：

| 事件 | 现在 | 改后 |
| :- | :- | :- |
| `message_start` | `createDisplaySource`（写库） | 不变 |
| `message_update` | `recordDisplaySource` + 推 SSE | 只算快照（纯计算），放进 `pending`，安排一次写入：这个 source 第一批 10ms，之后 100ms；已经安排过就不重复安排 |
| `message_update` 且是 `toolcall_end` | 同上 | **立即写入**。保证 `send_message` 在参数完整时马上显示（已有测试 “a message appears at argument completion before message_end”），工具行也要在执行前拿到 id |
| `message_end` | 写最终状态 | 放进 `pending` 后**立即写入**，取消定时器，再记 `pendingBindings` |
| 空回复静默结束（`emptyFailure` 分支） | 直接 `recordDisplaySource` | 也走 `pending` + 立即写入 |

写入函数 `flush(sessionId, live)`：

- 依次取 `pending` 里的每个 source 调 `recordDisplaySource`，成功就推 `projection` 事件、更新 `live.tools`，并从 `pending` 删掉。
- 失败：快照留在 `pending`，`flushFailures++`，按 100ms × 2^(n-1) 重试，最长 1.6s；**连续失败 5 次就停止自动重试**，等下一个事件或一轮结束时再写（照 Lody，不无限重试）。
- 成功一次就把 `flushFailures` 清零。

顺序保证（照 Lody 在审批和一轮结束前先清空队列的做法）：

- `bindSources` **跳过仍在 `pending` 里的 source**。否则 `rebindDisplaySource` 会用库里较旧的快照重建，把更新的内容盖掉。
- `approvalGate`、`tool_execution_start` 之前先 `flush`。正常情况下这时已经没有待写内容，所以几乎没有开销。
- `runTurn`、`runWake`、`runCompaction` 结束、写 `settled` 之前：清空 `pending`，最多重试 5 轮（总共约 3 秒）。还失败就记日志后放弃，库里留下的是最后一次写成功的内容，状态是 `streaming`，下次启动时 `recoverDisplaySources` 会把它标成中断。
- `closeSession`、`dispose`：清掉定时器，尽量写一次。

不变的部分：

- 前端协议不变。`projection` 事件本来就是“替换一个 source 的全部行”（见 `MESSAGE-PROJECTION.md`），只是频率从每个 token 一次降到最多每 100ms 一次。
- `GET /messages` 和 SSE 首次连接的快照直接读库，最多落后 100ms，后面的 `projection` 事件会补齐。
- pi 的 JSONL 不受影响。

效果预估：每条回复的 `display_sources` 写入次数，从 token 数（几百到上千次）降到 `输出时长 / 100ms + 3` 次左右；WAL 文件也不会因为反复重写整条消息而膨胀。

### 4.4（可选）能看到“正在跑什么”

- `running: Set<string>` 改成 `Map<string, { kind: RunKind; startedAt: number; phase: Phase }>`，`Phase` 是 `'starting' | 'model' | 'tool' | 'approval' | 'compaction'`，工具阶段带上工具名。阶段只记在内存里，由 `handleEvent` 更新。
- 409 提示改成：“The agent has been working in this chat for 3m (running bash). Wait for it or stop it first.”，响应体里带上 `{ startedAt, phase, toolName }`。
- `SessionDTO` 增加 `run: { startedAt, phase, toolName } | null`，阶段变化时推一次 `session` 事件（每轮只有几次）。界面上在标题栏显示“运行中 · bash · 3 分钟”，旁边放 Stop。
- 照 Lody 的做法：界面上“是否在运行”只看内存状态，不看库里的 `status`。

## 5. 测试

按 `AGENTS.md`：不删、不跳过现有测试，用例总数只增不减。

| 步骤 | 新增测试 | 位置 |
| :- | :- | :- |
| 4.1 | 拿到租约；同一路径再拿返回占用者的 pid；释放后能再拿；残留的 socket 文件（监听关了但文件还在）能被接管；超长路径改用 tmpdir | `db/lease.test.ts` |
| 4.2 | `setSessionStatus` 在 `finally` 里抛一次 `SQLITE_BUSY`：`isBusy` 变回 false，下一条消息能正常发，没有未处理的 rejection（测试里注册监听断言为 0） | `app.test.ts` |
| 4.2 | 任务结束时 `finishTask` 抛错：runner 继续工作，排队中的任务照常启动 | `tasks` 的测试 |
| 4.3 | 用 faux provider 输出约 200 个 token：替换 `db.query` 统计 `UPDATE display_sources SET snapshot` 的次数不超过上限，最终内容完全一致 | `app.test.ts` |
| 4.3 | 前 k 次快照写入抛 `SQLITE_BUSY`：这一轮正常结束，最终内容正确，会话变为 `settled` | `app.test.ts` |
| 4.3 | 流式输出中途 `GET /messages` 能看到已经写入的部分（最多落后一批） | `app.test.ts` |
| 4.4 | 运行中再发消息，409 响应体里带 `startedAt` 和 `phase` | `app.test.ts` |

需要特别确认仍然通过、且断言不改的现有测试：

- `a message appears at argument completion before message_end; abort never reveals a partial next call`
- `local message tool is loaded, renders separate rows, and keeps the Pi transcript canonical`（SSE 回放结果要和最终消息一致）
- `automatic retries keep attempt sources separate …`
- `chat/projection-store.test.ts` 全部

## 6. 提交拆分

1. `feat(db): one desk process per data folder`：4.1
2. `fix(server): a failed write no longer stops the desk`：4.2
3. `perf(agent): write streamed replies in batches`：4.3
4. `feat(chat): show what a working chat is doing`：4.4（可选）

## 7. 已确认 / 实施记录

1. `unhandledRejection`、`uncaughtException`：只记日志、不退出（`index.ts` 的 `logUncaughtErrors`）。
2. 批量写：第一批 10ms，之后 100ms；失败按 100ms → 1.6s 退避重试，连续 5 次后停，等下一次变化或这一轮结束再写。
3. 一轮结束时还写不进去：最多重试约 3 秒（`drainWrites`），然后记日志放弃；下次启动由 `recoverDisplaySources` 标成中断。
4. 4.4 这次不做。
5. 两个孤儿进程已停掉（需要 `kill -9`：`/tmp/trace.ts` 收到 SIGTERM 只记日志不退出）。

实施中和方案不同、或方案里没写到的：

- **租约验证**：`bun --watch` 重启时进程号不变，新进程能接管 socket，实测连续重启两次正常；第二个实例被拒绝，exit 2，提示占用者的 pid。hub 和 desk 用不同的租约（`hub.sock` / `desk.sock`）。`terminal join` 不拿租约。
- **定时任务**：原来遇到任何错误都会把这个定时任务**暂停**，`SQLITE_BUSY` 也一样。改为数据库忙时不暂停，5 秒后重试（`db/sqlite-errors.ts` 的 `isBusyError`）。
- **`bindSources`**：跳过还没写入的 source（否则会用库里较旧的快照重建）；单个绑定失败不再中断整个事件处理，留到下一个事件再试。
- **关闭中**：agent `dispose` 之后，还在收尾的 turn 不再写库（测试关闭 desk 后，进行中的 turn 曾往已关闭的库写）。
- **`busy_timeout = 250`**：两个库都加了，只为容忍外部工具临时打开库。
- 测试用的 `fixtures/busy-db.ts`：`failWrites` 让指定 SQL 像被锁住一样抛 `SQLITE_BUSY`，`countWrites` 统计执行次数。

结果（同一条约 150ms、300 个 token 的回复）：`display_sources` 快照写入从 **78 次降到 3 次**。测试 172 → 184，新加的测试在旧代码上都会失败（快照写入除外：旧代码每个 token 都重写，失败几次后续也会盖回来）。

## 8. 不做

- 拆库、连接池、把 SQLite 放进 worker 线程。
- 等消息结束才写（改为定时批量写，见第 2 节第 2 条）。
- 事务统一改成 `.immediate`（见第 2 节第 4 条）。
- 改前端协议。
