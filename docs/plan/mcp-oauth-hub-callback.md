# MCP 登录走 hub 回调（A 方案）

状态：已实施（2026-12-19）

## 1. 问题

现在 Settings → Apps 里点 Connect 登录 OAuth 的 MCP 服务器（Cloudflare、Notion、Linear……），用的是 pi 命令行的登录身份：

- 申请方显示 **pi**（Client ID `https://pi.dev/oauth/client.json`），不是 Agent Desk；
- 回调地址是宿主机自己的 `http://127.0.0.1:<端口>/callback`（`pi mcp login` 的做法）。

浏览器和宿主机在同一台电脑上时会自动完成；在手机或别的电脑上，授权后浏览器跳到**它自己的** 127.0.0.1，页面打不开，用户得把地址栏复制回 Agent Desk 粘贴。授权页上还有一条 "Local redirect" 警告。

目标：点 Connect → 打开授权页 → 点授权 → 连上。不填、不粘贴任何东西。

## 2. 做法：hub 只做回调中转

宿主机通过 hub 连接时（`terminal join` 之后，`link.json` 里有 hub 地址和 terminal id），登录的回调地址改成 hub 上的一个公开地址：

```
https://<hub>/api/terminals/<terminalId>/plugins/mcp/oauth/callback
```

流程：

1. 用户点 Connect。宿主机用**动态客户端注册（DCR）**向 MCP 服务器的授权服务注册一个名为 **Agent Desk** 的客户端，`redirect_uris` 就是上面的 hub 地址；生成 PKCE 校验值，返回授权链接。
2. 用户在授权页点授权，授权服务把浏览器重定向到 hub 的回调地址，带 `code` 和 `state`。
3. hub 不验证登录（授权服务的重定向不带 Agent Desk 的 cookie），按路径里的 terminal id 把这个请求原样转发给那台宿主机（和 webhook `/api/terminals/<id>/hooks/...` 走同一条路）。
4. 宿主机按 `state` 找到等待中的登录，用自己手里的 PKCE 校验值换 token，存进 `<agent-dir>/mcp-auth.json`，返回一个"已连接"页面；原来的 Agent Desk 页面通过已有的登录状态流收到 `done`，自动回到 Apps 并提示已连接。

hub 只经手一次性的授权码，**不保存任何凭据**，也不转发 MCP 流量：

- 授权码离开 PKCE 校验值（只在宿主机）换不到 token；
- token 只存在宿主机，MCP 请求仍由宿主机直连服务器；
- `state` 由宿主机生成、只用一次，hub 只把请求转给路径里那台宿主机，由宿主机核对。

不是"MCP 门户"（hub 保存所有人的 token、代理所有 MCP 请求）。门户以后给云上的 Bots 用时再考虑。

## 3. 为什么用 DCR，不用我们自己的 Client ID 文档

pi 运行时续期 token 的顺序是：**先用存下来的客户端**（`mcp-auth.json` 里的 `clientInformation`），没有才用 Client ID 文档，而文档固定是 pi.dev 的（`@earendil-works/pi-mcp` `runFlow`：`client = stored ?? document`）。

- 用我们自己的 Client ID 文档（例如 `https://xbots.now/oauth/client.json`）登录：文档客户端不存进 `mcp-auth.json`，pi 续期时会拿 pi.dev 的 client_id 去续，授权服务拒绝，token 过期后就得重新登录。
- 用 DCR 登录：注册得到的客户端存进 `mcp-auth.json`，pi 续期直接用它，和回调地址无关。

所以 hub 回调模式固定用 DCR（`clientRegistration: 'dcr'`，`clientName: 'Agent Desk'`）。不改 pi。

2026-12-19 实测：目录里的 OAuth 服务器（Cloudflare、Notion、Linear、Sentry、Supabase、Figma）都提供 `registration_endpoint`；Cloudflare 接受 `client_name: "Agent Desk"`、`redirect_uris: ["https://xbots.now/..."]` 的注册。Stripe 的授权服务元数据没探测到，走不通时退回原来的方式（见 §4）。

## 4. 什么时候用哪种

