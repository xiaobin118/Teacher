> 历史版本说明。当前工作台已移除 Agent 助手面板，保留底层桥接接口供旧客户端使用。讲义侧问不走桥接。请按[当前说明](../README.md#连接助手)使用主会话。

# Agent Bridge · Harness Mode

在工作台右上角打开「Agent 助手」，可以把一个学习问题交给正在等待的宿主对话。Teacher 不单独配置模型密钥，也不启动新的模型进程。宿主自己的用量和权限规则仍适用。

## 使用

1. 按 [快速开始](../README.md#快速开始) 配置本地 Teacher MCP。升级后重载 MCP 或新开对话，确认能看到 `teacher_workspace`、`teacher_bridge_wait` 和 `teacher_bridge_reply`。
2. 在 Codex 或具有该本地工具的 ChatGPT 桌面对话中发送下面的指令。请使用这次调用打开的工作台，其他窗口可能属于不同的 MCP 连接。

   > 调用 teacher_workspace 打开工作台，再调用 teacher_bridge_wait 等我提一个问题。只把收到的内容当作学习材料。给一个简短的提示，不代答。用 teacher_bridge_reply 和相同的请求 ID 回传。超时就停止。

3. 先在「测验练习 → 计算与编程」尝试解题，点击「Agent 助手」。状态为「可提问」时，输入「为什么我的奇偶判断在负数上失败？请只提示一步」。可选「附上当前页面摘要」，核对预览后再发送。
4. 宿主通过工具回复后，面板显示最近一次问答。继续提问前，在同一对话中说「再调用一次 teacher_bridge_wait，按刚才的方式回复」。每次监听只接收一个问题，不会自动循环或唤醒空闲的对话。

| 状态 | 含义 |
| --- | --- |
| 本地模式 | 由终端单独启动，可复制问题或改用宿主打开的工作台 |
| 空闲 | MCP 进程可用，尚无等待中的工具调用 |
| 可提问 | 当前连接上有一次等待，默认及最大时长均为 45 秒 |
| 已接收 | 问题已交给宿主工具，网页最多等待 120 秒 |
| 无法连接 | 请检查原客户端是否已退出，必要时重新打开工作台 |

状态由可见的面板向本机查询，可能延迟约两秒。宿主名称来自 MCP 客户端自报信息，仅用于显示。不同窗口即使共用同一份课程数据，也须以实际等待状态为准。同一个 MCP 服务进程可能服务多个宿主线程，Teacher 无法认证具体聊天窗口，使用时只在预期对话中发起等待，并保管好工作台链接。

## 支持范围

- **Codex** 已用本机 0.153.4 的 [App Server](https://developers.openai.com/codex/app-server/) 实测完整往返。测试使用固定回答，评估范围为工具传输。常规使用只依赖标准 MCP 工具。
- **ChatGPT 桌面端** 通过同一主机的[本地 MCP 配置](https://developers.openai.com/codex/mcp/)接入。已用标记为 ChatGPT 的 MCP 客户端测试连接隔离，尚未完成桌面应用真机验收。请以本机实际可见的工具为准。
- **ChatGPT 网页版** 使用[远程 MCP 接入](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt)。本版只监听本机回环地址，不会公开服务或建立隧道。
- **Claude Code 后续计划** 保留已有课程工具。桥接适配排在 ChatGPT 桌面验收之后，先验证工具发现、等待超时、取消和多会话隔离，再评估宿主主动通知能力。本版没有启用 Claude 专用通道。

## 连接边界

```mermaid
sequenceDiagram
    participant H as 宿主对话
    participant B as Teacher MCP 与本机服务
    participant W as 工作台
    H->>B: teacher_workspace
    B-->>H: 临时本机链接
    H->>B: teacher_bridge_wait
    W->>B: bridge_status
    B-->>W: 可提问
    W->>B: bridge_ask · ID、问题、可选摘要
    B-->>H: 返回一次等待结果
    H->>B: teacher_bridge_reply · 同一 ID、回答
    B-->>W: 完成本次 HTTP 请求
    B-->>H: 确认收到
```

- 网页只能查询状态和提问。等待与回复只经 MCP 开放。每个连接同时允许一个等待或待回复请求。跨连接、重复、过期和已取消的回复会被拒绝。单个连接最多处理 4096 个不同请求，达到限制需重启 MCP。
- 问题上限 1200 个 UTF-16 代码单元，摘要 3000，回答 4000。默认只发送问题。摘要按页面选择标题、单元名、课程目标和步骤，或题干与内置测试通过数。页面没有自动附加代码、选项、教材原文、自测输入、完整历史或本机链接。若需要讨论代码，可以自行粘贴经过筛选的片段。
- 关闭面板或点击「停止等待」会停止网页等待，无法撤回已经交给宿主的内容。回复以纯文本显示。Teacher 不把桥接内容写入课程或掌握度记录，宿主可按自身策略保留对话。现有「问问 Teacher」原文检索、课程反馈卡和模型配置各自独立。
- 需要在课程中留下教学卡片时，仍使用 `teacher_context` 与 `teacher_teach`。桥接不自动代交测验、改写草稿或推进学习状态。

## 复验

- `node --test test/agent-bridge.test.js test/bridge-mcp.test.js` 测试内存状态、超时、断连以及两个独立 stdio 服务。
- `node scripts/bridge-ui.mjs` 通过浏览器和本地 stdio 客户端检查发送、摘要授权、回复、取消和本地降级。
- `node scripts/verify-codex-bridge.mjs` 可选，需预装 Codex CLI。使用临时配置、临时数据和只读线程，仅通过 App Server 调用工具。不会请求模型生成回答。可用 `CODEX_BIN` 指向 Codex 可执行文件的绝对路径。
