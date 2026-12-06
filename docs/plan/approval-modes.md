# 会话三档权限控制开关（Approval Modes）方案

状态：实施中（2026-11-13）  
分支：`feat/approval-modes`

## 1. 背景与目标

pi（`@earendil-works/pi-coding-agent`）内核本身不内置权限弹窗或 OS 沙箱，而是通过扩展的 `pi.on('tool_call', ...)` 钩子将工具调用拦截权交给宿主应用。Agent Desk 目前在 `apps/server/src/agent.ts` 的 `approvalGate` 中采取写死的单档策略：`read / grep / find / ls` 直接运行，`bash / edit / write / start_task / 带命令的 create_schedule` 每次均阻塞等待前端点击 Approve / Deny。

日常编码中，频繁对工作区内安全文件编辑或 `bun test` / `git status` 等常规命令逐条点批准会打断节奏；而在信任的任务里，用户也希望一键切到全放行模式。

本方案在输入框左下角 `+` 按钮旁增加与 Codex / ChatGPT WorkBuddy 一致的**三档权限控制胶囊与下拉菜单**，并在服务端按会话持久化与执行。

---

## 2. 三档权限定义

类型定义：`ApprovalMode = 'ask' | 'auto' | 'full'`（默认 `'ask'`）

| 档位 | UI 标题与副标题 | `read / grep / find / ls` | `edit / write` | `bash / start_task` | 带 `command` 的 `create_schedule` |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **`ask`**<br>（默认，等级 0） | **Ask for approval**<br>*Always ask before editing files or running commands* | 直接运行 | 每次询问 | 每次询问 | 每次询问 |
| **`auto`**<br>（智能放行，等级 1） | **Approve for me**<br>*Only ask for external files or potentially unsafe commands* | 直接运行 | **工作区内普通文件**自动放行；以下情况询问：<br>1. 解析真实路径后位于 `workspacePath` 之外（含符号链接越界）<br>2. 命中受保护路径（`.git`、`.env` / `.env.*`、`.pi/`、SSH/密钥文件等） | **安全只读与本地校验命令**自动放行（见 §3.2）；含删除、提权、网络访问、安装/发布依赖、git 写操作、重定向写文件、子 shell / 管道拼接非白名单命令等情况询问 | 每次询问（无人值守定时执行始终需人工确认） |
| **`full`**<br>（完全访问，等级 2） | **Full access**（警示色）<br>*Unrestricted access to commands and any file on your computer* | 直接运行 | 直接放行 | 直接放行 | 直接放行 |

### 安全不变量（所有档位均严格遵守）

1. **后台主动唤醒（Wake 回合）永远只读**：无论会话处于 `ask`、`auto` 还是 `full`，由定时器、Webhook 或后台任务结果触发的 `wake` 回合无人值守且可能包含外部不可信输入，`WAKE_BLOCKED_TOOLS` 一律直接拒绝，绝不因 `full` 模式放开。
2. **远端设备提权需过 Admin Gate**：从本机浏览器（loopback）切换任意档位直接生效；从手机或局域网其他已配对设备将权限调高（`ask → auto/full` 或 `auto → full`），或者在 `POST /api/sessions` 创建会话时直接指定 `'auto' | 'full'`，必须经过 `admin.ts` 的终端一次性确认码校验。**已绑定宿主机上的 Full access 例外**：主机已经用 `--code`（或旧的 join 确认）绑到登录账号之后，已登录客户端把会话调到 `full`，或创建会话时直接指定 `full`，不再要第二次终端确认码。代价是任何已登录客户端都能给这台已绑定主机打开 Full access，不必再接触那台机器。`auto` 提权、其他管理操作，以及单机模式下非本机浏览器调到 `full`，仍要确认码。**降低权限**（如 `full → ask`）在任何设备上均立即生效，无需确认码。
3. **动态即时生效与挂起审批联动**：权限存在 `sessions.approval_mode`，每次 `tool_call` 动态读取最新值，无需重建 pi session。若当前会话有正在等待批准（`pending`）的工具调用，用户切到新档位后，服务端立即对挂起的调用重新评估：在新档位下无需审批的调用自动放行继续执行。

---

## 3. 服务端判定细节（`apps/server/src/permissions.ts`）

### 3.1 `edit` / `write` 工作区与敏感路径判定

