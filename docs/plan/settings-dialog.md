# Settings：弹窗化、状态机收敛、性能与连续性动画

状态：§1 已实现并提交（`52458cb`、`b317212`，基于 main `68223bf` / v0.10.0）。§2–§4 是待办，写到可以直接开工的粒度。  
相关文档：`DESIGN.md` → Settings / Phone → Settings，`docs/plan/ui-continuity-animations.md`（动效基准、`useExpandFlip`、`useSlidingIndicator`），`.agents/skills/ui-continuity-animation/SKILL.md`。

测试基线：`bun run test` server **404** + web **344** = **748**。每次提交只增不减，不删测试、不加 `skip`（AGENTS.md）。

---

## 0. 范围

Settings 模块指：

- `apps/web/src/components/settings/**`（各 Section、Phone* 页面、`*-data.ts`、`settings-sections.tsx`、`SettingsPage.tsx`）
- `apps/web/src/state/settings-sheet.ts`（手机 sheet 的页面栈）
- `apps/web/src/hooks/use-hash-route.ts` 里和 `#/settings` 有关的部分
- `apps/web/src/components/ui/segmented.tsx`（只有 Settings 在用）

**不做**：服务端接口改动（§3 全部在前端解决）；Background updates / Activity 的功能本身（只是从 Settings 入口隐藏）；新增第三方依赖。

---

## 1. 已完成（本批）

### 1.1 桌面 Settings 改为弹窗

| 项 | 规格 |
|---|---|
| 组件 | `SettingsDialog`（`SettingsPage.tsx`），Base UI `Dialog` |
| 尺寸 | `min(1120px, 100vw − 48px)` × `min(820px, 100dvh − 48px)`，圆角 `--radius-dialog`（20px），Modal 阴影，现有遮罩 |
| 左栏 | `248px`，tray 底色：搜索框（打开时聚焦）、分区导航（共享滑动胶囊，`axis: 'vertical'`）、底部 `UserMenu` |
| 右栏 | 白底，内容列 `max-width: 720px`，`px-8 pt-10 pb-16`，自身滚动；右上角 ghost ✕（`top-3.5 right-3.5`） |
| 关闭 | ✕、Escape（搜索框有字时先清空搜索，不关）、点遮罩、浏览器 Back |
| 背景页 | 桌面上 `AppShell` 照常渲染；`route.name === 'settings'` 时主区显示打开前的页面（`behind`：chat / review / plugins）。hub 无 host 时背景是 `HostsPage` |
| 路由 | 仍是 `#/settings/<id>`。从应用内打开：`pushState` 并在 `history.state` 写 `settingsOverlay: true`。切换分区：`navigate(..., { replace: true })`，保留该标记。关闭：`closeSettings()` —— 有标记则 `history.back()`，否则（外链、刷新进入）`navigate(chatRoutePath(), { replace: true })` |
| 动画 | 打开 / 关闭不走 View Transition 页面滑动（`settingsOverlayToggle()` 在 `navigate` 和 `hashchange` 里都跳过）；只有 Dialog 自带的淡入 + `zoom-in-95` |
| 手机 | 不变，仍是 `PhoneSettingsSheet` |

改动文件：`App.tsx`、`AppShell.tsx`、`SettingsPage.tsx`、`use-hash-route.ts`、`DESIGN.md`。  
测试：`use-hash-route.test.ts` +3。`App.test.tsx`「hub settings with no host」的断言改为在 `dialog[name=Settings]` 内查邮箱（背景的 host 列表也显示邮箱，原查询命中两处）—— **提交说明里要逐条写出**。

### 1.2 隐藏 Activity 和 Background updates

- `Section` 新增 `hidden?: boolean`；`background`、`activity` 设为 `true`。
- `useSettingsSections()` 返回 `sections`（可见，用于列表和搜索）和 `available`（含隐藏，用于按 id 打开）。桌面 `chosen`、手机 `PhoneSettingsSheet` 按 `available` 找。
- 手机列表 *Agent* 组改为 `['models', 'worktrees', 'github', 'hosts']`（GitHub 是 main 新加的分区）。
- 直接链接 `#/settings/background`、`#/settings/activity` 仍能打开；代码和测试全部保留。恢复入口：删掉那一行 `hidden: true`。
- 测试：`SettingsSections.test.tsx` +1。

