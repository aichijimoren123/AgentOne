# L10 任意文件附件：实施方案

状态：已实现（实现记录见 §9）  
上级文档：`docs/plan/lody-gap.md` §5 L10、`docs/plan/desk-gaps.md` D8。参考 Lody（`github.com/LodyAI/Lody`）的 `apps/cli/src/lib/session-file-attachments.ts`、`message-handler.ts` 的 `materializeSessionFileAttachments`、`packages/shared/src/session-file.ts`。

## 0. 要解决什么

输入框现在只能附图片：`Composer.tsx` / `PhoneComposer.tsx` 的 `accept` 只有 4 种图片，`addFiles` 和粘贴都过滤掉非 `image/`，服务端 `chat/attachments.ts` 只认这 4 种 MIME。用户想让代理读一份 PDF、改一个 docx、看一个 html，只能自己先把文件放进项目文件夹再报路径。

L10 之后：输入框可以附任意文件（点选、拖入、粘贴，桌面和手机都行）。文件放进对话工作目录下的 `.agentone/attachments/`，消息末尾附上路径，代理自己决定用 `read` 还是 `bash`（`textutil`、`python` 等）去读、去改。改出来的文件就在工作区里，Files 面板能看到。

**本期不做**：代理把文件发回给用户（`share_file`，L10 后半，另出文档）；图片改走上传接口（§7 阶段二）；在线预览 HTML / PDF；服务端把 PDF、docx 转成文本。

测试基线：开工前跑一次 `bun test` 记下总数，每次提交只增不减。

## 1. 现状

| 环节 | 现在怎么做 | 位置 |
|---|---|---|
| 选文件 | `<input type=file accept="image/png,image/jpeg,image/webp,image/gif">` | `Composer.tsx:570`、`PhoneComposer.tsx:254` |
| 拖入 / 粘贴 | 只留 `file.type.startsWith('image/')`，其余静默丢掉 | `Composer.tsx:327`、`:528`、`:770` |
| 发送 | 浏览器缩图后 base64 放进 JSON 的 `images` 字段 | `POST /api/sessions/:id/messages`（`chat/routes.ts:248`） |
| 存储 | `<data>/attachments/<id>.<ext>`，元数据 `AttachmentDTO` 存在 `messages.attachments`（JSON） | `chat/attachments.ts` |
| 交给模型 | `TurnImage` → `session.prompt(text, { images })` | `agent.ts` `toPiImages` |
| 显示 | `SentAttachments` 缩略图，`GET /api/attachments/:id` 取字节 | `ImageAttachments.tsx`、`routes.ts:285` |
| 中心转发 | 请求体上限 64 MB | `link/protocol.ts:25` |

有两处约束决定了下面的做法：

1. **pi 会话文件里存的是发给模型的原文**。`pi-session-sync.ts` 的 `isProjectionComplete`（`:441`）逐条比对“数据库里用户消息的 content”和“pi 文件里用户消息的文本”，对不上就整段重建；重建时 `prevUsers` 也按文本相等来认回附件（`:530`）。所以如果发给 pi 的文本多了一段附件说明，而数据库里没有，就会反复重建并丢掉附件卡片。
2. **排队消息按文本认领**。`firstQueuedWithText`（`agent.ts:738`）用 `queuedInput.text` 和 pi `message_start` 里的文本做相等比较。`queuedInput.text` 必须是发给 pi 的那份。

## 2. 总体流程

```
选文件 ──POST /api/uploads（原始字节，一次一个）──▶ <data>/attachments/<id>/<原名>，uploads 表记一行
                                                    ◀── { id, name, size, mimeType }
点发送 ──POST /api/sessions/:id/messages { content, images, files: [id…] }
          ├─ 校验 files（存在、未过期、≤ 8 个）
          ├─ 复制到 <workspacePath>/.agentone/attachments/<id>/<原名>，首次写 .git/info/exclude
          ├─ promptText = content + 附件尾注（§4）          → 发给 pi（也是 pi 文件里存的）
          └─ messages.content = content，attachments = [...图片, ...文件]  → 界面显示
```

## 3. 上传

**接口** `POST /api/uploads`