1. **路径归一化与符号链接防逃逸**：
   - 将 `workspacePath`（展开 `~` 后）通过 `realpathSync` 取规范根路径 `realWorkspace`。
   - 对目标 `path`（去掉前导 `@`，相对路径基于 `realWorkspace` 解析）：向上查找最近一个已存在的祖先目录并执行 `realpathSync`，再拼接剩余未创建子路径，得到真实目标路径 `resolvedTarget`。
   - 若 `resolvedTarget` 不在 `realWorkspace` 内部（`relative(realWorkspace, resolvedTarget)` 为 `..` 开头或绝对路径），判定为**工作区外文件** → 需要审批。
2. **工作区内受保护路径**（即使在 `workspacePath` 内也需审批）：
   - `.git` 目录及其下所有文件（如 `.git/config`、`.git/hooks/*`）
   - `.pi` 目录及其下配置/扩展（防止模型自改扩展绕过拦截）
   - `.env` 及 `.env.*`（`.env.example` / `.env.sample` / `.env.template` 除外）
   - 私钥与凭据文件：`*.pem`、`*.key`、`id_rsa*`、`id_ed25519*`、`.npmrc`、`.netrc`

### 3.2 `bash` / `start_task` 安全命令静态判定

在 `auto` 模式下，仅当命令同时满足**不含危险特征**且**每个复合子命令均命中安全前缀**时自动放行，否则回退为人工审批：

