# 冷启动提速方案（xbots.now 首次打开）

状态：已实施（步骤 1–4），待部署验证  
分支：`perf/cold-start`  
日期：2026-12-06  
关联：`docs/plan/remote-history-loading.md`（进入机器之后的数据加载）、`docs/plan/accounts-and-hosts.md`

## 1. 问题

用户在浏览器里第一次打开 `https://xbots.now`（或者部署后缓存失效）时，要等好几秒才看到登录页或机器列表。本方案只管**从输入网址到首屏可交互**这一段；进入某台机器后的会话、历史加载见 `remote-history-loading.md`。

## 2. 实测（改动前）

| 项目 | 数据 |
| :--- | :--- |
| HTML TTFB | 0.1–0.2s（源站和 Cloudflare 都不是瓶颈） |
| 静态资源 | CF 缓存命中、brotli 压缩；回源 0.2–0.3s |
| 首屏 JS | **一个** `index-*.js`：2.59 MB 原始 / 767 KB gzip / 775 KB br |
| Lighthouse（移动端 Slow 4G + 4x CPU） | FCP = LCP = TTI = **5.5s**，性能分 66 |
| 首屏未用到的 JS | 776 KB 中 **606 KB（≈80%）** |

主包构成（sourcemap 统计，原始字节）：

| 依赖 | 体积 | 首屏需要？ |
| :--- | ---: | :--- |
| `@pierre/diffs` | 515 KB | 否（Changes 面板） |
| `@xterm/xterm` | 326 KB | 否（终端面板） |
| `react-dom` | 207 KB | 是 |
| `@base-ui/react` | 194 KB | 部分 |
| `parse5` / `streamdown` / `marked` / `micromark` / shiki core 等 | ≈400 KB | 否（对话 Markdown 与代码高亮） |
| `react-resizable-panels` | 49 KB | 否（两栏布局） |

## 3. 原因

1. **没有代码分割。** `App.tsx` 静态引入 `AppShell`，登录页、机器列表也要先下载并执行整套聊天工作区（diff、终端、Markdown、高亮）。只有一个包，每次部署哈希都会变，所有用户都要重新下载。
2. **JS 跑起来之前一直白屏。** `index.html` 里只有空的 `#root`，"Connecting…" 要等 React 渲染后才出现。
3. **启动时请求串行。** JS 执行完以后依次请求 `/auth/status` → `/auth/me`；中心模式下 SSE 的首个 `hello` 还会再拉一次 `/api/terminals`，但 `me.terminals` 里本来就有这份列表。每一步都是一次完整往返（实测 100–500ms，国内直连 CF 会更慢）。
4. 网络（待验证）：国内直连 Cloudflare 免费套餐，往返时间和带宽都不稳定，包越大受影响越明显。前三项改完，这里的影响也会跟着变小。

## 4. 方案与步骤

每一步单独提交，提交前跑 `bun run check`，用例总数不减少（见 `AGENTS.md`）。

### 步骤 1：代码分割（收益最大）

- `App.tsx`：用 `React.lazy` 加载 `AppShell`（连同它带进来的 ChatProvider 子树、side panel、Markdown、高亮、xterm、diffs），登录页和机器列表都不再下载它。
- `SidePanel`：`ChangesTab`（`@pierre/diffs`）、`TerminalTab`（`@xterm/xterm`）改成按需加载，第一次打开对应面板时再下载。
- 设置页里 Skills 的 Markdown 预览改成按需加载，避免 `SettingsPage` 把 streamdown 带进首屏。
- 登录完成后，空闲时预取 `AppShell` 分块，点进机器时就不必再等下载。
- `vite.config.ts`：`manualChunks` 把 `react` / `react-dom` 等稳定依赖拆成单独的 vendor 分块，部署后只要依赖没变就继续命中缓存。
- 目标：登录页 / 机器列表首屏 JS ≤ 250 KB gzip。

### 步骤 2：消除白屏

- `index.html` 内联一个与 `GateLayout` 外观一致的静态占位（Logo + "Agent Desk" + "Connecting…"），只用内联 CSS，HTML 一到就能画出来；React 挂载时直接替换掉。
- 构建时把样式表 `<link>` 从 `<head>` 挪到 `#root` 之后（`vite.config.ts` 的 `stylesheetAfterBoot`）。放在 `<head>` 里会阻塞首次绘制，占位卡片要等整份 CSS 下载完才出现。
- `main.tsx` 渲染前先等样式表加载完。实测 Chrome 会自己等，Safari（WebKit）不会，不等的话会先渲染出一版无样式的页面。
- AppShell 的预取改成等 `load` 和字体都就绪、主线程空闲后再发，避免和首屏抢带宽（实测会把登录后的 LCP 从 5.9s 拖到 11.4s）。