- 请求体是原始字节；`Content-Type` 为文件 MIME（浏览器给不出时用 `application/octet-stream`）；文件名放在 `X-File-Name` 头里，`encodeURIComponent` 编码（和 Lody 一样，避免 multipart 解析，也方便以后流式写盘）。
- 单个文件不超过 **50 MB**（经中心转发时请求体上限 64 MB，一次一个文件不会超；中心按终端收取的速度发送，缓冲不超过 1 MB，见 `BODY_WINDOW_BYTES`），超出返回 413“每个文件不能超过 50 MB”。空文件返回 400。
- 返回 `UploadDTO = { id, name, size, mimeType }`。`id` 用 `createId('att')`，和现有附件同一命名空间，`/api/attachments/:id` 直接能取。
- 文件名清洗（照 Lody `sanitizeAttachmentFileName`）：只取最后一段路径（`/`、`\` 都算分隔符），控制字符、`:`、`\0` 换成 `_`，去掉开头的点和空白，最长 200 字符，清完为空则叫 `file`。
- 不绑定会话：新对话在点发送之前还没有 session id。绑定发生在发消息时。

**存储**

- 字节：`<data>/attachments/<id>/<清洗后的原名>`。旧图片 `<data>/attachments/<id>.<ext>` 不动；`file(id)` 先找旧格式，再找目录。
- 元数据：新表 `uploads(id TEXT PRIMARY KEY, name, mime_type, size, sha256, created_at, sent_at)`，`sha256` 建索引。sha256 在写盘时顺手算。`sent_at` 为空表示还是输入框里的草稿。
- 引用：新表 `upload_refs(upload_id, session_id, message_id, created_at, PRIMARY KEY (upload_id, message_id))`。一个上传可以被多条消息、多个对话引用：这是给以后的“文件库”留的（§8 Q2），本期每个上传只会被一条消息引用。只对 `uploads` 加外键；不对 sessions / messages 加，因为转录重建会换掉消息行（`message_id` 会变旧，`session_id` 仍然有效），删对话也不该连带删上传。
- 清理：启动时和每小时一次，只删 `sent_at IS NULL` 且 `created_at < now - 24h` 的上传（行和文件）；顺带删掉表里没有、超过 24h 的 `att_*` 目录（上传到一半崩溃留下的）。发出去的上传不随对话删除而删除（§8 Q2），删对话只删 `upload_refs`。撤回排队消息时，没有别的消息引用的上传变回草稿（`sent_at` 清空，`created_at` 重新计时）。
- 中心转发：`link/protocol.ts` 的请求头白名单加 `x-file-name`，响应头白名单加 `content-security-policy`、`x-content-type-options`。

**取消**：`DELETE /api/uploads/:id`，只能删还没发出去的。输入框里移除文件卡片时调用；调用失败不提示，交给定时清理。

## 4. 发消息与交给代理

**请求**：`POST /api/sessions/:id/messages` 增加 `files: string[]`（上传 id）。

- 每条消息最多 **8 个文件**；和图片分开计数（图片仍是 6 张）。
- `content` 为空但有文件也允许发（现在只对图片放行）。
- 文件不要求模型支持图片，任何模型都能发。
- 以 `/` 开头的命令（`/compact` 等）带文件时返回 400“命令不能带附件”。`/skill:xxx` 不受影响，因为尾注加在末尾。

**落到工作区**（新文件 `apps/server/src/chat/workspace-attachments.ts`）

- 目标：`<session.workspacePath>/.agentone/attachments/<id>/<原名>`。用 `session.workspacePath`，所以 worktree 对话自动落到自己的 worktree 里（见 `lody-m2.md` §1）。
- 每个文件一个目录，保留原名：代理和用户看到的都是原文件名，也不用处理重名。
- 复制，不用硬链接：代理可能直接改这个文件，不能影响 `<data>` 里留档的原件。
- 第一次写入某个 git 仓库时，把 `.agentone/` 追加到 `git rev-parse --git-path info/exclude` 指向的文件（worktree 也正确），前面加一行注释。已有就跳过；不是 git 仓库就跳过；写失败只记日志。
- 工作目录不存在（`ssh://` 旧项目、文件夹被删）：返回 400“这个对话的文件夹不存在，没法放附件”，不发消息。
- 复制失败时，已经复制的删掉，整条消息不发。

