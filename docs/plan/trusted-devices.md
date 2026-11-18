# 信任已配对设备（个人模式）

状态：已实施

## 思路

- **配对码把设备和主人绑定。** 配对时看得到终端，说明能接触这台机器，之后由设备 cookie 代表这个证明。
- **个人模式下，已配对设备就等于主人本人。** 管理操作（吊销设备、API key、添加项目、Webhook、调高会话权限）都不再要终端确认码。

未配对的浏览器仍然一律 401。这道门防的是局域网里的其他人，以及网页发起的跨站请求，个人模式也不放开。

## 规则

| 动作 | 本机浏览器 | 远端已配对设备 |
| :--- | :--- | :--- |
| 打开 | 可以 | 403，否则偷到 cookie 的人能自己把门打开 |
| 关闭 | 可以 | 可以，收紧权限不需要确认 |

- 默认关闭。关闭时行为和以前完全一样，现有测试照常覆盖。
- 设置存在 `desk_settings.trust_paired_devices`，服务重启后保留。
- 代价：手机丢了或没锁屏，拿到的人就有完全控制权。遇到这种情况，在本机 Settings → Devices 立即吊销那台设备。

## 实现

- `db.ts`：`trustsPairedDevices` / `setTrustPairedDevices`
- `admin.ts`：`createAdminGate({ trusted })`，`verify` 在本机请求或 `trusted()` 返回 true 时直接放行
- `app.ts`：`GET/PUT /api/security`；`/api/me` 增加 `trustPairedDevices` 字段；改动后广播 `security` 事件
- 前端：`settings/TrustGroup.tsx`，显示在 Devices 分区顶部

## 测试

`app.test.ts` 新增 2 个用例，现有用例不动：
- 远端设备不能打开开关；本机打开后，远端添加项目、以 `full` 权限创建会话都不用码；远端关闭后又需要码
- 开关重启后保留；未配对的浏览器仍然是 401

## 以后

需要更严格的时候，可以在 admin gate 里再加一层密码或 Passkey，作为终端码之外的另一种确认方式。
