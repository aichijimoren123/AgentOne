# 终端（Terminal）方案

状态：后端已实施；前端（xterm.js 面板）待做  
关联：`docs/plan/side-panel-files.md`（右侧面板标签页），`docs/plan/hub-and-terminals.md`（hub 转发）

## 1. 目标

1. 在右侧面板打开**当前项目目录**下的终端，可开多个标签（对照 Cursor 的 Terminal 面板）。
2. **关闭终端 = 结束进程**：shell 和它启动的所有子进程都要结束，不留孤儿进程。
3. 通过 hub 远程使用时同样可用，包括远程结束进程。

## 2. 命名

hub 里的 “terminal” 已经指**接入 hub 的机器**（`/api/terminals`、`link/terminal-*.ts`）。为避免混淆，服务端把 PTY 终端叫 **shell**：目录 `apps/server/src/shells/`，接口 `/api/shells`，全局事件 `{ type: 'shells' }`。界面上仍然叫 Terminal。

## 3. 传输：SSE + POST，而不是 WebSocket

| 方向 | 方式 |
| :- | :- |
| 输出 → 浏览器 | `GET /api/shells/:id/stream?since=<字节偏移>`（SSE） |
| 键盘输入 → shell | `POST /api/shells/:id/input` `{ data }`（单次 ≤ 64 KiB） |
| 改大小 | `POST /api/shells/:id/resize` `{ cols, rows }` |

理由：hub 已经能转发 HTTP 和流式 SSE（含取消），所以终端**不改 hub 就能远程用**；登录校验、设备吊销时切断流（`http/streams.ts`）也都直接复用。代价是每次按键一个小 POST，延迟比 WebSocket 稍高，后续需要时再优化（例如前端合并 5–10ms 内的输入）。

## 4. 接口

| 接口 | 说明 |
| :- | :- |
| `POST /api/projects/:id/shells` `{ cols?, rows? }` | 在项目目录打开一个 shell，返回 `ShellDTO`（201） |
| `GET /api/shells?projectId=` | 列出正在运行的 shell（供 “1 Terminal” 这类入口用） |
| `GET /api/shells/:id` | 单个 shell |
| `GET /api/shells/:id/stream?since=` | 事件：`snapshot`（`since` 之后的输出）、`output`、`exit`、`closed` |
| `POST /api/shells/:id/input` / `resize` | 见上 |
| `DELETE /api/shells/:id` | **结束 shell 及全部子进程**，返回 `{ ok, signalled, forced }` |

输出一律 base64（PTY 字节可能截断在 UTF-8 中间，xterm 的 `write(Uint8Array)` 能自己拼接）。每个 `output` 带 `offset`，前端记录已收到的末尾偏移，重连时作为 `since` 传回，并丢弃 `offset` 小于当前位置的重复数据。

## 5. 进程生命周期

| 情况 | 处理 |
| :- | :- |
| 关闭标签（`DELETE`） | 立即结束 shell 和所有子进程 |
| 刷新、断网、休眠（流断开） | shell **继续运行**；输出留在缓冲区（每个 1 MiB），重连后按 `since` 补发；超出部分丢弃，`snapshot.truncated = true` |
| 无人观看超过 30 分钟 | 自动结束（`idleMs`） |
| shell 自己退出（`exit`） | 推送 `exit`（含退出码），条目保留到用户关闭或空闲超时 |
| desk 停止 | `close()` 时逐个优雅结束；进程退出 / SIGINT / SIGTERM / SIGHUP 时同步 SIGKILL 全部 |

### 怎么结束干净（`shells/process-tree.ts`）

1. shell 用 `Bun.spawn(..., { terminal: {...} })` 启动：它是新 session 的首进程，PTY 是它的控制终端。注意：先 `new Bun.Terminal` 再传进去时**不会** setsid，shell 会留在 desk 自己的进程组，所以不能那样用。
2. 有 job control 时每个作业都是独立进程组，只给 shell 的进程组发信号会漏掉 `sleep 100 &`。所以关闭前用 `ps -axo pid=,ppid=` 取整棵子进程树。
3. 给 shell 进程组和树上每个进程发 `SIGHUP`（再发 `SIGCONT`，让 Ctrl-Z 停住的作业也能处理）。
4. 等最多 2 秒（`graceMs`），还活着的发 `SIGKILL`，并等它们被回收。

已知边界：已经脱离父子关系的进程（双 fork 守护进程、shell 已退出后遗留并被 init 收养的后台作业）找不到，不会被结束。`nohup cmd &` 仍在树上，关闭终端时会被结束。

## 6. shell 与环境

- 命令：`$SHELL -l`（登录 shell，读取用户 profile，和 Terminal.app / VS Code 一致）；没有 `$SHELL` 用 `/bin/sh`；可用 `AGENT_DESK_SHELL` 覆盖。测试里（`test-preload.ts`）固定为 `/bin/sh`。
- 环境：继承 desk 的环境，另设 `TERM=xterm-256color`、`COLORTERM=truecolor`、`PWD=<项目目录>`，缺 `LANG` 时补 `en_US.UTF-8`。
- 上限：同时最多 32 个；Windows 暂不支持（Bun PTY 仅 POSIX）。
- 权限：已配对设备即可使用，与 agent 能执行任意命令的权限等同。

## 7. 前端（下一步）

- 依赖：`@xterm/xterm`、`@xterm/addon-fit`、`@xterm/addon-web-links`。
- 右侧面板新增 Terminal 标签类型，“+” 新建；标签 × 调 `DELETE`。
- `onData` → `input`；`ResizeObserver` + fit → `resize`（防抖）；SSE 断线自动重连并带 `since`。
- `exit` 时在终端里打印 “进程已退出（code N）”，标签变灰；`closed` 时关掉标签。
- 监听全局 `shells` 事件刷新列表，输入框上方显示 “N Terminal”。