**附件尾注**（新文件 `apps/server/src/chat/attachment-footer.ts`，`formatFooter` / `splitFooter` 两个纯函数，配单元测试）

```
<正文>

<attachments>
- .agentone/attachments/att_x1y2z3/report.pdf (1.2 MB, application/pdf)
- .agentone/attachments/att_a9b8c7/notes.docx (36 KB, application/vnd.openxmlformats-officedocument.wordprocessingml.document)
</attachments>
```

- 每行路径打头，文件名就是路径最后一段（清洗后的原名），所以文件名里有括号、逗号也能解析回来。
- 用英文、用相对路径（pi 的 cwd 就是工作目录）。文件内容一律不放进提示词，由代理决定读不读、怎么读。
- `splitFooter(text)` 只认**末尾**的一整个 `<attachments>` 块，每行都要符合格式，否则原样返回、不拆。用户自己在正文里写 `<attachments>` 不会被误拆。

**文本两份，各管各的**

| | 内容 | 用在 |
|---|---|---|
| `promptText` | 正文 + 尾注 | `runTurn`、`enqueue`、`queuedInput.text`、pi 会话文件 |
| `messages.content` | 正文 | 界面、标题（`titleFromPrompt`）、侧栏预览、撤回后放回输入框 |

`startTurn` 增加 `promptText` 参数（不传就等于 `userText`），图片的 `TurnImage` 照旧。

**同步**（`pi-session-sync.ts`）：所有取用户消息文本的地方（`:377`、`:392`、`:441`、`:528`）先过 `splitFooter`，正文进 content；没认回 `prevUsers` 附件时，从尾注解析出文件附件（`AttachmentDTO`，`id` 取自路径；`<data>` 里没有这个 id 时卡片只显示名字和路径，不给下载）。这样：

- Desk 自己发的消息：比对的是正文 vs 正文，不会触发重建。
- 命令行里 `pi` 会话被同步进来、或者重建：也能显示文件卡片。

**排队、撤回**

- `enqueue` 和 `queuedInput` 存 `promptText`，`firstQueuedWithText` 继续按文本比对，不用改。
- 撤回 / 清空队列 / 丢弃（`agent.ts:1079`、`:1095`）返回值从 `{ text, images: number }` 扩成 `{ text, images: number, files: UploadDTO[] }`。文件**不删**：删掉这条消息的 `upload_refs`，输入框把卡片放回去，重新发送时直接复用 id。工作区里那份已经复制的保留（下次发送是同一个路径，重复复制覆盖即可）。

## 5. 数据

| 位置 | 变更 |
|---|---|
| 新表 `uploads`、`upload_refs` | 见 §3 |
| `AttachmentDTO` | 增加可选 `path?: string \| null`（工作区相对路径，只有文件附件有）。旧数据没有这个字段，照旧可读 |
| `messages.attachments` | 不改结构；图片和文件放在同一个数组里，用 `mimeType` 区分（4 种图片 MIME 之外都算文件） |

迁移照现有 `migrate*` 的做法增量加表，不删数据。

## 6. 前端

**输入框**（`Composer.tsx`、`PhoneComposer.tsx`）

- “+”菜单：“照片”保持不变，新增“文件”（`<input type=file multiple>`，不限 `accept`）。
- 拖入 / 粘贴：4 种图片 MIME 走现有图片流程；其余全部走文件流程。不再静默丢掉。
- 草稿卡片（新组件 `FileAttachments.tsx`，和 `DraftAttachments` 并排放）：类型图标（PDF / Word / 表格 / 网页 / 压缩包 / 其他）、文件名、大小、上传中转圈、失败显示原因和重试、×移除。
- 有文件还在上传时发送按钮不可用（和图片的 `preparing` 一样）。
- 超过 8 个、单个超过 50 MB：在前端先拦下，提示和服务端同一句话。
- 撤回 / 发送失败：把文件卡片放回去（`ChatProvider` 里 `sendMessage` 的回滚路径同步扩展）。
- 上传用 `fetch` 发原始字节。进度条本期不做，大文件只显示转圈。

**消息里**（`UserMessage.tsx`）

