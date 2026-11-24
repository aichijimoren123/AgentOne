# 远程项目（SSH）方案

状态：**已废弃，代码已移除**
分支：`feat/ssh-remote-projects`（历史）

> **为什么废弃**：这个方案让 agent 留在本机，把工具调用一条条通过 SSH 发到远端。远端的技能、`AGENTS.md`、`.pi/`、MCP、git、后台任务都要单独绕开，绕不过去的只能禁用，`auto` 权限也只能降成 `ask`。方向不对。
>
> **替代方案**：每台要干活的机器都装一份，以**终端**身份加入**中心**（见 `hub-and-terminals.md`）。agent 在它自己的机器上运行，中心只负责收发消息，不做任何 agent 处理。SSH 只保留给 `hub-and-terminals.md` §8 第 6 步的"一键安装终端"用：装好以后就不再经过 SSH。
>
> **旧数据**：数据库里原来在 SSH 主机上的项目保留对话，`workspacePath` 改成 `ssh://<host><path>`，`host` 列删除。这个路径在本机不存在，打开时会报"文件夹不存在"，不会误在本机同名目录里运行。
>
> 以下是原方案，留作记录。

## 1. 目标

让 agent 在另一台机器（开发机、云服务器、另一台 Mac）上的项目里读写文件、执行命令。手机和浏览器的使用方式不变。

## 2. 参考：Codex 的做法

- 协议和传输是分开的：app-server 说 JSON-RPC 2.0，可以跑在 stdio、WebSocket 或 Unix socket 上。
- **连远程开发机走 SSH**：desktop app 通过 SSH 在远端启动 `codex app-server`，JSON-RPC 直接在 SSH 的 stdio 里跑。不开端口，认证交给 SSH。远端要先装好 codex 并登录。
- WebSocket 默认只监听本机。非本机访问时，必须用 `wss` 加 bearer token，token 在握手阶段校验；带 `Origin` 头的请求一律拒绝。
- 官方明确建议：不要把 app-server 暴露在网络上，跨网络用 VPN 或 mesh 网络。

## 3. 分阶段

| 阶段 | 模型和会话在哪里 | 工具在哪里执行 | 远端需要 |
| :--- | :--- | :--- | :--- |
| **一：SSH 执行器**（本分支） | desk 本机 | 远端，通过 SSH | `sh`；`bash` 和 `rg` 可选 |
| 二：远端 runner | 远端 | 远端 | 装 runner，并配置模型凭据 |

第一阶段不让 pi 跑在远端，而是借助 pi 可插拔的工具后端（`ReadOperations`、`BashOperations` 等），只把 `read / write / edit / bash / grep / find / ls` 这些工具的执行搬到远端。这样做的好处：

- 远端**什么都不用装**，模型凭据也不用放到远端，凭据只在本机。
- 审批、权限三档、trace 记录、会话 JSONL 都沿用现有代码。

代价是每次工具调用都要走一趟 SSH 往返。用 OpenSSH 的连接复用（`ControlMaster`）之后，每次大约只要几毫秒到几十毫秒。

第二阶段（以后再做）：参考 Codex，通过 `ssh host agent-desk-runner --stdio` 跑 JSON-RPC，把整个 agent 搬到远端。适用于长时间无人值守，或者网络不稳定的场景。

## 4. 设计

### 4.1 项目

`projects` 表增加一列 `host TEXT`，`NULL` 表示本机项目。`host` 可以是 `~/.ssh/config` 里的别名，也可以是 `user@host`。

添加远程项目（`POST /api/projects` 传 `{ name, host, workspacePath }`）：

1. `host` 只允许 `[A-Za-z0-9._@-]`，并且不能以 `-` 开头，防止参数注入（比如 `-oProxyCommand=...`）。
2. 通过 SSH 在远端执行 `cd <path> && pwd -P`，确认目录存在，并把规范化后的绝对路径存下来。
3. 连接失败时，把 SSH 的报错原样返回，比如 `Host key verification failed`、`Permission denied (publickey)`。
4. 仍然要过 admin gate。

### 4.2 SSH 传输