### 1.3 Segmented 共享滑动胶囊（已在 main）

main 的 `63d0f93` 用同一个 `useSlidingIndicator` 做了相同的改动，本分支原来的那个提交在 rebase 时丢弃。之前在 Chrome 里实测的结论同样适用：首帧 / 末帧与真实按钮重合，动画中途反向从当前帧接管，减弱动态效果下只做 150ms 淡入。

---

## 2. 隐式状态机：现状与改法

原则：**一个交互一个判别联合类型（discriminated union）**，照 `WorktreesSection` 的 `Step` 写。不允许用多个独立 `useState` 拼出状态；`busy` / `error` 不再单独存在，而是某个状态的一部分。

### S1. 桌面弹窗的开关（4 处真相）

现状：URL（`route.name === 'settings'`）、`history.state.settingsOverlay`、`AppShell` 的 `behind`（每次渲染 `JSON.stringify` 比较）、`SettingsDialog` 的 `shown`（淡出期间保留的分区）。

改法：

1. 新建 `apps/web/src/state/settings-overlay.ts`，导出纯函数，不加 store：
   ```ts
   /** The page Settings covers: the last route that was not Settings. */
   export function useCoveredRoute(route: Route): Route
   ```
   内部用 `useRef` 记最后一个非 settings 路由，取代 `behind` 的 `useState` + 渲染期 `setState` + `JSON.stringify`。
2. `SettingsDialog` 的 `shown` 保留（它只是为了退场动画，是正当的派生状态），但改名为 `lastSection` 并在注释里写明用途。
3. `settingsOverlay` 标记只由 `navigate()` 写、只由 `closeSettings()` 读，保持现状；补一条测试：从 review 打开 → 关闭后回到 `#/review`。

验收：`AppShell` 里不再有 `JSON.stringify`；新增测试 1 条。

### S2. 手机 sheet 的页面栈（store 与 history 双真相）

现状：`useSettingsSheet`（`open` / `page` / `stack`）+ `history.state.settingsSheet`（深度）+ `wasOpen` ref + `popstate` / `hashchange` 监听 + `PhoneSettingsRoute` 的 `setTimeout(0)` 重定向，main 的 `74ecf9a` 又加了 `prevNav`（推入方向，渲染期 `setState` 派生）。`page` 和 `stack` 可以不一致，靠 `currentStack()` 兜底（为了兼容测试里 `setState({ page })`）。

改法（一次只做一步，每步单独提交）：

1. **去掉 `page` 字段**：`page` 一律由 `stack.at(-1)?.page ?? 'root'` 派生（导出 `selectPage(state)`）。测试里的 `useSettingsSheet.setState({ page })` 改为 `useSettingsSheet.getState().show(page)`——这是改数据准备，不改断言。删除 `currentStack()`。
2. **history 只在一处同步**：把 `pushSheetEntry` / `history.go` / `popstate` 处理改用 `hooks/use-sheet-history.ts` 的 `useSheetHistory('settingsSheet', open, onDepth)`（Add Workspace 已在用，支持任意深度，本来就是照 Settings 写的）。`onDepth(0)` → `close()`，其余 → `unwindTo(depth)`；`openPage` 用它的 `pushPage()`。`hashchange` 离开判断保留在组件里。删掉 `PhoneSettings.tsx` 里的 `sheetDepth` / `pushSheetEntry` / `wasOpen`。`PhoneSettingsSheet` 里不再直接调 `history.*`。
3. `prevNav` 的方向改为从栈派生：`useRef` 记上一次的 `stack.length`，`length` 变小或回到 `root` 为 `back`，否则 `forward`；去掉渲染期 `setState`。
4. `PhoneSettingsRoute` 的 `setTimeout(0)` 保留（注释说明了原因），不动。

验收：`PhoneSettings*.test.tsx` 全过，断言不改；`settings-sheet.ts` 里没有 `currentStack`。

### S3. `TerminalsGroup`（6 个 `useState`）

现状：`adding`、`renamingId`、`renameLabel`、`confirming`、`busy`、`error`。可以同时在改 A 的名字和确认删除 B。

改法：

```ts
type HostStep =
  | { kind: 'idle'; error?: string }
  | { kind: 'adding' }
  | { kind: 'renaming'; id: string; label: string; saving: boolean; error?: string }
  | { kind: 'confirming-remove'; id: string; removing: boolean; error?: string }
```