- 图片照旧用 `SentAttachments`；文件用 `SentFiles` 卡片：图标、名字、大小。
- 点击：文件还在工作区时，在右侧 Files 标签打开 `path`（文本类可读，二进制显示“无法预览”）；同时提供“下载”。
- 下载走 `GET /api/attachments/:id`。**非图片一律 `Content-Disposition: attachment`**，再加 `Content-Security-Policy: sandbox` 和现有的 `nosniff`：上传的 html / svg 不能在 Desk 的源下直接打开，否则就是存储型 XSS。
- 队列卡片（`QueuedMessages.tsx`）显示“N 个文件”，和现在的“N 张图片”一样。

## 7. 分阶段与提交

| 步 | 内容 | 测试 |
|---|---|---|
| 1 | `attachment-footer.ts`（格式化 / 拆分）+ 文件名清洗 | 往返、末尾才拆、格式不对不拆、恶意文件名 |
| 2 | `uploads` / `upload_refs` 表、`POST/DELETE /api/uploads`、`file(id)` 兼容目录格式、下载头、过期清理 | 50 MB 上限、空文件、文件名编码、html 下载头带 `attachment` 和 `sandbox`、24h 清理只删从没被引用的、删对话不删上传 |
| 3 | `workspace-attachments.ts`：复制 + `info/exclude` | 临时仓库、worktree、非 git 目录、目录不存在、重复写不重复加行 |
| 4 | 发消息接 `files`、`promptText` 贯通 `startTurn` / `enqueue`、撤回返回文件 | 正文与尾注分离；排队后 pi 送达能认领；撤回后引用删除、文件还在；命令带文件 400 |
| 5 | `pi-session-sync` 拆尾注、解析文件附件 | 带尾注的 pi 文件不触发重建；命令行会话能显示文件卡片；无尾注的旧会话结果不变 |
| 6 | 前端：输入框“文件”入口、拖入 / 粘贴分流、草稿卡片、消息卡片、Files 打开 | 非图片文件出现卡片而不是被丢掉；发送带 `files`；撤回放回；手机端同样可用 |

现有测试不删、不跳过；图片相关测试（`ImageAttachments.test.tsx` 等）保持原样通过。

**阶段二**（本期之后）：图片也走 `/api/uploads`，不再把 base64 塞进 JSON；图片除了作为图片发给模型，也同样落到 `.agentone/attachments/` 并在尾注里给路径，方便代理改图；模型不支持图片时，图片可以退化成文件附件。

**阶段三**：`share_file` 与工具结果图片（L10 后半，见 `lody-gap.md` §5）。

## 8. 已定

- **Q1 上限**：单个 50 MB、每条 8 个。Lody 是 100 MB（分块上传），我们受中心 64 MB 请求体限制，要更大就得做分块，本期不做。
- **Q2 删除对话**：工作区里的附件**不删**（代理可能已经原地改了它）。`<data>` 里的上传也**不删**：后面要做“文件库”，把对话里用到的文件、图片、视频收拢起来，所有对话共享、不用重复上传。本期为它预留：上传不绑定对话、引用单独成表（多对多）、存 sha256 并建索引（以后上传时按 sha256 去重、直接复用已有 id）。worktree 对话的工作区副本随 worktree 一起处理。
- **Q3 尾注**：不加“这些是副本”之类的提示，按用户的话来。
- **Q4 预览**：本期只支持下载 + Files 面板看源码。以后要预览，用单独的源或者 `sandbox` iframe，另行评估。

**以后的文件库**（另出文档，这里只记方向）：浏览全部上传、按类型和对话筛选；输入框“从文件库添加”，发消息时直接引用已有 id（走同一个 `files` 字段和 §4 的落盘流程）；上传时同 sha256 直接复用；代理 `share_file` 发回的文件也进库；在库里手动删除时才真正删文件。

## 9. 实现记录

