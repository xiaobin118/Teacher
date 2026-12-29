# Teacher

把自己的问题或讲义变成一门本地课程。可以直接开始阅读、练习，也可以接入 Codex 或 ChatGPT 桌面端。首次启动无需 DSH 或模型密钥。

[快速开始](#快速开始) · [截图教程](#截图教程) · [试用示例](#试用示例) · [连接助手](#连接助手) · [功能指南](#功能指南)

## 快速开始

**已经安装好了？** 在 Teacher 目录运行 `npm run workspace`，打开终端显示的完整本机链接。已连接 Teacher 的 Codex 用户也可以直接说「调用 teacher_workspace，打开学习工作台」。

首次安装请准备 Node.js 22.13+ 或 24 LTS。在终端依次执行以下命令。已经下载仓库的用户可以直接在项目根目录从 `npm ci` 开始。

```sh
git clone https://github.com/xiaobin118/Teacher.git
cd Teacher
npm ci --omit=dev --ignore-scripts
npm run workspace
```

**第一步只需写下你想学的内容。** 没有教材就按 Enter 开始。有讲义就点「创建并导入资料」。课程 ID 自动生成。课程保存在本机，工作台链接含临时访问凭据，请勿分享。

![首次启动，输入学习目标后选择开始学习或创建并导入资料](docs/images/start.png)

## 截图教程

### 从一个问题开始

输入「弄懂递归的终止条件」，按 Enter。自己先试着回答，也可以在已连接的助手对话里讨论。点「我已回答」记录这一步，Teacher 不会自动保存或评分你的回答。想要补充课本时，点击「课程路线与教材」。

<details>
<summary>查看课堂操作截图</summary>

![独立作答、提示和学习反馈](docs/images/lesson.png)

</details>

### 从教材开始

1. 在首次启动页输入「理解分页与地址转换」，点击「创建并导入资料」。这一步会创建本地课程。已有课程时，打开该课程，点击「课程路线与教材」。
2. 选择 PDF、Markdown 或文本文件，也可以选择「课程网页」。如果手边没有文件，在资料名称填写「虚拟内存笔记」，把下面的内容粘贴到正文。

```md
# 地址转换
页表记录虚拟页到物理页框的映射。
# 快表
TLB 缓存最近使用的地址映射。
# 缺页
访问尚未驻留的页面时，操作系统需要处理缺页。
```

3. 点「预览课程目录」，检查分节与原文行号。勾选已核对后点「确认导入」。当前每门课绑定一份资料，更换资料需要另建课程。

![核对导入的三个单元并确认](docs/images/import.png)

4. 左侧切换单元，中间阅读原文。试着在「问问 Teacher」切到「本课」，输入「TLB 缓存了什么？」并核对引用。默认在本机检索原文。点「学习本单元」进入课堂，点「标为完成」只记阅读进度。

![课程目录、原文、提问入口与学习助手](docs/images/read.png)

**下次怎么继续？** 用 Ctrl+C 停止工作台。再次运行 `npm run workspace`，在「我的课程」打开课程或点「继续学习」。如果刚通过另一个客户端建课，点「刷新列表」。

## 试用示例

想先看一门完整课程或玩一次实验？在项目根目录运行 `npm run demo`，打开这条命令输出的链接。左下角显示「临时演示」。示例使用独立临时目录，不读取个人课程。正常退出时会清理演示目录，请把正式学习内容留在个人工作台。

<details>
<summary>CS336 · 导入 19 节中文导读并体验 BPE</summary>

在演示首页点「CS336 示例」→「开始学习」，核对目录并确认导入。第一节点击「合并一次」，观察词元数量的变化。[课程说明](docs/course-guide.md)

![CS336 课程目录与分词实验](docs/images/cs336.png)

</details>

<details>
<summary>知识图谱 · 查看跨课程先修关系</summary>

在演示空间打开「知识图谱」。点击「课程地图」选课，切换「一跳邻居」和「目标路径」，比较直接先修与完整依赖。[图谱说明](docs/graph.md)

![TLB 与相关先修知识点](docs/images/map.png)

</details>

<details>
<summary>实验室 · 先预测梯度下降，再逐步验证</summary>

在演示空间打开「实验室」。从初值 8 出发，在「预测下一步」填写 4，点「下一步」查看计算与预测结果。个人工作台可以使用「参数实验」创建自己的模型。[实验说明](docs/experiments.md)

![预测与实际观测结果](docs/images/lab.png)

</details>

## 连接助手

**[Agent 助手](docs/agent-bridge.md)** 通过本地 MCP 复用宿主对话。本轮面向 Codex 和同一主机上的 ChatGPT 桌面端。先重载 Teacher MCP，确认工具列表包含 `teacher_bridge_wait` 与 `teacher_bridge_reply`。在对话中发送下面的请求，然后在它打开的工作台点击右上角「Agent 助手」。显示「可提问」时发送，页面摘要默认关闭。

> 请用 teacher_workspace 打开工作台，调用 teacher_bridge_wait 等我提一个问题。收到后给一个提示，用 teacher_bridge_reply 和原请求 ID 回复。超时就停止。

每次监听最多 45 秒。终端独立启动的工作台提供复制交接。Claude Code 的桥接列入后续计划，已有课程工具继续可用。

如果还未注册 Teacher MCP，请先完成上面的安装，再按所在系统选择对应客户端的命令。已注册的用户无需重复添加。请仅向可信客户端提供本机读写权限。

### Windows PowerShell

```powershell
$node = (Get-Command node.exe).Source
$server = (Resolve-Path bin/mcp.js).Path
codex mcp add teacher -- $node $server
codex mcp get teacher
claude mcp add --scope local --transport stdio teacher -- $node $server
claude mcp get teacher
```

### Linux 与 macOS

```sh
codex mcp add teacher -- "$(command -v node)" "$PWD/bin/mcp.js"
claude mcp add --scope local --transport stdio teacher -- "$(command -v node)" "$PWD/bin/mcp.js"
```

按需执行对应客户端命令。在同一个 Codex 主机上，[ChatGPT Desktop、Codex CLI 与 IDE 共享 MCP 配置](https://developers.openai.com/codex/mcp/)。重载客户端或新建对话，在工具列表检查 `teacher`。首次调用遵循客户端授权提示。ChatGPT 网页端无法直接访问本机 stdio。[Claude Code 的 local 配置](https://code.claude.com/docs/en/mcp)只对当前用户在该项目下生效。客户端需使用同一个安装路径或同一个数据目录，容器和远端主机有各自的文件系统。

移除注册可分别运行 `codex mcp remove teacher` 和 `claude mcp remove teacher -s local`。移除不会删除课程。移动仓库之前先备份课程并移除注册，之后在新位置重新添加。

## 功能指南

**3.5.0** · [Agent Bridge](docs/agent-bridge.md) · [测验练习](docs/quiz.md) · [导入课程与 AI 带练](docs/course-guide.md) · [跨章提问与原文对照](docs/3.3.md) · [对话记忆与个性化](docs/3.2.md) · [架构、数据与验收](docs/3.0.md) · [今日计划与跨课记录](docs/memory.md) · [学习成效与统计口径](docs/1.5.md)

- **工作台** 与对话共用同一份课程文件。可以按目标或 ID 搜索、按状态筛选，或直接接着上次学习。卡片上的四段标记表示已访问的教学环节，不代表成绩或掌握程度。跨客户端更新后点击刷新，核对当前步骤再继续。
- **[知识图谱](docs/graph.md)** 导入自己的教材或添加知识点，选定目标。并排核对最短路径、其他先修和完整学习顺序。个人图谱通过表单或 JSON 编辑，同目录客户端共享，示例始终分开。
- **[实验室](docs/experiments.md)** 支持可调参数的数值递推、离散状态和自定义逐行读码实验。先预测，再逐步观察、回放和尝试迁移问题。读码按预设轨迹展示，多组输入可对照，不执行外来程序。
- **[测验练习](docs/quiz.md)** 在「课程题集」中做单选和多选题、查看分步提示与交卷解析、重练错题。换卷但沿用相同题族的练习不会推迟复习日。切换到「[计算与编程](docs/practice.md)」可练数学和计算机基础、写 JavaScript 函数并在本机运行测试。两种题型切换时保留未提交的答案。
- **读码调试** 先预测内置 Python 样例的输出，逐行查看变量，解释错误后换输入验证。仅模拟四个内置案例，不执行外部代码。草稿留在页面内，可关联课程并请求新的调试题。
- **[学习成效](docs/1.5.md)** 分开查看基础练习、同类变式、跨知识点迁移、延迟复测和读码调试。核对独立首答的样本数、暂未复测的知识点数量与教学上下文大小。
- **[学习记录](docs/memory.md)** 从个人图谱或复习计划打开同一个知识点，比较它在不同课程中的独立首答、延迟复测和迁移表现。可查看最近 12 次作答及未计入的原因。
- **[复习计划](docs/memory.md#今日计划)** 默认挑出 3 个知识点，优先安排需要复习的先修。可调整数量、回顾错因、请求新题或复制计划让助手逐项带练。
- **导入教材** 在知识图谱中选择 PDF、Markdown、文本文件或粘贴正文。核对知识点、原文和先修关系后再保存。参见[材料来源与冲突](docs/graph.md#导入教材)。
- **[学习反馈](docs/teaching.md)** 在课程页查看一条下一步建议及依据。比如多条先修都已独立答对，下一题就回到原目标。可以选择建议或改用提示、示例、练习和实验。定向请求会把目标一并交给助手。

保存的图谱、实验和题集会跨重启保留。编辑草稿和未提交选项仅在页面内。工作台链接含临时访问凭据，不要分享。终端启动时用 Ctrl+C 停止，MCP 启动时随该服务进程退出。参见 [Mermaid 架构图与权限边界](docs/rfc-002.md)。

### 在对话和工作台之间继续学习

> 用 Teacher 打开课程 net，如果还没有就以「带宽与延迟」为目标开课。用 teacher_context 查看当前进度。设计一个固定延迟、逐步提高带宽的预测实验，用 teacher_experiment_save 关联到这门课。再用 teacher_quiz_save 保存两道独立迁移题，先不要透露答案。打开 teacher_workspace。

在实验室做预测、回传次数，然后到 Quiz 交卷。回到对话后可以说「重新读取 net 的 teacher_context，针对我最需要复习的知识点，用 teacher_teach 发回一个提示和一个问题」。

实验与题集可通过 MCP 由当前助手按请求生成，请核对假设与答案。讲义下方的「问问 Teacher」默认在本机查找本页原文。选择「本课」可跨章节查找，展开「参考原文」核对讲义行号。按[页内对话配置](docs/course-guide.md#在讲义下方提问)启用模型后，主动发送时才会把选取的原文、问题和对话上下文交给所配服务，可能产生费用。

## 试一堂课

以下 PowerShell 示例使用 UTF-8，把每次返回的会话 ID 和版本传给下一步。将课程 ID 换成尚未使用的名称。已有课程从 open 开始。

```powershell
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
'{"courseId":"os","goal":"区分 TLB 未命中与缺页","topics":["os.tlb"]}' | node bin/teacher.js start
$s = '{"courseId":"os"}' | node bin/teacher.js open | ConvertFrom-Json
$s.prompt
@{courseId=$s.courseId; sessionId=$s.sessionId; revision=$s.revision; action='hint'} |
  ConvertTo-Json -Compress | node bin/teacher.js step
```

| MCP 工具 | CLI | 用法 |
| --- | --- | --- |
| `teacher_context` / `teacher_teach` | context / teach | 读取本课证据和请求，再用原版本写回教学卡片 |
| `teacher_graph_get` / `teacher_graph_save` | graph_get / graph_save | 读取和按版本保存全局图谱 |
| `teacher_graph_focus` | graph_focus | 只读查询个人图谱中一个目标的上下游与先修分支，传 goalId 和可选 startId |
| `teacher_experiment_save` / `teacher_experiment_list` / `teacher_experiment_open` | 对应的 experiment_* 命令 | 设计、保存、查找或查看实验 |
| `teacher_quiz_save` / `teacher_quiz_list` | quiz_save / quiz_list | 生成题集、查看进度 |
| `teacher_list` | list | 仅返回课程 ID、版本和状态 |
| `teacher_workspace` | npm run workspace | 按需打开本地工作台，返回私有链接 |
| `teacher_start` | start | 提供 courseId、goal，可选最多 3 个 topics |
| `teacher_open` | open | 读取当前 step、prompt、允许的 actions 和建议的 next |
| `teacher_step` | step | 提供 courseId、sessionId、revision、action。仅 prerequisite 需要额外的 knowledgeId |
| `teacher_path` | path | 给定 nodes、goalId 和可选 startId，计算先修顺序和最短路径，不写文件 |

每次 start、open、step 可传 `language`，默认 zh，英文传 en。courseId 为 1 至 64 个小写 ASCII 字母、数字、下划线或连字符，以字母或数字开头，排除 Windows 设备名。目标限 240 个 UTF-16 代码单元。知识点 ID 可以包含点号，最长 80。内置专题包括 TLB（首个 topic 用 `os.tlb`）、互斥锁和 GQA，其他主题由客户端根据通用教学提示展开。不会自动调用模型。

### 从跨课关系规划学习顺序

```sh
echo '{"nodes":[{"id":"csapp.address"},{"id":"os.paging","prerequisites":["csapp.address"]},{"id":"os.tlb","prerequisites":["os.paging"]}],"startId":"csapp.address","goalId":"os.tlb"}' | node bin/teacher.js path
```

示例返回 `csapp.address → os.paging → os.tlb`。每次最多 200 条声明，每个节点最多 20 个先修。path 是一条最短路线，order 包含目标所需的完整顺序。缺失、冲突或循环的先修会返回 unsafe 和 blocked。把示例中的 nodes 数组粘贴到工作台图谱编辑器即可查看。

## 数据控制和开发

- [操作手册](docs/operations.md) 介绍复核、归档、故障恢复和隐私边界。
- [RFC 001](docs/rfc-001.md) 与 [设计及验收计划](docs/superpowers/plans/2026-12-29-teacher.md) 说明为什么保留 CLI 并选用本地 MCP。
- [DSH 依赖审计与接入](docs/dsh-audit.md) 和 [上游来源](docs/upstream.md) 对照已发布的 3.5.0。桌面练习与 DSH 的题集、材料授权、浏览器历史相互独立。

界面变更遵循 [交互设计与验收标准](docs/workspace-design.md)，使用已安装的 Chrome 或 Edge 执行 `npm run test:ui`。

开发和回归请运行 `npm ci --ignore-scripts` 与 `npm test`。开发依赖固定 `dsh-quiz-tutorial@3.5.0`，供真实包的状态、双语教学、图谱和双向重放对照测试使用。CI 配置覆盖 Windows、Ubuntu 和 Node 22、24。