一个 `useState<HostStep>`。进入任一非 idle 状态时，其他行的操作按钮 `disabled`。  
验收：新增测试 1 条——改名进行中点另一行的 Remove，不进入确认态。

### S4. Models：已配置的提供方、添加提供方

现状：`ConfiguredProvider` 有 `mode`（idle/replace/remove）+ `busy` + `error`；`AddProvider` 有 `editing` + `query`。

改法：

```ts
type ProviderStep =
  | { kind: 'idle'; error?: string }
  | { kind: 'replacing' }
  | { kind: 'confirming-remove'; removing: boolean; error?: string }
```

`AddProvider` 的 `editing: string | null` 本身就是合法的单状态，保留。`useSaveKey` 的 `key/busy/error` 合为 `{ key: string; status: 'editing' | 'saving' | { error: string } }`。  
验收：现有 `PhoneModels` 测试全过；新增测试 1 条——删除失败后仍停在确认态并显示错误。

### S5. Models：模型开关并发保存（会显示错数据）

现状：`useEnabledModels.save()` 每次点击发一个 `PUT /api/models/enabled`（带完整列表），之后 `await refreshModels()`。连点 3 个开关 = 3 个并发 PUT，回包顺序不定，最终状态由最后到达的那个决定，不一定是最后点的那个。`pending` 在各自 `finally` 里清，早回来的请求会先清掉还在飞的开关的乐观值，开关会闪回。

改法：

1. 串行 + 合并：`save()` 只写 `pending`，然后调度一次 `flush()`。`flush` 若已有请求在飞则只标记 `dirty`；请求结束后若 `dirty` 再发一次，发的是**当时**的完整 `pending ∪ server` 列表。保证同一时刻最多一个 PUT，最后一次 PUT 一定包含最后一次点击。
2. 回包即真相：`PUT /api/models/enabled` 已返回 `listModels()`，用它直接更新 `allModels`（需要 `ChatContext` 暴露 `setModels(list)`，或 `refreshModels(list?)` 接受现成数据），去掉随后的 `refreshModels()`。
3. `pending` 只在**最后一个**请求结束时整体清空。

验收：新增测试 1 条——mock `setEnabledModels` 让第一个请求晚于第二个返回，最终开关状态等于最后一次点击；且 PUT 调用次数 ≤ 2。

### S6. 其余小项

| 位置 | 现状 | 改法 |
|---|---|---|
| `TrustGroup` / `PhoneAccount` 的 `TrustRow` | 两份一样的 `on: boolean \| null` + `busy` + `error` + 拉取逻辑 | 抽成 `account-data.ts` 的 `useTrustSetting()`，返回 `{ status: 'loading' \| 'ready' \| 'error', on, toggle, busy, error }`；两处共用 |
| `AccountSection` | `confirmLogout` + `confirmingSession` 两个独立确认态 | 合为 `confirm: null \| { kind: 'logout' } \| { kind: 'revoke'; id }` |
| `ApplicationSection` | `projects: null \| []` 表示加载/离线，`error` 单独 | 见 §3 P5，直接删掉本地状态 |

---

## 3. 性能与数据正确性

### P1. 切换 host 后短暂显示上一个 host 的数据（bug，先做）

现状：`models-data.ts` 的 `lastProviders`、`account-data.ts` 的 `lastSessions` 是模块级变量，不分 host。hub 上从 host A 切到 host B，打开 Models 会先显示 A 的提供方，直到 B 的请求回来。

改法：改成按 key 缓存：`const lastProviders = new Map<string, Provider[]>()`，key 为 `currentTerminal() ?? 'local'`。`lastSessions` 是账号级（不随 host 变），key 用 `me.user.id`，登出时 `clear()`。  
验收：新增测试 1 条——`currentTerminal` 从 A 切到 B 后，`useProviders()` 初值为 `null` 而不是 A 的列表。

### P2. 每次进分区都重新拉取

现状：桌面弹窗 `<main key={current.id}>` 每次切分区都重建；Worktrees 每次进入都跑一次服务端 `du`（`projects/worktrees.ts:241` `folderBytes`），worktree 多时要几秒。

改法：