| 步 | 提交 | 说明 |
|---|---|---|
| 1 | `c791320` | `chat/attachment-footer.ts`：尾注格式化 / 拆分、文件名清洗、MIME 规范化、大小格式化 |
| 2 | `a6f966c` | `chat/uploads.ts`、`uploads` / `upload_refs` 表、`POST/DELETE /api/uploads`、下载头、草稿清理；中心转发白名单加 `x-file-name`、`content-security-policy`、`x-content-type-options` |
| 3 | `6c7a3c1` | `chat/workspace-attachments.ts`：复制到 `.agentone/attachments/<id>/<name>`、写 `info/exclude`（worktree、子目录项目、非 git 目录都覆盖） |
| 4、5 | `386ba5e` | 发消息带 `files`；`startTurn` 增加 `promptText`（pi 拿正文 + 尾注，行里只存正文）；排队 / 撤回 / 停止把文件交回为草稿；`pi-session-sync` 拆尾注、从尾注还原文件卡片 |
| 6 | 本提交 | 前端：输入框“Attach files”（+ 菜单、`/files`、手机 + 面板的 Files 行）、拖入 / 粘贴分流、`useFileDrafts`、草稿卡片、消息里的文件卡片（在 Files 打开 / 下载）、队列卡片显示文件数 |

与方案的出入：

- `upload_refs` 多一列 `session_id`：转录重建会换掉消息行，靠它仍能知道文件属于哪个对话。
- 撤回 / 停止的返回值只在有文件时才带 `files`，旧的返回形状不变（`queue.test.ts` 的断言因此不用改）。
- 模型不支持图片时，图片不再被拒绝，而是作为文件发出去（代理按路径读）。
- 手机列表页的输入框（`PhoneComposer`）的 + 直接打开不限类型的选择器，图片和文件按类型分流。

已在浏览器里走过一遍（demo 模型）：上传两个文件 → 草稿卡片 → 发送 → pi 会话文件里有尾注、聊天里只有正文 → 工作区有副本、`git status` 干净 → html 下载带 `attachment` 和 `sandbox` → 刷新后卡片仍在 → 点卡片在 Files 里打开源码。


## 10. 图片选中即上传，传原图（阶段二，已实现）

之前图片选中后在浏览器里缩到 1600px，点发送时才转成 base64 随消息一起发出去，发完还要从宿主机把缩略图下载回来。现在浏览器不压缩：代理读图需要细节，缩过的截图小字会糊。

```
选图 → POST /api/uploads（原图字节，多张并行，XHR 报进度）→ 宿主机存原图，并提前准备给模型看的那份
点发送 → images: [{ upload: id }, …]
        ├─ 原图复制到 .agentone/attachments/<id>/<name>，尾注写明路径
        └─ 给模型的那份随消息内联
```

- **给模型看的那份**（`chat/uploaded-images.ts`）：pi 会把超过上限的图（默认最长边 2000px、base64 4.5 MB，或模型自己声明的 `inputLimits.images.resize`）缩小，并在 PNG 和质量 80 的 JPEG 里挑小的。我们先按同样的上限、用质量 95 缩好，pi 就原样放行：既少糊一次，pi 也不会在正文后面追加尺寸说明（那会让 §1 的文本比对失败，反复重建）。没超限的图一个字节都不动。
- **尾注**：图片也列在 `<attachments>` 里，行尾多一段 `, shown in this message at 2000x1389 of 2880x2000`（没缩过就只有 `, shown in this message`）。代理要看细节时，按路径裁剪原图。同步时带这个标记的行不生成文件卡片，图片从消息本身读取。以 `/` 开头的模板命令不加尾注，图片照旧内联。
- **接口**：消息的 `images` 每一项可以是 `{ upload: id }`，也可以是原来的 `{ mimeType, data, name }`，能混用，顺序保留。`POST /api/uploads` 的响应多一个 `images: true`，表示这台宿主机认得前一种写法；没有这个字段（或者接口 404）的旧宿主机，浏览器丢掉这次上传，照旧缩小后把 base64 放进消息。
- **限制**：每条 6 张，每张 50 MB（和文件一样）。读不出来的图片返回 400，不会悄悄漏掉。
- **小图**：`GET /api/attachments/:id?size=small` 给聊天记录里的缩略图用（最长边 800px，存在原图旁边的 `.small.*`）。点开大图才取原图，到之前先显示小图。刚发出的图片直接用浏览器里已有的那份（`lib/sent-images.ts`，最多留 24 张）。
- **失败**：上传失败的图片留在输入框，点一下重传；没处理完时点发送会提示。移除图片会中止上传，或者删掉已经传完的。
- **撤回 / 停止**：上传过的图片放在返回值的 `pictures` 里，变回草稿。`images` 仍是丢掉的张数，只统计随消息发送的旧式图片。
- **删除对话**：`<data>` 里的图片随对话删除（和以前一样；还被别的消息引用的除外），文件仍然保留。工作区里的副本不删（§8 Q2）。
- **进度**：直连时圆环就是 XHR 已发的字节数。经中心时两段线路同时在走，各占半圈：浏览器发出的字节，加上宿主机收到的字节。浏览器给每个请求（整张图，或 §11 的一片）带一个 `X-Upload-Progress-Id`，中心原样转发；宿主机每收到一块就回一帧 `upload-progress {id, received}`，中心经这个登录会话自己的 `/api/events` 推给浏览器。收齐不等于存好，所以最后一帧不画，以上传接口的响应为准。宿主机支持时，设备列表里有 `uploadProgress: true`；旧宿主机没有，圆环和直连一样。
- **耗时**：浏览器控制台（Verbose 级别）每张图一行 `[image upload] …`，包括大小和上传用时。经中心时，响应头 `Server-Timing` 里的 `hub-receive` 是中心收完请求体的时间，`hub-relay` 是收完之后宿主机还用了多久。
- **边收边转**：中心收到多少就转多少（每块 64 KB），不等整张图，总时间接近较慢的那一段，而不是两段相加。宿主机收得慢时中心就少收，内存里最多压着约 1 MB。浏览器传到一半断开，中心发 `cancel`，不发 `body-end`，宿主机不会把半张图当成一张存下来。
- **中心前面的 Cloudflare**：默认先攒住每个请求体开头约 1 MB 才放行（2026-12-30 对 `xbots.now` 实测，和速度、类型无关），所以小于 1 MB 的图到中心时已经是整张，边收边转省不出时间；分片时每一片都要先等这 1 MB。给上传路径加一条 Configuration Rule 可以关掉：表达式 `http.host eq "xbots.now" and http.request.uri.path wildcard "/api/terminals/*/uploads*"`（结尾的 `*` 才包含 §11 的分片），Request Body Buffering 选 None。代价是 WAF 不再检查这个路径的请求体；登录校验和 50 MB 上限在中心和宿主机，不受影响。