### 步骤 3：减少启动往返

- 服务端 `/auth/status`：已登录时直接附带 `me`（与 `/auth/me` 内容一致，同样续期会话）。`/auth/me` 保留不动。
- 前端 `AuthProvider`：`status.me` 存在时不再请求 `/auth/me`；兼容老服务端（没有 `me` 字段就照旧请求）。
- ~~`TerminalProvider`：首个 SSE `hello` 不再重复拉 `/api/terminals`~~ **未做**：机器列表直接用 `me.terminals` 渲染，这次刷新在后台进行，不在首屏关键路径上；跳过它反而可能漏掉 `/auth/status` 与 SSE 建连之间上线的机器。

### 步骤 4：验证

- `vite build` 对比各分块体积；本地起 hub，用 Lighthouse（移动端）对比 FCP / LCP / TTI。
- 回归：登录、注册、机器列表、进入机器、打开 Changes / 终端面板、设置页 Skills。

## 5. 不在本次范围

- Cloudflare 侧配置（关掉 Web Analytics 注入、打开 Early Hints、国内线路）：需要后台权限，单独评估。
- 进入机器后的数据加载：见 `remote-history-loading.md`。
- 生产部署：按 `accounts-and-hosts.md` 的约定，不擅自部署到 `https://xbots.now`。

## 6. 结果

提交（`perf/cold-start`）：

1. `perf(web)`：拆出聊天工作区、diff 查看器和终端
2. `perf(web)`：`index.html` 内联 Connecting 占位
3. `perf(auth)`：`/auth/status` 附带 `me`，省掉一次往返
4. `perf(web)`：样式表挪到占位之后；预取推迟到页面加载完成

### 体积（`vite build`）

| 分块 | 改动前 | 改动后 | 何时下载 |
| :--- | ---: | ---: | :--- |
| 首屏 JS（`index` + `react`） | 2.59 MB / 767 KB gzip | 585 KB / 188 KB gzip | 首屏 |
| AppShell（文件名为 `mermaid-*.js`，Rollup 按其中一个模块起的名） | — | 1.08 MB / 329 KB gzip | 机器列表空闲时预取 / 进入机器 |
| `ChangesTab` | — | 579 KB / 162 KB gzip | 首次打开 Changes |
| `TerminalTab` | — | 342 KB / 88 KB gzip | 首次打开终端 |

`react` 分块只在依赖升级时变化，部署后通常仍能命中缓存。

### 首屏时间（本地 hub，Lighthouse 移动端；本地不压缩，绝对值偏高，看相对变化）

| 场景 | 指标 | 改动前 | 改动后 |
| :--- | :--- | ---: | ---: |
| 未登录（登录页），真实 Slow 4G 节流 | FCP | 16.2s | **0.7s** |
| | LCP | 16.8s | **6.6s** |
| 已登录（机器列表），真实 Slow 4G 节流 | FCP | 16.2s | **0.6s** |
| | LCP | 17.4s | **6.6s** |
| 已登录，启动请求 | | `status → me → events → terminals` | `status → events → terminals` |

线上有 brotli，传输字节约为本地的 1/3，改动后的 LCP 会再低不少；部署后用同样的方法在 `https://xbots.now` 复测，把数据补到这里。

### 回归

- `bun run check` 通过；测试 243 → 247（新增 desk / hub 的 `/auth/status` 用例、`AuthProvider` 启动用例），原有用例未改。
- 生产构建实测：Chromium、WebKit 下占位先出现，CSS 到达前 React 不挂载，挂载时样式已就绪。
- 冒烟：注册 / 登录 → 工作区 → 对话 Markdown → Changes（按需加载 `ChangesTab`）→ 终端（按需加载 `TerminalTab`），控制台无报错。

### 后续可选

- Cloudflare：关掉 Web Analytics 的注入脚本，打开 Early Hints，评估国内直连线路。
- hub 自己的静态资源没有压缩（现在靠 CF）。不经 CF 直连 hub 的部署可以加 gzip / br 预压缩。