| 情况 | 回调 |
|---|---|
| 宿主机经 hub 连接，hub 地址是 https（或本机回环，开发用） | hub 回调，不用粘贴 |
| `mcp.json` 里这个服务器配了 `oauth.clientId`、`oauth.callbackUrl`、`oauth.callbackPort` 或 `clientRegistration: "cimd"`（预先注册好的客户端） | 原来的本机回环 + 粘贴 |
| 单机版（没接 hub） | 原来的本机回环 + 粘贴（在服务端本机的浏览器里会自动完成） |

登录接口的返回多一个 `mode: 'callback' | 'paste'`，页面据此决定显不显示粘贴框。`callback` 模式下粘贴接口仍然可用（兜底）。

## 5. 改动

服务端：

- `plugins/mcp-oauth.ts`：`createMcpOAuthService({ callbackUrl })`；有回调地址时不开本机端口，用 DCR，等待"回调到达或粘贴"；新增 `receive(params)`，按 `state` 交给等待中的登录，并等它换完 token。
- `plugins/routes.ts`：`GET /api/plugins/mcp/oauth/callback`，返回一个简单的 HTML 结果页（CSP 禁脚本，`no-store`，`no-referrer`，输入全部转义）。
- `app.ts`：选项 `mcpOAuthCallbackUrl?: () => string | null`；经 hub 连接的宿主机放行这个路径（不要求 hub 转来的设备头）。
- `link/terminal-link.ts`：`mcpOAuthCallbackUrl(config)` 由 `link.json` 算出回调地址（https 或回环才给）。
- `index.ts`：terminal 模式传入它。
- `link/gateway.ts`：这个路径免登录、按 terminal id 转发；宿主机离线时直接返回 HTML 说明。

网页：

- `startMcpSignIn` 返回 `mode`；`callback` 模式下，桌面对话框和手机登录页都不显示粘贴框，只显示"在 <应用> 里点授权，完成后自动回来"和"再次打开"按钮。

## 6. 测试

- 服务层：回调模式注册的客户端名是 Agent Desk、`redirect_uri` 是 hub 地址；回调到达后完成；授权服务返回 `error` 时失败并带原因；不认识的 `state` 被拒；回调模式下粘贴仍能完成。
- **pi 续期**：hub 回调模式登录后把 token 改成已过期，跑 `pi mcp list`，pi 用存下的 DCR 客户端续期成功（测试 OAuth 服务器加可选的 refresh token）。
- hub 集成：经 hub 发起登录 → 授权 → 不带 cookie 访问 hub 回调地址 → 宿主机完成，状态 `done`；宿主机离线时 hub 返回 HTML 说明。
- `terminal-link`：https / 回环给地址，局域网 http 不给。
- 网页：`callback` 模式下桌面和手机都没有粘贴框，收到 `done` 后回到 Apps。

### 6.1 走查记录（2026-12-19）

在 `/tmp` 里起了一套隔离的 hub（`127.0.0.1:3210`，构建好的网页）+ 一台绑定的宿主机 + 本地 OAuth 测试服务器，iPhone 14 视口，浅色、深色各走一遍，`pageerror` / `console.error` 为零：

- Settings → Apps → 自己加的测试服务器 → Sign In：登录页只有 Open notes 和"Waiting for notes…"，没有粘贴框、没有 Finish；
- 点 Open → 新标签页经授权服务跳到 hub 的回调地址，显示"Connected to notes"；原页面自动回到 Apps，显示"Connected to notes."；
- Cloudflare（真实的 `mcp.cloudflare.com`）→ Sign In → Open：授权页的申请方显示 **Agent Desk**，回调目的地是 hub（本地走查时是 `127.0.0.1:3210`，所以 Cloudflare 额外显示 Local redirect 提示；线上是 `xbots.now`，不会有这条）。没有账号，没有点授权。

走查时发现：hub 的主机列表页（还没打开任何主机）上，手机设置 sheet 的 Apps 行会去请求 hub 自己的 `/api/connectors`，得到 404。`useApps` 现在在 hub 没选主机时不请求，换主机时也不再先显示上一台主机的列表。

## 7. 上线

hub（xbots.now）和宿主机都要升级到包含这个改动的版本：hub 不认识新路径时回调会 404；宿主机是旧版时仍然走粘贴。
