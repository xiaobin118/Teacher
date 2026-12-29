# 桌面版操作手册

## 谁能看到哪些数据

本地 stdio 服务默认不监听网络，调用 [teacher_workspace](rfc-002.md) 后会开启临时本地端口。请勿分享包含访问凭据的完整链接。每个客户端启动自己的 Node 进程。它们默认使用安装目录下的 `.teacher/`，与启动的工作目录无关。若需外置存储，在各个启动进程中设置相同的绝对路径 `TEACHER_DATA_DIR`。路径应属于本人、仅供 Teacher 使用，并且不包含符号链接。建议保存在本机非同步目录中。环境变量由启动者指定，工具参数不能指定文件。

每课有一个明文 JSON 文件，含学习目标、主题、状态和有序事件。不要把隐私或密钥放进目标。课程文件不保存回答、完整反馈或聊天记录。list 只给出元数据，open 会把目标和相关步骤交给调用客户端。客户端可能把这些内容发送给模型或记入会话。不同项目使用同一个本地账户和目录时能访问同一组课程。按需分开设置目录并限制客户端授权。

0.4.0 新增独立的图谱、题库、实验和教学卡片文件。请备份整个数据目录，包括以点号开头的文件。题目、标准答案、讲解、请求类型和成绩均为明文。详见 [教学联动](teaching.md)。

## 一步一步地教

收到 `next` 先看学生意图，它只是建议。等待学生回答后才执行 `respond`，不能把原文放进参数。此时 `localPrompt` 是对应语言的内置题面，可用于衔接对话。经过多次暂停后若近 12 个检查点已无法还原题面，则为 null。学生答的是其他题或上下文不足时应先澄清。保留疑问时可以选择 hint、selfExplain 或 verify。先修回退和提示各最多 3 次。finish 和 cancel 结束本次会话，结束前先征得学习者同意。

工具没有 review 和 archive。二者只在本机 CLI 中提供。具有终端权限的助手仍可运行程序，所以需要使用客户端的终端审批控制。请本人确认评价或归档决定。复核不会更改 Quiz 成绩，也不能据此推断掌握。

### 手动复核

只有当前步骤为 respond 的活跃会话能复核。在 PowerShell 中先重新打开课程。以下示例拒绝当前评价，会产生一条新事件。只在确实要拒绝时执行。

```powershell
$s = '{"courseId":"os"}' | node bin/teacher.js open | ConvertFrom-Json
@{courseId=$s.courseId; sessionId=$s.sessionId; revision=$s.revision; decision='reject'} |
  ConvertTo-Json -Compress | node bin/teacher.js review
```

若选择 confirm 或 correct，请额外传入 rubric 对象。claim、observed、missing、misconception、explanation 都是必传的单行字符串，分别最多 240 个 UTF-16 代码单元。claim 和 explanation 必须非空。knowledgeIds 必须逐项等于当前返回的 topics，inconclusive 必须为布尔值。请用标准输入传值，避免把私密内容直接写进终端历史。

## 冲突与恢复

- `conflict` 表示另一客户端已更新、课程已存在或归档后会话变动。用 open 获取最新 sessionId 与 revision，核实动作是否已经发生，再决定下一步。
- `busy` 时稍后重试。异常退出可能遗留目录 `.teacher.lock`。等所有使用本目录的进程完全退出，备份目录后，只移除确认过期的空锁目录。程序不会自动抢锁。
- `corrupt`、`unsupported` 或 `unavailable` 时先检查数据版本、权限和链接。不要覆盖文件，离线备份后使用匹配版本恢复。桌面端写入使用同目录临时文件、文件同步和原子替换。它依赖协作式写入，无法防御能随意替换父目录的本机用户。
- `capacity` 时检查磁盘空间和限制。桌面目录最多 32 门课，每课最多 512 个事件、256 KiB。CLI 的单个 UTF-8 JSON 对象限制为 64 KiB，path、graph_save、quiz_save 和 experiment_save 放宽至 1 MiB。输入重名字段或无效 UTF-8 会被拒绝。
- `invalid`、`illegal` 和 `not_found` 时检查参数、课程 ID 与当前 actions。传入其他客户端的旧版本不会覆盖新版本。

### 归档和恢复

课程完成、取消或达到容量限制后，可在本人确认后将课程移出活动目录列表。重新开课将生成新的 sessionId，旧客户端即便持有相同的 revision 也不能覆盖新课。

```powershell
$s = '{"courseId":"os"}' | node bin/teacher.js open | ConvertFrom-Json
@{courseId=$s.courseId; sessionId=$s.sessionId; revision=$s.revision} |
  ConvertTo-Json -Compress | node bin/teacher.js archive
```

返回字段 archive 是保留原始字节的 `.teacher-archive-<uuid>.bak` 文件名，备份仍在同一目录下，不自动删除。恢复前关闭访问该目录的所有客户端，核对备份中的 session.courseId 与目标文件名，在对应的 `<courseId>.json` 不存在且容量足够时才复制回去。恢复后用 open 触发重放校验。不要覆盖新课，也不要直接复制 DSH 浏览器存储。