1. Worktrees：`readWorktrees()` 的 promise 缓存在模块级 `Map<hostKey, { promise, at }>`，30 秒内复用；`worktrees` / `hello` 事件和 Release 之后强制失效。列表仍由 `use()` 读，`useTransition` 保持“旧列表留在屏上”。
2. 其他分区（Models、Account）已有“先显示缓存再刷新”，做完 P1 即可，不另改。
3. 不去掉 `key={current.id}`（它保证分区内部状态，如搜索词、确认态，不会串到下一个分区）。

验收：手动——Worktrees 与 General 来回切 3 次，Network 面板里 `/api/worktrees` 只出现 1 次。

### P3. Models 一次保存触发 4 个请求

现状：点一个模型开关 → `PUT /api/models/enabled` → 客户端 `refreshModels()`（第 2 个）；服务端广播 `models` 事件 → `ChatProvider` 再 `refreshModels()`（第 3 个）+ `useProviders` 再 `listProviders()`（第 4 个）。保存 key 同理（`changed()` 里 `load()` + `refreshModels()`，事件再来一遍）。

改法：

1. 做完 S5 第 2 步后，开关保存只剩 PUT 本身。
2. `ChatProvider` 和 `useProviders` 对 `models` 事件做合并：同一 tick 内多次触发只跑一次（`queueMicrotask` 去抖），并且**本标签页自己刚发出的保存**（记一个 `lastLocalSave` 时间戳，500ms 内）忽略回声事件。
3. `useProviders.changed()` 去掉 `refreshModels()`，交给事件。

验收：手动——点一个开关，Network 面板只有 1 个 PUT；保存一个 key，只有 1 个 PUT + 1 个 `listProviders` + 1 个 `listModels`。

### P4. 拉取没有取消 / 乱序保护

现状：`useProviders.load`、`useAuthSessions.load`、`TrustGroup.load` 不处理“旧请求后返回”和“组件已卸载”。

改法：统一用一个计数器：`const seq = useRef(0)`；`load` 里 `const mine = ++seq.current`，回包时 `if (mine !== seq.current) return`。卸载时 `seq.current++`。  
验收：新增测试 1 条（以 `useProviders` 为例），先发后到的结果被丢弃。

### P5. 重复请求

| 位置 | 现状 | 改法 |
|---|---|---|
| `ApplicationSection` | 自己 `api.listProjects()` | 改读 `useChat().projects`；hub 无 host（没有 `ChatProvider`）时该分区本来就不显示（`hostScoped`），确认后去掉 `useEffect` 和两个 `useState` |
| `TrustGroup` + `TrustRow` | 两个组件各拉一次 `getSecurity` | S6 的 `useTrustSetting()` 共用，并加模块级缓存（同 P1 的 key 规则） |

### P6. Models 列表渲染

现状：`EnabledModels` 每个 provider 都 `visible.filter(...)`（模型数 × 提供方数），`enabledOf` 在每次渲染里被调用 2×N 次；任一开关变化，整个列表所有 `ModelRow` 重渲染；搜索词从空到非空时所有 `Collapsible` 因 `key` 变化而重建。

改法：

1. `useMemo` 一次分组：`Map<provider, ModelOption[]>`，依赖 `visible`。
2. `ModelRow` 用 `memo`，`onToggle` / `onMakeDefault` 改为传 `model.id` 的稳定回调（`useCallback` + id 参数）。
3. Collapsible 的 `key` 去掉 `search/browse` 后缀，改为受控 `open`：`open = needle ? true : openSet.has(provider)`。

验收：React Profiler——点一个开关，重渲染的 `ModelRow` 只有 1 个。

### P7. `usePrefs()` 不带 selector

现状：`AppearanceSection`、`GeneralSection`、`PhoneSettingsSheet`、`SettingsRoot` 用 `usePrefs()` 订阅整个 store，任一偏好变化整页重渲染。

改法：改用 `usePrefs(useShallow((s) => ({ theme: s.theme, ... })))`，只取用到的字段；`set` 单独 `usePrefs((s) => s.set)`。  
优先级最低，量很小，和别的条目一起顺手做。

---

## 4. 连续性动画待办

按 `ui-continuity-animation` 规范：每条单独实现、单独提交；每条做完跑 `bun run check`，并在真实浏览器做三项检查（慢速采样首尾无跳变、动画中途反向、减弱动态效果下只淡入淡出 150ms）。时长与曲线沿用 `docs/plan/ui-continuity-animations.md` §0：`--ease-continuity`，桌面 240–280ms，手机 380–450ms。

