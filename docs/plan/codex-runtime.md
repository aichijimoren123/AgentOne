# Agent 运行时：pi 与 Codex

状态：第一步已实施（2027-01），第二、三步待做  
关联：`lody-gap.md`（原先把多运行时列为不做，由本方案取代）、`approval-modes.md`

## 1. 目标

终端上装了 Codex，就能在平台里新建 Codex 对话：发消息、看流式回复、审批、停止、续聊。pi 的行为不变。

## 2. 决定

| 问题 | 结论 |
| :- | :- |
| 怎么接 Codex | 官方的 `codex app-server`（stdio 上的 JSON-RPC），不解析它的会话文件，不走 ACP |
| 能否中途换 agent | 不能。每个对话固定一种运行时，两边的历史不通用 |
| 代码怎么分 | 每种运行时一个目录，互不引用；目录外的代码只认 `AgentRuntime` 接口 |
| 进程 | 整个服务共用一个 app-server，每个对话是其中一个 thread；没有对话在跑，5 分钟后退出 |
| 已有的 Codex 会话 | 第一步不导入 |

## 3. 结构

```
apps/server/src/runtimes/
  runtime.ts       接口 AgentRuntime，以及 TurnInput、Unsent、WakeOutcome 等共用类型
  runtimes.ts      分发：按对话的 runtime 找到对应实现
  turn-host.ts     与 agent 无关的回合管理：占用、收尾、失败提示、退回未发消息
  permissions.ts   三档审批规则
  pi/              pi-runtime.ts（原 agent/agent.ts）及 pi 的扩展
  codex/           app-server.ts 进程与 RPC · protocol.ts 协议子集 · items.ts 条目转成消息行
                   models.ts 模型列表 · codex-runtime.ts 实现
```

加一种 agent：新建目录并实现 `AgentRuntime`，在 `app.ts` 注册，再补上 `RuntimeId`。做不到的能力在 `supports` 里标 `false`，接口返回 409，前端隐藏入口。

仍有两处直接用 pi：唤醒的“要不要说”判断和 Side Chat，都是借 pi 的模型做一次无工具调用（`resolveModel`）。pi 会话文件的同步（`chat/pi-session-sync.ts`）也还在 `chat/` 里，对 Codex 对话是空操作。

数据：`sessions.runtime`（默认 `pi`）、`sessions.runtime_ref`（Codex 的 thread id，第一轮真正开始后才写）。

接口：`GET /api/runtimes`；`GET /api/models?runtime=codex`；`POST /api/sessions` 可带 `runtime`。旧终端没有 `/api/runtimes`，前端按只有 pi 处理。

## 4. 审批

| 平台 | Codex `approvalPolicy` | 沙箱 | 效果 |
| :- | :- | :- | :- |
| Ask | `untrusted` | `workspace-write` | 命令和改文件都问。0.179.0 实测连 `cat` 也问 |
| Auto | `on-request` | `workspace-write` | 沙箱内直接跑，要出沙箱（联网、写目录外）才问，卡片上显示 Codex 给的理由 |
| Full | `never` | `danger-full-access` | 不问 |

- `approvalsReviewer` 固定为 `user`，否则可能由 Codex 的自动审查代答。
- 一次 patch 改多个文件时 Codex 只问一次。界面每个文件一张卡片，全部同意才放行，拒绝一个就整体拒绝。
- 拒绝会停止本轮，与 pi 一致。
- 子 agent 的审批显示在发起它的对话里。
- 回合中途收紧权限，要到下一轮才对 Codex 生效；放宽到 Full 会立即放行正在等的审批。

## 5. 已知限制

- 插件的 hooks、`send_message`、定时、后台任务、看视频、富回复在 Codex 对话里都没有。
- Codex 对话不接受后台唤醒：还没有办法保证唤醒回合只读。
- 同一个 thread 若同时在 Codex 自己的客户端里打开，那边写的内容不会同步过来。
- 删除对话会归档 Codex 的 thread（`codex unarchive` 可恢复），不真删。
- 上下文用量只在内存里，服务重启后到下一轮才有。
- app-server 标着 experimental。未知的事件和条目一律忽略；只在 0.179.0 上实测过。
- 找不到 `codex` 时可设 `AGENT_DESK_CODEX_BIN`。

## 6. 后续

1. **第二步**：[发现、分页读取和安全续聊已有 Codex 会话](codex-native-sessions.md)。先验证跨端状态和写入协调，未验证前只读。fork、手动压缩和 Codex skills 进斜杠菜单独立交付。
2. **第三步**：平台能力经 MCP 提供给 Codex（定时、后台任务、`send_message`），只读唤醒，Side Chat。

## 7. 测试

`runtimes/codex/*.test.ts` 用 `fixtures/fake-codex.ts` 冒充 `codex`，事件形状照 0.179.0 的真实记录写，不需要装 Codex。升级 Codex 后用 `codex app-server generate-ts --out <目录>` 对照 `protocol.ts`。
