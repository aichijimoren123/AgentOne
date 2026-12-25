# watch_video：让代理看视频

状态：已实现

## 1. 做法

代理调用 `watch_video({ path, question, start?, end? })`，desk 把视频（画面和声音）发给一个能看视频的模型，把它的文字回答交还给代理。对话用什么模型都行，视频也不占对话的上下文。

- **发送**：pi 没有视频类型的内容，但图片块的 `mimeType` 和数据会原样发出去，所以把视频放进图片块，走 `modelRuntime.completeSimple`。登录、网关、用量都沿用 pi 的，不另写对接代码。
- **审批**：视频会离开本机，所以 Ask 和 Approve for me 都要问，卡片写明发给哪个模型；Full access 不问；后台唤醒回合不能用。
- **大小**：一次最多 50 MB，和上传上限相同。macOS 上用系统自带的 `avconvert` 截取片段、压缩过大的 MP4 / MOV；别的系统把时间段写进问题里，过大就报错并说明怎么办。
- **没收到视频**：有的网关会丢掉不认识的内容，仍然返回 200。提示词要求模型没收到时只回 `NO_VIDEO_RECEIVED`，工具据此报错，不把编出来的回答当结果。

## 2. 选哪个模型

pi 只标了文字和图片，所以 desk 自己问：OpenAI 兼容的提供方看它的 `/models`（magpie 的 `modalities.input`、OpenRouter 的 `architecture.input_modalities`），Google 自己的接口上所有 Gemini 都算。列表缓存 10 分钟。

自动选择的顺序：能听声音的 → Gemini → 版本新的 → 不带 flash / lite / mini 的。设置 → Models → Video model 可以指定，存在 `desk_settings.video_model`；指定的模型不再能看视频时退回自动。

## 3. 实测（2026-12-25，magpie → LLMToken → Gemini 4 Hydrogen）

| 传法 | 结果 |
| :--- | :--- |
| `image_url`，`data:video/mp4` | 画面和声音都收到（现在用的） |
| `file` 部分 | 同上 |
| `video_url` | 返回 200，但视频被丢掉 |
| 画面、声音分开传 | 只收到声音 |

28 秒 1080p、10 MB：约 20 秒看完，约 3,000 输入 token，$0.015。50 MB：约 60 秒。

## 4. 没做

YouTube 链接；超过 50 MB 的 Google Files API 上传；自定义帧率；GPT-6.3 Astra 的 `video_read`（要走 Responses API，并由 desk 按请求返回画面和声音）；看视频的花费还没有计入对话的用量。