- **一律要求审批的危险特征**：
  - 子 shell / 命令替换 / 进程替换：`` ` ``、`$(`、`<( `、`>(`
  - 输出重定向写文件：`>`、`>>`（标准错误合并 `2>&1` 允许）
  - 换行或多行脚本、后台 `&`（`&&` 与 `||` 及安全管道 `|` 允许拆分后逐段校验）
  - 提权与系统修改：`sudo`、`su`、`doas`、`chmod`、`chown`、`chgrp`、`kill`、`pkill`、`killall`、`launchctl`、`systemctl`
  - 文件删除/移动/覆盖：`rm`、`rmdir`、`unlink`、`mv`、`cp`、`dd`、`tee`、`truncate`、`shred`、`sed -i`、`perl -i`
  - 网络与远端交互：`curl`、`wget`、`ssh`、`scp`、`rsync`、`nc`、`ncat`、`telnet`、`ftp`、`open`
  - 包安装/执行任意远端包：`npm/pnpm/yarn/bun (install|add|remove|uninstall|update|publish|link|dlx)`、`npx`、`bunx`、`pip`、`brew`
  - Git 写/远端操作：`git (push|pull|fetch|clone|commit|merge|rebase|reset|checkout|switch|clean|stash|tag|branch -[dDmM]|worktree|am|cherry-pick|revert)`
  - 路径越界参数：命令参数中出现 `../` 逃出工作区或绝对路径指向工作区外（`/dev/null` 除外）
- **允许自动放行的安全子命令白名单**（允许前导 `cd <工作区内相对路径>`）：
  - 只读浏览与检索：`ls`、`pwd`、`cat`、`head`、`tail`、`wc`、`stat`、`file`、`du`、`which`、`type`、`uname`、`date`、`echo`、`printf`、`rg`、`grep`、`find`、`fd`、`jq`、`sort`、`uniq`、`cut`、`tr`、`diff`、`tree`
  - Git 只读检查：`git (status|diff|log|show|branch|rev-parse|ls-files|blame|shortlog|describe)`（且不含写标志）
  - 本项目测试、类型检查与 Lint：`bun test`、`bun run (test|typecheck|lint|check|build)`、`tsc`（含 `--noEmit`）、`eslint`、`prettier --check`、`vitest run`、`jest`、`cargo (check|test)`、`go test`、`pytest`

---

## 4. 数据与接口变更

### 4.1 SQLite 增量迁移（`apps/server/src/db.ts`）
- `sessions` 表新增列：`approval_mode TEXT NOT NULL DEFAULT 'ask'`（通过 `addColumns` 无损迁移，保留全部现有会话与消息，不改动 `SCHEMA_VERSION`）。
- `SessionDTO`（前后端 `types.ts`）新增字段：`approvalMode: ApprovalMode`。

### 4.2 HTTP 接口（`apps/server/src/app.ts`）
- `POST /api/sessions`：支持可选 `approvalMode?: ApprovalMode`（默认 `'ask'`）。若传入 `'auto'` 或 `'full'` 且请求来自非本机设备，触发 Admin 终端确认码。已绑定宿主机上指定 `'full'` 不再触发（见 §2 例外）。
- `PATCH /api/sessions/:id`：支持 `{ approvalMode?: ApprovalMode }`（可与 `title`、`wakeEnabled` 独立或组合检查）。
  - 权限等级 `rank`: `ask = 0`, `auto = 1`, `full = 2`。
  - 当 `rank(next) > rank(existing.approvalMode)` 且非本机请求时，走 `admin.verify(c, ...)` 返回 403 challenge 并打印终端确认码；前端 `api/client.ts` 已原生支持弹出验证码对话框并自动带 Header 重试。已绑定宿主机上把档位调到 `full` 直接成功，不打印码。
  - 更新成功后：调用 `agent.recheckApprovals(session.id)` 自动放行在新档位下不再需要审批的挂起工具，并通过 `hub.publish(session.id, { type: 'session', session })` 同步给所有客户端。

---

## 5. 前端交互设计（`apps/web/src/components/composer/`）

遵循 `DESIGN.md`（Quiet Workbench 单色体系 + 语义化警示色）：

1. **触发胶囊（`ApprovalModePicker.tsx`）**：
   - 位置：`Composer.tsx` 底部操作栏左侧，紧挨 `+` 按钮右侧。
   - 尺寸：与 `+`、ModelPicker 统一的 `24px`（`h-6`）圆角胶囊（`rounded-full`）。
   - 视觉状态：
     - `ask`：低调中性胶囊（`Hand` 图标 + `Ask` 或窄屏精简文案，`bg-secondary/80 text-foreground/75`）。
     - `auto`：低调中性胶囊（`TerminalSquare` / `ShieldCheck` 图标 + `Auto approve`）。
     - `full`：语义化警示胶囊（`ShieldAlert` 图标 + `Full access`，使用 `--warning` / `--destructive` 暖橙红语义提示色，复刻参考图的清晰警示感）。
2. **弹出菜单 / 移动端抽屉**：
   - 桌面端：`DropdownMenu` 向上弹出（`side="top" align="start"`），顶部标题 `How should actions be approved?`，三行选项各带图标、主标题、说明副标题与右侧当前选中 `✓`（`Full access` 行采用警示色调）。
   - 窄屏手机端：点击胶囊打开 `BottomSheet`，保证 `≥44px` 触控热区；同时在 `/permissions` 斜杠命令和手机 `+` 抽屉中提供快捷入口。
3. **新对话（尚未创建 Session）衔接**：
   - 新对话尚未落库时，选择记在前端状态（默认记入 `localStorage`，但每次打开新窗口若无记录默认 `'ask'`；为安全起见，远端非本机设备创建非 `'ask'` 会话时同样经服务端 Admin Gate 校验）。发送第一条消息调 `createSession(projectId, approvalMode)` 时一并带上。

---

## 6. 测试计划

遵守 `AGENTS.md` 测试铁律（不删、不改弱、不跳过任何现有 91 个测试，仅新增测试）：

1. **`apps/server/src/permissions.test.ts`（新增单元测试）**：
   - 覆盖 `ask` / `auto` / `full` 三档对 `read`、`edit`、`write`、`bash`、`start_task`、`create_schedule` 的判定。
   - 覆盖路径边界：工作区内普通文件、`.env` / `.git` / `.pi` 受保护文件、`../` 相对越界、绝对路径越界、符号链接指向外部目录防逃逸。
   - 覆盖 `bash` 分类：只读命令、`bun test`、复合 `&&` 命令、含 `rm -rf` / `curl` / `>` 重定向 / `$(...)` / `git push` 等拦截。
2. **`apps/server/src/app.test.ts`（新增集成测试）**：
   - `auto` 模式下安全编辑与安全命令免审直通，危险命令或工作区外写操作仍挂起等待审批。
   - `full` 模式下 `bash` / `write` 免审直通；同一会话触发后台 `wake` 回合时，`bash` / `write` 依然被拒绝（验证后台安全不变量）。
   - 挂起中的 `pending` 工具在会话切至 `full`（或满足条件的 `auto`）时立即自动放行完成。
   - 非本机设备（`PHONE`）调高 `approvalMode` 需一次性终端确认码，调低回 `ask` 无需确认码。
