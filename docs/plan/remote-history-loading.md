# 远程历史加载（分页 / 分层）方案

状态：已实施（列表与正文拆开、最近优先分页、摘要 / 全文分层）  
日期：2026-12-05  
关联：`docs/plan/hub-and-terminals.md`（中心只转发、对话留在终端）  
参考：[Codex app-server](https://learn.chatgpt.com/docs/app-server)

## 1. 目标

远程路径（浏览器 → 香港中心 `https://xbots.now` → Cloudflare Tunnel → 宿主机终端）打开会话列表和长对话时太慢。对话、项目目录和 Pi 记录仍在终端本机；中心只做调度与转发，**不把聊天库搬到中心**。

Codex 感觉快，主要不是网更近，而是 [app-server](https://learn.chatgpt.com/docs/app-server) 默认就用分页、分层历史：列表只给轻量字段，正文按页、按需取，恢复会话也可以先不要历史。我们要在 **hub ↔ 终端** 这条链路上采用同样的**加载语义**，而不是整套换成 Codex 协议，也不替换 Pi。

目标体验：

1. 打开远程机器时，先出现轻量会话列表（标题、预览、时间、以及已有的在线 / 运行状态）。
2. 打开一条对话时，先出现**最近**的若干轮，立刻能读、能继续发。
3. 更早的历史在向上滚动时按需加载。
4. 长工具输出等完整条目正文，需要时再拉；列表 / 首屏可以用摘要或不带正文。
5. 恢复会话继续聊，不必先把整段历史推到浏览器。

## 2. 现状（以仓库真实接口为准）

中心模式下，网页经 `node()` 把终端相关请求挂到 `/api/terminals/:tid/...`，由中心按 `hub-and-terminals.md` 的 WebSocket 帧转发给终端原有 HTTP / SSE。

| 路径 | 行为 |
| :--- | :--- |
| `GET /api/sessions` | `discoverPiSessions`：扫 Pi 会话目录并可能同步，再返回会话列表 |
| `GET /api/sessions/:id/messages` | `syncSessionFromPiFile` 后返回 `{ session, messages: listMessages(...) }`，**一次全量** |
| `GET /api/sessions/:id/stream` | SSE；连接时 `initial` 推一条 `snapshot`，内容同样是**整表** `listMessages` |
| 前端 `useSessionStream` | 每次（重）连都以完整 `snapshot` 作为权威状态 |

`listMessages` 按 `display_order` / `item_order` 从旧到新取出该会话全部消息行。没有 cursor、没有「只要最近 N 条」、也没有「摘要 / 全文」档位。

**瓶颈假设（尚未实测）**：打开远程终端后，打开会话仍走「一次把全文塞进 snapshot」这条路径；大 payload 经中继时，首屏可交互时间会明显变长。第一步先量真实远程路径上时间花在哪（payload 体积、终端磁盘 / 会话同步、中心转发、前端等完整 body），再改加载协议。

## 3. 向 Codex 学什么（语义，不是整协议搬迁）

以下名称来自官方 app-server 文档，用来对照加载语义；**不是**要把 AgentOne 的路由改成这些方法名。

| Codex 行为 | 要点 |
| :--- | :--- |
| `thread/list` | 历史 UI 用的便宜列表：标题 / 名、预览、时间戳、运行状态；默认最新优先；`nextCursor` 分页；过滤（如 `sectionId`、`excludedThreadIds`）在分页前生效 |
| `thread/read` | 读已存元数据，不 resume、不订阅；不把线程装进内存，也不发 `thread/started` |
| `thread/turns/list` | 不 resume 也能翻已存 turns；默认**最新优先**，用 `nextCursor` 取更早；另有 `backwardsCursor` 可反向；`itemsView`：`notLoaded`（省略 items）/ `summary`（默认）/ `full` |
| `thread/items/list` | 分页取持久化 item 正文，可限在某个 `turnId`；默认最旧优先；支持 cursor 与 item 锚点 |
| 持久本地线程 | 默认走分页历史；面向分页线程的「resume / fork 一次回全历史」已弃用 |
| `excludeTurns`（SDK：`include_turns=False`） | resume 时先只要元数据与现场会话状态，历史再用分页接口补；服务端模型侧仍可有上下文 |
| 空闲卸载 | 最后一个订阅者离开后，空闲一段时间（默认 60s）卸掉线程，状态变为 `notLoaded` |

我们要落地的是：**列表与正文分离、最近优先分页、分层 payload、打开 / 续聊不强制全量进浏览器**。不整包采用 Codex app-server，也不替换 Pi。

## 4. 目标形态（hub ↔ 终端）

### 4.1 列表与正文拆开

- 会话列表响应只携带侧栏需要的字段（标题、预览、时间、状态等），不附带消息正文。
- 打开某一会话时，另走「最近页」接口或带参数的 stream 首包，而不是今天的全量 `listMessages`。
- 中心继续只转发；分页与分层在**终端**上实现，浏览器经现有 `/api/terminals/:tid/...` 前缀访问。

### 4.2 最近优先 + cursor

- 首屏 turns / 消息：**最新优先**（或等价地「从末尾往回取一页」），让用户立刻看到对话尾部。
- 向上滚动用 `nextCursor`（或同义锚点）继续取更早页；需要时可用反向 cursor。
- 续聊 / 订阅 live 事件时，不必先下载全部历史；服务端上下文仍由终端上的 Pi / 本地存储负责。

### 4.3 分层 payload

对条目采用三档（命名可与 Codex 对齐，也可映射到我们现有 Message / projection 形状）：

| 档位 | 用途 |
| :--- | :--- |
| 未加载 / 省略 | 列表或首屏占位，不带正文 |
| 摘要 | 默认首屏：足够渲染气泡与短预览 |
| 全文 | 展开长工具输出、完整 projection 等时再取 |

### 4.4 内存与订阅

- 仅为渲染列表或首屏时，不要把整条线程完整装进内存，也不要在首包里回全量。
- 可参考 Codex：无订阅者且空闲一段时间后卸掉内存中的线程；磁盘上的历史仍在，下次按页再读。
- 现有 SSE `snapshot` 若保留，应改为「元数据 + 最近一页（摘要档）」；全量 snapshot 不再作为打开长对话的默认路径。

## 5. 实施顺序

本文件入库后才开始改代码。建议顺序：

1. **测量**  
   在真实远程路径上分别量：会话列表、打开长会话首包、向上翻页（若已有局部能力）。记录耗时分布（终端读盘 / Pi 同步、序列化体积、中继、浏览器等到齐）。用数据确认或修正 §2 的假设。

2. **拆列表与正文**  
   保证 `GET /api/sessions`（及前端 `listSessions`）路径不间接触发全量消息加载；打开会话才拉正文页。必要时收紧 `discoverPiSessions` 在「只为列表」场景下的同步成本。

3. **打开会话：最近优先 + cursor**  
   为消息 / turns 增加分页（或给现有 `.../messages` 与 stream 首包加 cursor / limit / 方向参数）。前端首屏只等最近页；向上滚动再请求更早页。

4. **分层 payload**  
   首屏默认摘要；全文按需。长 tool 输出等大字段不进首包。

5. **避免为列表 / 首屏整线程进内存**  
   打开与续聊路径与「全量 listMessages + 全量 snapshot」解耦；空闲卸载可作为同阶段或紧随其后的优化。

每步保持可回退：旧客户端若仍依赖全量，可短期用查询参数或版本头区分，但默认远程路径走新语义。

## 6. 明确不在本期

| 不做 | 原因 |
| :--- | :--- |
| 把聊天历史迁到中心 | 与 `hub-and-terminals.md` 一致：记录只在终端；中心会话列表索引若要做，是另一项 |
| 本期顺带上「常开云主机」 | 方向已同意（第二台普通终端进程，不是写进 dispatcher 的 agent），但应排在加载路径改造之后或至少不抢在它前面——云主机走同一条远程加载路径 |
| Postgres / 托管库 | 本期只改加载协议与终端侧读法 |
| 整包采用 Codex app-server | 只借鉴分页 / 分层 / resume 不带全历史等语义 |
| 替换 Pi | 会话与模型上下文仍在终端的现有栈上 |

## 7. 验收

- 远程会话列表的可交互时间，相对「为打开机器而拉全量历史」有明显下降。
- 打开长对话时，最近消息很快出现；向上滚动翻旧页稳定、可重复。
- 继续发消息不依赖「先下完整段历史」。
- 测量记录（步骤 1）留在本方案或同目录补充说明里，便于对照前后数字。

## 8. 与现有文档的关系

- `hub-and-terminals.md`：中心转发、对话不落中心盘——本方案遵守；其 §8「中心缓存会话列表索引」仍属后续，不在本文件范围。
- 实现时改动面主要在终端的 `apps/server/src/chat/`（如 `routes.ts`、`session-store.ts`、必要时 stream 首包）与网页的 `ChatProvider` / `useSessionStream` / `endpoints.ts`；中心转发协议本身尽量不动。

## 9. 实施记录

未在 `https://xbots.now` 上计时：本期不部署、不把生产路径当试验场。本地对照的是载荷形状，不是那条链路上的毫秒数。

列表（`GET /api/sessions`）只注册 Pi 会话文件并读头尾，不把转录投影进 SQLite。响应带 `preview`（最近一条用户或助手文本的短摘），不带消息正文。打开某一会话才 `syncSessionFromPiFile`。

正文：

| 请求 | 行为 |
| :--- | :--- |
| `GET /api/sessions/:id/messages` | 与以前相同：同步该会话后返回整段全文。旧调用方和现有测试继续用这条。 |
| `GET /api/sessions/:id/messages?limit&cursor&direction&view` | 一页，从旧到新。无 cursor 且 `direction=before`（默认）是最新一页。`page.nextCursor` 再配 `direction=before` 取更早；`direction=after` 取更新。`view`：`notLoaded` / `summary`（分页默认）/ `full`。 |
| `GET /api/sessions/:id/messages/:messageId` | 单条，默认全文，供展开长工具输出。 |
| `GET /api/sessions/:id/stream` | 首包 `snapshot` 是最新一页摘要（可用 `limit` / `view`）。`?full=1` 仍是整段全文。 |
| 继续发消息 | `POST /api/sessions/:id/messages` 不变。浏览器不必先下完整段历史；模型上下文仍在终端的 Pi / 本地库。 |

网页打开会话时订阅带 `limit=40&view=summary` 的 stream。向上滚到顶或按「Load earlier messages」再取更早页。摘要上的「Show full message」拉单条全文。重连的最近页替换尾部，已经展开的正文和已经翻到的更早页留着。

流式中和等待批准的行始终带全文，避免 token 接在被截断的摘要后面。

打开会话的首屏改为 `GET /api/sessions/:id/messages?limit=40&view=summary`：用户、助手文本和工具行都是摘要，全文仍走单条消息接口。工具行最初用 `toolView=notLoaded`，只有名字和状态，结果界面上只剩 `Ran`、`Read`，看不出做了什么；带上摘要后，实测 40 条一页的中位数从 18 KB 变成 29 KB（gzip 后 4 KB 变成 8 KB），查询时间不变。这条响应是 JSON，中心链路已有的 gzip（非 `text/event-stream`）能压它。`GET /api/sessions/:id/stream?live=1` 只发 `ready`（会话和最新消息 id）以及之后的实时事件，不再把一页正文塞进不能压缩的 SSE。同一次打开里，消息接口刚同步过 Pi 文件时，流不再同步第二次。摘要查询不会把整段 `tool_input` 取进 JS 再裁；工具行按 `notLoaded` 请求时连这个列都不读。实时事件若在首屏请求期间到达，浏览器先缓冲再并进这一页；`ready.head` 不在页里就用 `direction=after` 补上缺口。

### 第二轮打磨（性能、传输、空闲卸载与边界修复）

- **状态库与索引水位**：`sessions` 持久化 `preview`、`pi_index_size`、`pi_index_mtime`，去掉 `SESSION_SELECT` 的关联子查询；`GET /api/sessions` 支持 `fast=1`（只读 SQLite 状态库，类似 Codex `useStateDbOnly`）及 `limit`/`cursor`/`projectId`/`q` 分页筛选。未改动的 Pi 文件热扫描不再重复打开和解析。
- **O(log N) 分页与 SQL 级裁剪**：`listMessagePage` 改用 SQLite 行值游标 `(display_order, item_order, rowid) < (?, ?, ?)` + `LIMIT + 1`（取消两次 `existsBeyond` 查询），`notLoaded` 用 `octet_length` 避免读溢出页，`summary` 用 `substr(1, limit + 1)` 避免 `length()` 全扫大字段；新增部分覆盖索引 `idx_messages_session_tool`，`turn-changes` 在无编辑会话上跳过扫描。
- **Pi 同步与写入路径**：单 fd 读头尾、原子事务更新消息与同步游标、单次插入 `insertFinalAssistantSource` 消除重建期 O(N²) `nextDisplayOrder` 与重复 SELECT/UPDATE；`WAL` 启用 `PRAGMA synchronous = NORMAL`；`gitBranch` 直接读 `.git/HEAD` 不再每项目 fork `git`。
- **空闲卸载**：参考 Codex app-server，最后一个 SSE 订阅者离开且会话 settled 后，空闲 60s（`idleUnloadMs` 可配置）自动释放内存中的 Pi `AgentSession` 及扩展/MCP 进程，下次发消息时从 `.jsonl` 无缝恢复上下文。
- **Hub ↔ 终端链路**：`hello` 协商 `['bin', 'gzip']` 能力——数据分片走紧凑二进制帧（去 base64 与 JSON 编解码），可压缩的非流式响应透明 gzip 传输；补齐并发上限（`MAX_INFLIGHT = 256`，超载 503）、上传期间断链重查、SSE 帧严格串行化。
- **已修复的边界缺陷**：未打开的 CLI 会话重命名不再误推进 `pi_sync_offset` 导致历史丢失；重建保留跨无附件消息的用户附件；SSE 无效 cursor 在开流前返回 400；重连不再覆盖已翻页的 `nextCursor` 或拼接断层空洞；流式半截输出不再覆盖已完成的长工具摘要；`notLoaded` 助手行可见并可展开；启动不再因首个 `hello` 重复拉取列表。
