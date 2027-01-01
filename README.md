# Teacher

Teacher 是你的个人知识库和学习助手。在本机整理讲义、笔记和知识图谱，在 Codex 中继续学习，按复习计划巩固薄弱点。

## 演示视频 · 用 Teacher 学 CS162

从「我想学 CS162」开始，看 Teacher 如何把讲义整理成学习路线，用图解和例题展开一堂课，再把学过的概念连成知识图谱。

[![Teacher 演示预览，点击观看完整视频](docs/videos/Teacher-preview.gif)](https://raw.githubusercontent.com/xiaobin118/Teacher/main/docs/videos/Teacher-Overview.mp4)

[观看完整演示（1 分 48 秒，1080p）](https://raw.githubusercontent.com/xiaobin118/Teacher/main/docs/videos/Teacher-Overview.mp4) · [中文字幕](docs/videos/Teacher-Overview.srt)

[下一步 · 个人长期知识老师](NextStep.md) 记录产品目标、与 DeepTutor 和 NotebookLM 的对照及分阶段验收标准。

## 快速开始

**在 Codex 里说「我想学 Transformer Attention」或在工作台输入主题。** Teacher 会查找课程、读取教学风格，按需安排互动课和练习。下次说「继续学习」就能接着学。无需填写课程 ID 或绑定会话。

**只说课程名就能开始学习。** Teacher 优先复用这门课已有的资料。没有资料时也可以直接讲解，不会按课程名联网下载课件。希望从网站或仓库学习时，把地址发给 Teacher 并说明范围，或在工作台「导入资料」中粘贴链接。[资料来源与导入范围](docs/course-guide.md#使用指定的网站或仓库)

有课件准备考试时，在课程工作区说 **「用 Teacher 带我复习这门课，使用这里的课件」**。插件会引导 Codex 打开工作台、核对原文和课程路线，按偏好准备正式练习。说「这个我会了，继续下一节」可切换重点。对话反馈与交卷分开显示。[如何核对一次复习是否同步](docs/learning-workflow.md#用工作区课件备考)

**可以直接把题发给 Teacher。** 在学习对话中发一道完整习题，Teacher 会把题面和考点放进本机个人题库。只想讨论时说「这题不要保存」。也可以点「找考试题」，在「已有题目」粘贴后保存。选定课程后可点「用本题练习」，无需先生成一套新题。[题库、复测与批量导入](docs/research.md#个人题库)

**想做大学真题时，点「找考试题」。** 在首页或课程的学习目标中输入「虚拟内存」或「最小二乘」，点「找考试题」查看原卷、题号和页码。索引查找和「网页搜题」都不调用模型。也可以对 Codex 说「允许联网，找一道写时复制真题，我先独立做，不要提示」。[题源与用量](docs/research.md#找考试题)

**备考时可以直接做综合题。** 默认一组 7 题，有旧错点时最多 9 题。你可以直接在 Codex 里作答或发手写照片。也可以在工作台分题写思路，点「用 Codex 讲评」调用本机 Codex CLI，按题查看反馈。刷新会清空草稿。[查看题组与讲评示例](docs/learning-workflow.md#综合练习与讲评)

在首页展开 **教学风格**，可以导入个人 `SKILL.md`、写下教学偏好，或直接选择教法、节奏、题量和提示层数。[查看个人教学流程和隐私说明](docs/learning-workflow.md)

| 你现在在哪里 | 第一步 |
| --- | --- |
| 已安装 [Codex 快捷插件](docs/codex.md) | 新会话里直接说学习目标。未自动触发时，在 CLI 输入 `/skills` 选 `teacher:学习-learn-and-practice`。访问首页选 `teacher:home`。 |
| 已连接 Teacher MCP 的助手 | 说「打开 Teacher，看看今天该复习什么」。 |
| 已下载并安装依赖的 Teacher 文件夹 | 打开终端，运行 `npm run workspace`。把输出的完整链接粘贴到浏览器，保持终端开启。 |
| 还没安装 | 展开下面的安装步骤。只想先看效果，可以直接看[截图教程](#截图教程)或[示例集](#试用示例)。 |

<details>
<summary>首次安装 · Windows、macOS、Linux</summary>

准备 Git 和 Node.js 22.13+ 或 24 LTS。打开终端，逐行执行。已下载源码的用户直接进入包含 `package.json` 的 Teacher 目录，从第三行开始。

```sh
git clone https://github.com/xiaobin118/Teacher.git
cd Teacher
npm ci --omit=dev --ignore-scripts
npm run workspace
```

打开终端给出的完整本机链接，保留 `#` 和后面的访问凭据。不要分享此链接。按 Ctrl+C 停止服务。以后只需在同一目录执行 `npm run workspace`。

本机阅读和检索无需模型密钥。要在主会话中教学、生成题集并更新进度，请再完成一次[连接助手](#连接助手)。

</details>

### 安装 Codex 快捷入口

在已安装依赖的 Teacher 目录运行 `node plugins/install.mjs`，再开一个 Codex CLI 会话。输入 `$` 搜索 Teacher，或从 `/skills` 选择。插件会复用指向当前目录的 Teacher MCP。[安装和排查](docs/codex.md) · [Codex 技能调用说明](https://learn.chatgpt.com/docs/build-skills)

如果看不到下图的首页，运行 `codex mcp get teacher`，核对启动路径。多份源码并存时，更新 Codex 实际使用的那份。重启 MCP 后打开新返回的链接。

## 截图教程

**想先存资料**就点「收藏资料」，不必开课。**想把教材编成课程**就点「导入课程资料」。**想直接学习**就输入主题，点「使用 Codex 开始学习」。

![个人学习空间，顶部有资料、图谱、复习和 Codex 入口](docs/images/start.png)

在搜索框输入关键词，跨课程查找教材章节、附件名称、笔记内容和关联会话名称。点笔记结果可回到保存时的资料页。

![搜索 TLB，查看已保存的侧问笔记](docs/images/search.png)

[跟助手上第一课](#跟助手上第一课) · [导入自己的讲义](#导入自己的讲义) · [做第一道题](#做第一道题) · [下次继续](#下次继续)

### 跟助手上第一课

1. **在 Codex 里**说「我想学递归」，在同一会话里作答、追问。老师根据回答调整下一步，并同步课程进度。
2. **在浏览器里**也可以输入主题直接开始。点击生成才会另起一次本机 Codex CLI 请求，需登录，会发送主题、风格和课程摘要，可能消耗额度。浏览器不读取主会话或自动上传讲义。
3. **离开后再回来**，首页「下一步」会恢复本机保存的当前讲解，以及关联的未答练习和互动课。打开已有内容无需重新请求模型。保存讲解不会推进课程进度。
4. **交卷后**，Teacher 重新计算下一步。需要回顾时可直接查看复习计划，或点「使用 Codex 生成针对性复习」，针对这一知识点举例并准备变式。自动题量为 0 或关闭自动准备时，只生成讲解。

![使用教学风格准备一节课，选择打开课程、互动课或练习](docs/images/learning.png)

### 让 Codex 生成一节互动课

**先体验**　运行 `npm run demo -- --ui`，打开终端给出的链接，在顶部切换波形、二分查找与唐诗。演示不写入个人空间。

**生成自己的互动课**　直接在已连接 Teacher 的 Codex 会话中描述想做的操作，也可在工作台点 **互动课 → 设计互动课**，选课程、写需求，点「使用 Codex 生成互动课」。比如「波的干涉，让我拖动相位差，对比两列波与合成波」。

![拖动相位差，对照两列波、合成波与相量图](docs/images/waves.png)

Codex 按学习内容生成交互逻辑。Teacher 在本机运行并保存页面。从个人空间的「互动课」可找回它。操作状态只保留到重置或离开，独立作答仍由课程测验记录。

<details>
<summary>看看算法和古诗怎样交互</summary>

**二分查找** 先猜下一轮区间，再逐步排除元素，核对中点和决策表。

![二分查找分步演示](docs/images/binary-search.png)

**唐诗拾字** 选择缺失的意象，揭示原句和讲解，再读下一首。

![唐诗互动阅读](docs/images/poetry.png)

</details>

[三份可预览的源文件与组件说明](docs/dynamic-ui.md) · [安装或更新 Codex 插件](docs/codex.md)

### 先收藏，以后再学

在 Codex 中选中文件，说「把这篇论文收藏到 Teacher，暂时不开课」。也可以在工作台点 **收藏资料**，拖入 PDF、PPTX、Markdown 或 TXT，核对提取的文字后保存。资料库保存文本，原文件请自行保留。

1. 打开左侧 **资料库**，选择一份资料。已有课程时，选课程并点 **关联课程**。同一份资料可以给多门课使用。
2. 点 **添加新版本** 保存修订稿。自动展开的 **版本对比** 会标出新增和删除的行，以及这门课中需要核对的引用。旧课继续使用原版。
3. 勾选要查的资料，输入关键词。点击结果可回到具体版本和原文行。要搜笔记，先打开 **包含已保存笔记**，再勾选具体笔记。

![资料库中按课程查看已关联版本及提取的讲义正文](docs/images/library.png)

例如，讲义新增了一个小标题。原第 5 行移到了第 6 行，页表映射单元的原文没变。第一行的标题改了，虚拟内存单元需要重新核对。也可以在学习路线的引用旁点 **对比新版**。确认要改用新资料后，选中要阅读的版本，点 **切换到此版本**。原有学习进度保留，旧引用需要单独处理。

![资料版本对比，核对路线单元和续学检查点](docs/images/library-compare.png)

[资料库用法、限制和 Codex 工具](docs/library.md)

### 让 Agent 自动安排多来源学习路线

在 Codex 里选好资料，直接说「用这份讲义、论文和仓库里的 attention.py 建一门课，教我理解缩放点积注意力」。开启自动教学时，Agent 会先检查课程已有的资料，分析概念、先修关系和本课练习记录，保存路线，再从合适的一节开始。已有路线会保留，不必重复描述规划步骤。

在工作台打开 **资料库**，在顶部选择课程，勾选已关联的资料，展开「学习路线」。首次点击「使用 Codex 生成学习路线」会将课程目标、所选标题、正文节选和本课汇总学习证据发送给本机 Codex CLI 的默认服务，可能消耗额度。个人笔记不参与规划。

![从讲义、论文和代码编排学习单元，示例使用模拟模型](docs/images/route.png)

- 点引用回到原文。点「编辑」可调整顺序、先修、学习目标、独立验证方式和引用，修改后点「保存路线」。
- 点「学习本节」可根据本节引用准备讲解。有效讲解直接复用。换会话后说「继续学习」，或点首页的「学习路线」。
- 资料有新版时只提示相关单元。原版本仍可用时继续按原版学。解绑或改绑后需核对并更新失效引用。

长资料按学习目标检索并分段抽取。路线引用能定位到行，仍需核对片段能否支持结论。路线顺序不代表掌握程度。[查看规划细节](docs/route.md)

### 这份讲义够用吗？

在资料库勾选讲义，打开「资料查缺」，每行填一个想学的概念，最多 6 个。先看本地命中的原文和行号。缺少依据时，展开联网选项，填写可以公开的关键词，再点「使用 Codex 联网检索」。核对候选链接和推荐理由后，可单独收录摘要。

在 Codex 里也可以直接说「先查这两份讲义，允许联网只补缺口，先列候选让我选」。[查看授权范围与查缺说明](docs/research.md)

![资料查缺的本地命中与候选来源，截图使用模拟数据](docs/images/research.png)

### 导入自己的讲义

**资料已在 Codex 会话里**，直接选中文件或指定仓库中的文档，发送下面的请求即可。请先确认这些资料可以在当前会话中使用。

> 把这份课件整理成 Teacher 讲义，保留页码、公式和来源。每节插入一道可点击的 checkpoint 自测题。用 teacher_import 导入，再打开 Teacher。

Codex 负责读取你指定的材料，Teacher 保存整理后的文本。已有课程可说「添加到我的某某课程」。不会自动扫描会话、上传本地文件或执行仓库代码。重新聚焦首页即可看到新课程。若工具未出现，请更新实际使用的 MCP 目录并重启会话。

**直接用浏览器**，把文件拖入下图的虚线框即可。最多 20 个文件按顺序合为一份主教材。选取 PDF、PPTX、Markdown 或 TXT 后自动预览。PPTX 只提取幻灯片文字，旧版 PPT 需先另存为 PPTX。公开 GitHub 仓库地址仅读取 README，网络受限时请用本地文件或让 Codex 整理。

![拖入文件、粘贴链接或交给 Codex](docs/images/quick-import.png)

1. 在首页点 **导入课程资料**。已有课程就从课程页打开「课程路线与教材」。
2. 如果手边没有文件，展开 **粘贴正文或手动编辑**，可将资料命名为「虚拟内存笔记」，把下面三小节粘贴到正文。

```md
# 地址转换
页表记录虚拟页到物理页框的映射。
# 快表
TLB 缓存最近使用的地址映射。
# 缺页
访问尚未驻留的页面时，操作系统需要处理缺页。
```

3. 手动输入后点 **预览课程目录**，检查分节与原文行号。勾选已核对，再点 **确认导入**。从首页导入会以资料名称建立课程，预览时不会创建记录。每门课有一份主教材，可继续添加多份补充资料。

![预览导入结果，核对三个单元和行号](docs/images/import.png)

4. 从左侧目录选一节。要让主会话接着教这一节，点 **学习本单元**，在 Codex 里说「接着教这一节」。

![打开地址转换单元，左侧切换目录，右上角可顺便问](docs/images/read.png)

5. 想查一个细节，点右上角 **顺便问**，范围选「本课」，输入「TLB 缓存了什么？」。展开「参考原文」可以看到第 2 单元第 3–4 行。本机模式直接查原文，接入[独立模型](docs/course-guide.md#在讲义下方提问)后可获得解释。点 **保存为笔记** 可保留这次问答。关闭时丢弃未保存的内容，学习进度由主会话更新。

![即使停留在第一节，也能从第二节找到快表的定义](docs/images/btw.png)

### 使用三栏工作区

左边点 **添加资料**，可把讲义、作业、代码或论文放进当前课程。下载[注意力讲义](docs/examples/attention.md)的 Markdown 源文件并导入，就能看到公式和矩阵图。补充资料保存在本机，原文件修改后需要重新导入。超过 12 万字符的文件按纯文本显示。

![三栏工作区，中央显示注意力公式和矩阵，右侧列出资料目录、会话与复习项](docs/images/workspace.png)

- 选中文字，点 **顺便问**。补充资料只在本机查读当前文件。保存后，在右侧 **笔记** 找回这次问答。
- 点 **在 Codex 继续学习**，复制指令到主会话。可手动关联 Codex 会话 ID，方便以后打开。关联不会读取聊天历史或自动发送内容。
- 正文默认 14 px。点 **A−** 或 **A+** 调整字号，点数字恢复默认。

### 在讲义里练习

上面的注意力讲义带有随堂自测。点选答案后可以重试或查看讲解。自测仅在本页运行，翻页后重置，不计入掌握度和复习记录。正式练习请使用下方的课程题集。

![讲义内选项、反馈和讲解](docs/images/checkpoint.png)

### 试一次交互实验

打开 **实验室**，先点 **固定为基线**，再选 **趋近目标**。虚线是原来的变化，实线跟随参数更新。拖动参数或点曲线读数，点 **开始逐步预测** 检查理解。想按讲义生成其他实验，可以直接让 Codex 使用 teacher_experiment_save。

![比较两条曲线的第六步](docs/images/live.png)

### 做第一道题

在学习会话里说「练一下」，或在 **测验练习** 中选课程，点 **使用 Codex 生成测验 → 开始练习**。如实选择作答方式，选好答案后点「提交练习」。看过提示的题自动计为辅助作答。下图是一道演示题，助手实际生成的内容会有所不同。

![选择作答方式和答案，右下角提交练习](docs/images/quiz.png)

<details>
<summary>交卷后怎么看解析和复习时间？</summary>

交卷后核对正确选项与解析。想让助手根据结果继续教学，回到主会话说「根据刚才的结果带我检查思路」。

![提交后显示得分、解析和本次作答方式](docs/images/feedback.png)

在「复习计划」查看下一次复习时间。这里首次独立答对，安排一天后再做新题。点「学习记录」，展开[判断依据与局限](docs/memory.md#判断依据与局限)，可看到哪道题决定了复习时间，以及哪些作答没有计入统计。

![独立首答正确后，知识点进入稍后复习](docs/images/review.png)

</details>

### 下次继续

重新打开工作台，点击 **继续学习** 回到最近课程，或点 **课程路线** 直接读讲义。主会话里用 Resume 接着原来的讨论。换了对话，直接说「继续学习」，或从首页「下一步」打开已保存的材料。多门进行中的课程按教学进度更新时间、保存讲解和实际交卷时间选择，时间相同请自行选课。

![个人工作台只显示自己的课程，顶部有继续学习和课程路线两个入口](docs/images/resume.png)

找不到课程时，先点「我的课程」右边的刷新按钮。确认正在使用同一台电脑、同一数据目录。左下角若显示「临时演示」，请改用 `npm run workspace` 打开个人空间。窄屏上点左上角按钮可展开导航。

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

<details>
<summary>读码调试与计算练习</summary>

在演示空间打开「读码调试」，预测程序输出后单步查看变量。

![逐步检查变量和程序输出](docs/images/debug.png)

在「测验练习」顶部选择「计算与编程」，打开导数练习。详见[练习说明](docs/practice.md)。

![演示空间的导数练习](docs/images/practice.png)

</details>

## 连接助手

课程页与宿主共用本机记录。在 Codex 等主会话中发送下面的请求。工作台只保留讲义「顺便问」（BTW），每次仅依据资料，关闭时丢弃未保存内容，不会写回主会话或推进课程。

> 我想学带宽与延迟，每次问我一个问题。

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

**开发版** · [作答证据和原版对照](docs/dsh-evidence.md) · [测验练习](docs/quiz.md) · [导入课程与 AI 带练](docs/course-guide.md) · [跨章提问与原文对照](docs/3.3.md) · [架构、数据与验收](docs/3.0.md) · [今日计划与跨课记录](docs/memory.md) · [学习成效与统计口径](docs/1.5.md)

- **工作台** 与对话共用同一份课程文件。可以按目标或 ID 搜索、按状态筛选，或直接接着上次学习。卡片上的四段标记表示已访问的教学环节，不代表成绩或掌握程度。跨客户端更新后点击刷新，核对当前步骤再继续。
- **[知识图谱](docs/graph.md)** 导入自己的教材或添加知识点，选定目标。并排核对最短路径、其他先修和完整学习顺序。个人图谱通过表单或 JSON 编辑，同目录客户端共享，示例始终分开。
- **[实验室](docs/experiments.md)** 支持可调参数的数值递推、离散状态和自定义逐行读码实验。先预测，再逐步观察、回放和尝试迁移问题。读码按预设轨迹展示，多组输入可对照，不执行外来程序。
- **[测验练习](docs/quiz.md)** 在「课程题集」中做单选和多选题、查看分步提示与交卷解析、重练错题。换卷但沿用相同题族的练习不会推迟复习日。演示模式下切换到「[计算与编程](docs/practice.md)」可练数学和计算机基础、写 JavaScript 函数并在本机运行测试。两种题型切换时保留未提交的答案。
- **读码调试（演示模式）** 先预测内置 Python 样例的输出，逐行查看变量，解释错误后换输入验证。仅模拟四个内置案例，不执行外部代码。草稿留在页面内，可关联课程并请求新的调试题。
- **[学习成效](docs/1.5.md)** 分开查看基础练习、同类变式、跨知识点迁移、延迟复测和读码调试。核对独立首答的样本数、暂未复测的知识点数量与教学上下文大小。
- **[学习记录](docs/memory.md)** 从个人图谱或复习计划打开同一个知识点，比较它在不同课程中的独立首答、延迟复测和迁移表现。可按时间追溯作答、复习日期的由来和可能误区的支持与反证。
- **[复习计划](docs/memory.md#今日计划)** 默认挑出 3 个知识点，优先安排需要复习的先修。可调整数量、回顾错因、请求新题或复制计划让助手逐项带练。
- **导入教材** 在知识图谱中选择 PDF、Markdown、文本文件或粘贴正文。核对知识点、原文和先修关系后再保存。参见[材料来源与冲突](docs/graph.md#导入教材)。
- **[学习反馈](docs/teaching.md)** 在课程页查看一条下一步建议及依据。比如多条先修都已独立答对，下一题就回到原目标。可以选择建议或改用提示、示例、练习和实验。定向请求会把目标一并交给助手。

保存的图谱、实验和题集会跨重启保留。编辑草稿和未提交选项仅在页面内。工作台链接含临时访问凭据，不要分享。终端启动时用 Ctrl+C 停止，MCP 启动时随该服务进程退出。参见 [模块划分与开发入口](docs/architecture.md)及[工作台架构图与权限边界](docs/rfc-002.md)。

### 为什么建议我换一道题？

在「学习成效」顶部选择一门课程，查看 **题目质量复核** 和 **教学策略回放**。也可以在 Codex 中问「这门课为什么从辨析题换成讲反例？」。

- 复核时可以展开题目，标记措辞不清、答案可能有误或有歧义，也能清除评价。个人反馈不改分。
- 回放会在每次交卷的时间点，比较考虑和忽略误区诊断时的建议。看过提示后答对与换一道新题独立答对，提供的证据不同。

![题目复核和教学建议对照，使用模拟作答记录](docs/images/insights.png)

回放使用当前策略重新计算，无法还原当时的全部课堂情况。[了解证据范围和回放限制](docs/1.5.md#题目复核与教学策略回放)

### 在对话和工作台之间继续学习

换一个 Codex 会话，直接问「上次学了什么？」就能看到上次停在哪里，以及最近学过的知识点。说「继续学习」，再接着看讲解或做未完成的练习。也可以从工作台顶部的「下一步」接着学。

每门课最多显示 8 个近期知识点，每个名称限 32 字。「学过」包括实际学过的内容和已提交的练习，即使答错也会记录。只生成讲解或题目不会算作学过。想知道为什么需要复习，可在[复习计划](docs/memory.md)查看作答依据。

题目归错了知识点？打开「复习计划 → 学习记录」，找到那道题，点[纠正知识点](docs/memory.md#纠正一道题的知识点)。确认后会重新计算复习计划，保留原成绩，随时可以恢复原关联。

![工作台顶部的近期知识点和续学位置](docs/images/learning-memory.png)

- 点「参考资料」里的标题，打开上次使用的版本。保存过行号时直接高亮原文。主讲义没有指定行号时，优先定位到当前学习单元。
- 有未答题集或互动课时直接打开。查看已保存的内容不会重新导入资料，也不会调用生成模型。
- 交卷后按新结果重新安排下一步。「待解答」保留上次记下的学习问题，解决后可以让 Codex 在保存下一步时更新它们。
- 来源解绑或改绑其他版本后，旧引用显示「已失效」。请先核对版本再让 Codex 更新引用。

![重新打开工作台，在同一处查看讲解、待解答问题、原文行号和练习入口](docs/images/continuity.png)

Teacher 只恢复已保存的内容，不读取其他对话历史。通过 Codex 续学时，资料标题、定位信息、公开讲解和待解答问题会进入当前会话。请勿把个人笔记或隐私信息放进公开讲解和问题。

有多份未答题集时，Teacher 会先恢复当前讲解关联的题集。没有待续讲解时，系统参考本课独立误答、复习时间和待验证误区，从全部未答题集中选一份，并在工作台提示推荐理由。若没有新题可选，仍可继续旧题，重复练习不计作新的独立证据。

下面是一次从对话进入练习的例子。

> 我想学带宽与延迟。让我先预测固定延迟下提高带宽的影响，再出两道变式题。

在实验室做预测、回传次数，然后到 Quiz 交卷。回到对话后可以说「针对我最需要复习的知识点，给一个提示并提问」。

实验与题集可通过 MCP 由当前助手按请求生成，请核对假设与答案。讲义的「顺便问」默认在本机查找本页原文。选择「本课」可跨章节查找，展开「参考原文」核对讲义行号。按[侧问配置](docs/course-guide.md#在讲义下方提问)启用模型后，主动发送时才会把选取的原文、选段和本次问题交给所配服务，可能产生费用。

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
| `teacher_context` / `teacher_teach` | context / teach | 读取课程证据。teach 保留兼容，工作台不再展示对话卡片 |
| `teacher_graph_get` / `teacher_graph_save` | graph_get / graph_save | 读取和按版本保存全局图谱 |
| `teacher_graph_focus` | graph_focus | 只读查询个人图谱中一个目标的上下游与先修分支，传 goalId 和可选 startId |
| `teacher_experiment_save` / `teacher_experiment_list` / `teacher_experiment_open` | 对应的 experiment_* 命令 | 设计、保存、查找或查看实验 |
| `teacher_checkpoint` | learning_checkpoint | 保存公开讲解、活动引用、资料版本与行号、未决问题 |
| `teacher_learning_plan` / `teacher_style` / `teacher_style_save` | learning_plan / learning_style / learning_style_save | 生成只读计划、读取与保存个人教学偏好 |
| `teacher_quiz_save` / `teacher_quiz_list` | quiz_save / quiz_list | 生成题集、查看进度 |
| `teacher_list` | list | 仅返回课程 ID、版本和状态 |
| `teacher_ui_save` | — | 校验并保存自定义互动课，返回本机专用链接 |
| `teacher_route_open` / `teacher_route_context` / `teacher_route_save` | route_open / route_context / route_save | 查看路线、读取所选版本的规划依据、保存路线 |
| `teacher_exam_save` / `teacher_exam_open` | exam_save / exam_open | 收录题面或试卷定位，按 ID 读取单题 |
| `teacher_research_plan` / `teacher_research_record` / `teacher_research_collect` | research_plan / research_record / research_collect | 查缺、登记授权检索结果、收录所选摘要 |
| `teacher_library_save` / `teacher_library_list` | library_save / library_list | 收藏与列举资料，不创建课程 |
| `teacher_library_compare` | library_compare | 对比同一资料的两个版本，按课程核对路线与续学引用 |
| `teacher_library_link` / `teacher_library_search` | library_link / library_search | 关联指定版本、检索选定原文片段 |
| `teacher_import` | — | 按明确请求保存选定资料的文本，创建课程或追加资料 |
| `teacher_home` | — | 打开个人空间，查看学习目标与复习计数 |
| `teacher_workspace` | npm run workspace | 按需打开本地工作台，返回私有链接 |
| `teacher_start` | start | 提供 courseId、goal，可选最多 3 个 topics |
| `teacher_open` | open | 读取当前 step、prompt、允许的 actions 和建议的 next |
| `teacher_curriculum_open` / `teacher_curriculum_progress` | curriculum_open / curriculum_update | 按课程目录的 revision、sessionId、unitId 和 completed 更新单元书签 |
| `teacher_teaching_insights` | teaching_insights | 按课程只读查看题目复核标记和教学建议回放 |
| `teacher_topic_memory` | topic_memory | 查看独立观测、待验证误区、未校准的 BKT 与原版复习参考 |
| `teacher_step` | step | 提供 courseId、sessionId、revision、action。仅 prerequisite 需要额外的 knowledgeId |
| `teacher_path` | path | 给定 nodes、goalId 和可选 startId，计算先修顺序和最短路径，不写文件 |

每次 start、open、step 可传 `language`，默认 zh，英文传 en。courseId 为 1 至 64 个小写 ASCII 字母、数字、下划线或连字符，以字母或数字开头，排除 Windows 设备名。目标限 240 个 UTF-16 代码单元。知识点 ID 可以包含点号，最长 80。内置专题包括 TLB（首个 topic 用 `os.tlb`）、互斥锁和 GQA，其他主题由客户端根据通用教学提示展开。不会自动调用模型。

### 从跨课关系规划学习顺序

```sh
echo '{"nodes":[{"id":"csapp.address"},{"id":"os.paging","prerequisites":["csapp.address"]},{"id":"os.tlb","prerequisites":["os.paging"]}],"startId":"csapp.address","goalId":"os.tlb"}' | node bin/teacher.js path
```

示例返回 `csapp.address → os.paging → os.tlb`。每次最多 200 条声明，每个节点最多 20 个先修。path 是一条最短路线，order 包含目标所需的完整顺序。缺失、冲突或循环的先修会返回 unsafe 和 blocked。把示例中的 nodes 数组粘贴到工作台图谱编辑器即可查看。

### 从 DSH 题集查询先修

在 Teacher 仓库内，用 `node bin/teacher.js dsh_graph` 从标准输入读取明确选择的课程快照。支持按名称查找知识点、查看跨课先修、区分起点基础与其他分支。可选的 DSH 宿主工具 `teacher_graph` 需要单独接入，不会自动读取或写入个人图谱。[运行示例和接入说明](docs/dsh-graph.md)

## 数据控制和开发

新开发会话从 [initialize.md](initialize.md) 开始。查看[项目交接](handoff.md)、[近期进度与待验证项](progress.md)和[开发流程](process.md)。

在工作台首页点 **管理学习记录**，选一门课程和一类记录，先核对数量，再决定是否下载 JSON 或清除。想重新做题时，选「测验作答」就能保留原题。**清除无法撤销**，下载的摘要不能恢复数据。详见[四类记录的保留范围](docs/operations.md#管理学习记录)。

![核对课程和记录类型后再确认清除](docs/images/learning-records.png)

- [操作手册](docs/operations.md) 介绍复核、归档、故障恢复和隐私边界。
- [RFC 001](docs/rfc-001.md) 与 [设计及验收计划](docs/superpowers/plans/2026-12-29-teacher.md) 说明为什么保留 CLI 并选用本地 MCP。
- [DSH 依赖审计与接入](docs/dsh-audit.md) 和 [上游来源](docs/upstream.md) 对照已发布的 3.5.0。桌面练习与 DSH 的题集、材料授权、浏览器历史相互独立。

界面变更遵循 [交互设计与验收标准](docs/workspace-design.md)，使用已安装的 Chrome 或 Edge 执行 `npm run test:ui`。

开发请用 Node 22.13+（22 系列）或 Node 24，运行 `npm ci --ignore-scripts` 与 `npm run quality`。后者依次执行 ESLint、严格类型检查、单元与集成测试，以及服务端覆盖率检查。运行 `npm run bench` 检查续学读取次数、响应大小和检索预算。详见[开发流程](process.md#本地与-ci-质量检查)。运行 Teacher 无需编译。开发依赖固定 `dsh-quiz-tutorial@3.5.0`，供真实包的状态、双语教学、图谱和双向重放对照测试使用。CI 配置覆盖 Windows、Ubuntu 和 Node 22、24。

排查命令失败时，可在启动 Teacher 的终端设置 `TEACHER_LOG=error`。默认关闭。启用后，命令失败会向标准错误流追加一行 JSON。它只包含级别、事件名、已注册的命令名和公开错误码，未知命令显示为 `unknown`。详见[接口与诊断约定](docs/architecture.md#错误和诊断)。
