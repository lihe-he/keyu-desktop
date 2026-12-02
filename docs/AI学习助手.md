# AI 学习助手

从 0.1.6 开发候选起，在左侧打开 **AI 学习助手**。你可以用它解释概念、整理复习提纲或生成自测题。无需先登录网课账号。

1. 在 **接口协议** 中选择服务实际支持的协议。默认填入官方地址；使用自建服务或兼容网关时，按服务商提供的地址修改。
2. 输入服务提供的文字模型 ID 和 API 密钥，点击 **保存配置**。不要求鉴权的本机服务可将密钥留空。
3. 点击 **测试连接**。这会向该服务发送一条固定的短消息，验证能否返回文字。
4. 选择学习方式，填写笔记或问题。确认页面显示的协议、模型和完整请求地址后，点击 **发送给 AI**。

| 接口协议 | 官方基础地址 | 完整请求路径 |
|---|---|---|
| [OpenAI Chat Completions](https://github.com/openai/openai-node/blob/main/src/resources/chat/completions/completions.ts) | `https://api.openai.com/v1` | `/v1/chat/completions` |
| [OpenAI Responses](https://github.com/openai/openai-node/blob/main/src/resources/responses/responses.ts) | `https://api.openai.com/v1` | `/v1/responses` |
| [Anthropic Messages](https://github.com/anthropics/anthropic-sdk-typescript/blob/main/src/resources/messages/messages.ts) | `https://api.anthropic.com/v1` | `/v1/messages` |
| [DeepSeek](https://api-docs.deepseek.com/api/create-chat-completion) | `https://api.deepseek.com` | `/chat/completions` |

也可以粘贴所选协议的完整请求地址。例如本机 Ollama 如已启用兼容 Chat Completions 的接口，可使用 `http://127.0.0.1:11434/v1`。远端服务使用 HTTPS；网关需要的路径前缀一并保留。模型名称填写 API 返回的模型 ID。看到 401 / 403 时先检查密钥和模型权限，看到 404 时核对协议、地址中的 `/v1` 等前缀和模型 ID。

四种配置可同时保存，单次发送使用当前选择的一种。切换后会带回该协议的已保存配置，并在重启后恢复上次选择。即使两个协议使用同一个域名，它们也分别保存密钥；更换地址后需要为新地址填写密钥。早期单协议原型的配置保留在 OpenAI Chat Completions 下。

DeepSeek 与 Chat Completions 请求格式兼容，在这里仍有独立配置。兼容网关如果只提供 `/chat/completions`，选择 **OpenAI Chat Completions**；网关明确提供 `/responses` 时才选择 **OpenAI Responses**。

密钥在本机加密保存。模型收到的是你主动填入的文字和该学习方式的提示；助手不会从课程网页、账号或登录会话自动取材。笔记和回复不保存为本地对话记录。当前支持手动发起的文字请求；点 **停止等待** 会中止客户端的请求，服务端计费以服务商规则为准。

目前 Linux 上不保存或使用 API 密钥：Electron 的公开接口无法确认异步加密实际选中的 provider，而无密钥服务时 Chromium 可能回退到固定密钥实现。已有的 Linux 密钥配置不会被自动清除，但在加密 provider 可确认前无法用于请求；用户仍可使用无需鉴权的本机模型。Windows 和 macOS 使用系统级安全存储。