```
ssh -o BatchMode=yes -o StrictHostKeyChecking=yes -o ConnectTimeout=10 \
    -o ControlMaster=auto -o ControlPath=/tmp/agent-desk-<uid>/%C -o ControlPersist=10m \
    -o ServerAliveInterval=15 -- <host> "sh -c '<script>'"
```

- `BatchMode=yes`：任何时候都不弹出密码或口令提示，只能用密钥（ssh-agent）。
- `StrictHostKeyChecking=yes`：只信任 `known_hosts` 里已有的主机。第一次连接时，需要你自己在终端里 `ssh host` 一次，确认指纹。
- 发到远端的脚本都是 POSIX sh，参数统一做单引号转义。远端的登录 shell 需要兼容 POSIX，bash 和 zsh 都可以。
- 写文件时，内容通过 stdin 传过去，不放在命令行参数里，避免超出参数长度限制，也不会在 `ps` 里露出来。

为了方便测试，传输层抽象成接口 `Transport.run(script, { stdin, signal })`。线上用 SSH 实现，测试用本机的 `/bin/sh` 实现，同一套脚本两边都能跑。

### 4.3 工具

| 工具 | 远端实现 |
| :--- | :--- |
| read | `cat`；`test -r`；图片按扩展名判断 |
| write | `mkdir -p`；`cat > file`，内容走 stdin |
| edit | 读、写同上；`test -r && test -w` |
| ls | `ls -A1p` 一次拿到所有条目，以及哪些是目录（缓存起来，避免每个条目都单独查一次） |
| find | 优先用 `rg --files --hidden`，没有就用 `find`（跳过 `.git` 和 `node_modules`），glob 在本机匹配 |
| grep | 覆盖 `execute`：优先 `rg`，没有就 `grep -rn`；限制行数，结果截断 |
| bash | `cd <cwd> && exec bash -lc <cmd>`，没有 bash 时用 `sh`；输出流式回传；中断或超时时远端 `kill` 进程树 |

pi 的会话 `cwd` 直接用远端路径，系统提示里的 `<cwd>` 因此是正确的。另外会追加一段说明：项目在哪台主机上，`~` 不会展开。如果远端项目里有 `AGENTS.md`，也会读出来附上（最多 32KB）。

### 4.4 隔离和安全

- **会话文件**：放在 `data/remote-sessions/<project>/` 下，不放进 `~/.pi/agent/sessions/`。否则 CLI 的会话发现会按 cwd 把它们误关联到本机同路径的项目（两台 Mac 用户名相同时，路径就是一样的）。
- **资源加载**：pi 的 resource loader 用一个本机的空目录作为 cwd，以免本机同路径下的 `.pi/` 或 `AGENTS.md` 被误加载。
- **权限三档**：`auto` 会按本机的 realpath 判断文件是否在工作区内，这对远端不成立。所以远程项目的 `auto` **按 `ask` 处理**，`full` 不受影响。
- **后台任务和定时命令**：目前只能在本机执行，远程项目里会直接报错，说明原因，不会悄悄在本机执行。
- **本机才有的功能**：git 分支显示、斜杠命令（技能和 prompt 模板）在远程项目里暂时不提供。
- **wake 回合**：仍然只读。可以在远端读文件，但不能改。

## 5. 测试

- `remote.test.ts`：用本机 sh 传输，在临时目录里跑通 7 个工具的远端后端，包括读、写、编辑、ls、find、grep、bash 的输出流、退出码、中断，以及单引号转义（文件名含空格和引号）、`host` 校验。
- `app.test.ts` 新增：添加远程项目会检查远端目录（注入的传输）；远程会话里 bash 走远端传输；`auto` 按 `ask` 处理；`start_task` 被拒绝。
- 现有用例不改。

## 6. 以后

- 第二阶段：远端 runner，JSON-RPC 跑在 SSH stdio 上。
- 前端：远程项目显示主机标识，新建项目对话框里列出 `~/.ssh/config` 的主机。
- API 统一校验 `Origin`，挡跨站请求和 DNS rebinding（参考 Codex 拒绝带 `Origin` 头的连接）。
