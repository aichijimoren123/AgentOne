# Agent Desk

在自己的电脑上开一个本地控制台，用手机或浏览器驱动编码代理。这一版是可工作的聊天界面，加上本机 Hono 服务和模拟代理循环，用来打磨布局和实时通道。还没有接上真实的 Codex / Claude。

浏览器 ↔ 本机 Hono 服务 ↔ 模拟代理

会话、项目和配对信息写在本地 SQLite，文件在 `data/`，不进 git。

## 环境

需要 [Bun](https://bun.sh) 1.1 或更新版本。

## 启动

```bash
bun install
bun run dev
```

- 界面：<http://127.0.0.1:43123>
- 服务：<http://127.0.0.1:8791>

服务启动时会在终端打印一次性配对码。在网页里输入该码，换取只存在本机的会话 cookie。码用过或过期后，终端会再打印一个新的。

分开启动：

```bash
bun run dev:server
bun run dev:web
```

测试与类型检查：

```bash
bun test
bun run typecheck
```

## 这一版有什么

- 浅色两栏：左侧对话历史（Today / Last 30 Days / Older，可搜索、可折叠），右侧对话区；窄屏下侧栏变成抽屉
- 新对话先显示居中的输入框，发出第一条消息时才创建会话
- 输入框里切换模型（Desk Mock / Desk Mock Mini），选择会记在本机浏览器
- 设备配对后才能访问接口
- 用 SSE 流式输出模拟回复，连接静默断开后会自动重连
- 模拟代理会停下一次 shell 调用，等你批准或拒绝后再继续

前端代码在 `apps/web/src`：`api/` 请求、`state/` 鉴权与对话状态、`hooks/`、`components/{auth,layout,sidebar,chat,composer}`。

## English

Agent Desk is a local web console for driving a coding agent from a phone or browser. Version 0.1 is the shell plus a mock agent: no real CLI, terminal, or remote database.

```bash
bun install
bun run dev
```

Open <http://127.0.0.1:43123>, enter the one-time code printed by the server, then use the seeded chat. The mock agent streams a reply and pauses on a shell tool call until you approve or deny it. SQLite lives in `data/`.
