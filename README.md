# Agent Desk

在自己的电脑上开一个本地控制台，用浏览器驱动编码代理。服务是 Hono + Bun。默认引擎仍是模拟代理。Pi 是可显式切换的第二引擎：Bun 监督一个独立的 Node 子进程，通过 Pi 1.5.1 的 RPC 协议对话。模拟输出不会被标成 Pi。

浏览器 ↔ 本机 Hono ↔ 模拟代理，或 Pi RPC 子进程

项目、设备和会话元数据在本地 SQLite（`data/`，不进 git）。Pi 自己的 JSONL 才是模型上下文。

## 环境

- [Bun](https://bun.sh) 1.1 或更新
- Node.js 22.19 或更新（只给 Pi CLI 用；Desk 服务本身用 Bun）
- 依赖里钉死 `@earendil-works/pi-coding-agent@1.5.1`

```bash
bun install
bun run dev
```

- 界面：<http://127.0.0.1:43123>
- 服务：<http://127.0.0.1:8791>

终端会打印一次性配对码。网页用它换本机会话 cookie。所有接口，包括 SSE 和批准，都要这个 cookie。

## 选引擎

默认是 mock。不要指望它执行命令。

```bash
AGENT_DESK_ENGINE=mock bun run dev
AGENT_DESK_ENGINE=pi bun run dev
```

Pi 模式只接受真实存在的工作目录。新建会话时会检查该目录。工作目录**不会**把文件系统关在里面：`bash` 仍以启动服务的用户身份运行，能访问该用户碰得到的路径。

已有的模拟会话保持 mock。新会话跟随上面的环境变量。

## Pi 的密钥

Desk **不会**读取或复制 `~/.pi/agent`，也**不会**把当前进程里的 API key 环境变量传给子进程。Pi 的配置目录是 `data/pi-agent`。

在用户自己的机器上、确认要付费调用之后，再把凭据放进这个目录，例如：

```bash
PI_CODING_AGENT_DIR="$PWD/data/pi-agent" pi auth
```

不要把密钥写进仓库、浏览器或 SQLite 的消息正文。本仓库的测试没有授权的模型密钥，因此**没有**跑过真实模型请求。已验证的是：安装好的 Pi 1.5.1 能完成 RPC `get_state` / `get_commands` 握手，且审批扩展已加载。

## 批准

Pi 启动参数固定包含 `--no-approve`、`--no-extensions`、`--no-skills`、`--no-mcp`、`--no-context-files`，并只加载 Desk 自己的 `apps/server/pi/desk-approval.mjs`。仓库里的 `.pi` 扩展不会加载。

`bash`、`write`、`edit`、`powershell` 默认拒绝。扩展用 `tool_call` 和 RPC 的 `extension_ui_request` / `extension_ui_response` 弹出一次确认。界面展示完整参数。批准只覆盖这一次调用。拒绝、取消或 120 秒超时都是失败关闭。输入在展示之后若被改过，也会拒绝。

没有“一律允许”。没有对外的原始 `bash` RPC。

`tool_execution_start` 发生在确认之前，所以界面在确认完成前显示 Waiting for approval，而不是 Running。

## 断线、停止、重启

关掉浏览器不会中止正在跑的任务。要停用界面上的 Stop，或 `POST /api/sessions/:id/abort`。它会清掉排队消息、中止当前运行，并拒绝还没批的工具。

Pi 在 SIGTERM 时会杀掉它跟踪到的脱离shell子进程；Desk 若在约一秒内等不到退出，会再发 SIGKILL。已经脱离进程组、没被 Pi 跟踪的子进程可能留下来。这不是沙箱。

服务或子进程重启后，进行中的 Pi 会话标成已中断并回到 settled。下次打开会载入已有 JSONL，**不会**自动重放含义不清的工具。

SQLite 迁移只加列和索引，不删旧数据。

## 检查

```bash
bun test
bun run typecheck
bun run --filter @agent-desk/web build
```

核对清单：

- 不带 cookie 调用消息、SSE、批准和 abort，得到 401
- mock 测试仍然通过，回复标明是模拟
- 假 Pi 传输上，拒绝或 abort 不会出现执行结果；再次调用要重新批准
- 同一条 Pi 条目投影两次只有一条消息
- 工作中的 Pi 会话在下次启动时被标成中断，工具状态是 denied
- `pi --version` 对应的安装包是 1.5.1，握手不发 prompt

## English

Agent Desk is a local console. The default engine is a mock. Set `AGENT_DESK_ENGINE=pi` to supervise Pi 1.5.1 as a Node RPC subprocess. Credentials stay in `data/pi-agent` on the machine that runs the server. The working directory is not a sandbox. Real model calls were not executed in this repository's tests.