| # | 位置 | 现状 | 改法（模式） | 价值 / 成本 |
|---|---|---|---|---|
| A1 | ~~Segmented~~ | — | 已在 main（`63d0f93`），见 §1.3 | — |
| A2 | 桌面弹窗切换分区 | 右栏内容瞬间替换 | 模式 g：`<main>` 内层包一个 `div`，`key` 变化后在 `useLayoutEffect` 里调 `playContentEnter(el, direction)`。纵向导航，新内容从所选项方向进入：往下选 → 从下方 `translateY(12px)` 进入，往上选 → 从上方 `-12px`。需给 `playContentEnter` 加 `axis: 'x' \| 'y'` 参数（默认 `'x'`，现有调用不变）。240ms | 高 / 低 |
| A3 | Models 提供方分组展开 | 箭头旋转，列表一帧跳开 | 模式 h：`CollapsibleContent` 套用 `TraceCollapsibleContent` 同款写法（`MutationObserver` 观察 `data-open` → `animateHeightChange()`）。抽成 `components/ui/collapsible.tsx` 的 `AnimatedCollapsibleContent`，Trace 也改用它 | 中 / 低 |
| A4 | ~~手机 sheet 内推入/返回子页~~ | — | 已在 main（`74ecf9a`，`PhoneSheet` 子页按方向推入 / 返回） | — |
| A5 | Models：Replace key / Remove / Add key 展开表单 | 表单出现，下面的行瞬间下移 | 模式 h：行容器用 `useExpandFlip(open)`，下方兄弟节点 `translateY` 补位，表单在位移过半后淡入 | 中 / 中 |
| A6 | 搜索设置（桌面左栏、手机列表） | 不匹配项瞬间消失，胶囊瞬移 | 模式 d：FLIP——过滤前记录每行 `offsetTop`，过滤后对留下的行做 `translateY(旧 − 新) → 0`（180ms ease-in-out），消失的行不做退场（避免保留 DOM）；胶囊沿用 `layoutKey` 变化时 snap 的规则不变 | 中 / 中 |
| A7 | 打开桌面弹窗 | 从屏幕中心 `zoom-in-95` | 模式 b/f：记录触发元素（UserMenu 的 Settings 菜单项、HostsPage 的按钮）的矩形，弹窗 `transform-origin` 设为该点，`scale(0.96) → 1` + 淡入；关闭缩回同一点。由 `navigate('/settings', { state: { settingsOrigin: rect } })` 传入，无来源（外链、刷新）时退回中心 | 中 / 中 |
| A8 | Worktrees / Hosts 行内确认 | Release → Cancel + 红色按钮瞬间替换 | 按钮组宽度变化用 FLIP，新按钮淡入 120ms | 低 / 低 |
| A9 | 桌面 `Switch` | thumb `transition-transform` 无减弱动态效果分支 | 加 `motion-reduce:transition-none`（与 `PhoneSwitchTrack` 一致） | 低 / 极低 |

---

## 5. 下一步（按顺序）

每一步一个提交；每个提交前 `bun run check`，用例数只增不减。

1. ~~**提交本批**（§1）~~：已提交 `52458cb`（弹窗，提交说明写明了 `App.test.tsx` 的断言改动）、`b317212`（隐藏两个分区）。Segmented 胶囊已在 main。
2. **P1** 按 host 分缓存（显示错数据，最先修）。
3. **S5** 模型开关串行保存 + 回包即真相（显示错数据）。同一提交可带上 **P3 第 1 步**。
4. **A2** 分区切换内容进入 + **A9** Switch 减弱动态效果（都低成本，可同一提交）。
5. **A3** 可动画的 Collapsible。
6. **P3 第 2–3 步** 事件回声去重，**P4** 乱序保护。
7. **S3、S4、S6** 状态机收敛（每个组件一个提交）。
8. **P2** Worktrees 缓存，**P5**，**P6**，**P7**。
9. ~~**A4**~~ 已在 main。
10. **S1、S2** 路由 / sheet 状态收敛（改动面最大，最后做）。
11. **A5–A8** 视剩余时间决定。

待你决定：

- 弹窗遮罩的 `backdrop-blur-xs` 是否保留（保留会让背景对话看不清；去掉更接近参考图）。
- §4 里 A5–A8 是否都要做，还是只做 A2、A3、A9。