没有做：对象存储直传。切片见 §11。

## 11. 分片续传（已实现）

视频总是传不上去，报 `The local server is not responding.`。这句话说的是浏览器的请求断了，和宿主机是否在线无关：路径是 浏览器 → Cloudflare → 中心 → Cloudflare → 宿主机，整个文件是一个请求，手机换网络、切到后台、或中心与宿主机的连接重连一次，就全部作废，也不会重试。

```
POST /api/uploads/parts { name, mimeType, size }   → { id, received: 0, upload: null }
POST /api/uploads/parts/:id?offset=N （原始字节）   → { id, received, upload }   最后一片带回 upload
GET  /api/uploads/parts/:id                        → 同上，只问收到了多少
DELETE /api/uploads/:id                            → 传到一半的也能删
```

- **浏览器**（`api/resumable-upload.ts`）：大于 2 MB 的文件和图片按 2 MB 一片依次发。断线、502–504、520 以上、45 秒没有动静都会重试（1、2、4…15 秒，网络恢复或回到前台时立刻重试）；失败一次片减半（最小 256 KB），顺利后再涨回来。连续 8 次没有进展才报失败，这时点一下卡片从断点继续。
- **宿主机**（`chat/uploads.ts`）：字节追加到 `<id>/.part`，信息在 `.part.json`，重启后还能接着传。`offset` 对不上当前长度的片不写入，只回答 `received`，所以重复发送是安全的（那片到了，只是回答丢了）。收齐后算 sha256、改成原名、写入 `uploads` 表。没传完的 24 小时后清理。
- **中心**：每一片就是一个普通转发请求，和整张图一样边收边转。文件卡片的百分比和图片的圆环也一样，算到宿主机收到为止（§10 进度）。
- **旧宿主机**：`/parts` 返回 404，浏览器改用原来的整份上传，断线时也会重试。所以宿主机要更新并重启之后才有续传。
- **小文件**（≤ 2 MB）：仍是一个请求，断线会自动重试；小图片保持点一下重传。
- **文件读不到**（iOS 会清掉选中视频的临时副本）：单独提示重新选择，不再当成断线。
- **发送**：有文件没传上去时点发送会提示，不会悄悄丢掉它。
- 单个文件上限仍是 50 MB。
