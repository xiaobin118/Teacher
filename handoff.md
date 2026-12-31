# Teacher 项目交接

新会话请先读本文件和 [process.md](process.md)。这是开发交接，使用说明见 [README](README.md)。

## 从这里继续

备考回归见 [学习流程](docs/learning-workflow.md#用工作区课件备考) 和 `test/exam-session.test.js`。完整计划新增 `guide`，检查点可带版本化的 `turn`。MCP 工作台在连接内检查变更，更新首页和课堂。备考使用 `worksheet` 和 `turn.review`。检查点保存公开题面、上轮概念标签和最多八项待复测概念。综合练习使用 `guide.teaching.outline`，与短选择题分开。`src/worksheet-review.js` 复用临时 Codex CLI 与任务队列，点讲评时发送题面和答案。仅保存标签，讲评不计入测验。看 `src/core/diagnostic.js`、`web/worksheet.js` 与 [题组示例](docs/learning-workflow.md#综合练习与讲评)。`teacher_home({openBrowser:true})` 每个连接可请求一次桌面启动，远程环境需单独核实。真实宿主仍需核对自动选择工具、课件提取和切换考点的体验。

已接入[独立资料库与限定检索](docs/library.md)。先看 `src/library-service.js`、`src/library-search.js`、`web/library.js`。新会话区分“收藏”和“导入课程”。已接入 P0.3 [按需补源](docs/research.md)，见 `src/research-service.js`、`src/research-jobs.js`、`web/research.js`。

P0.4 跨会话续学见 `src/learning-resume.js`、`src/learning-service.js` 和 `web/learning.js`。检查点的 sources 和 questions 省略时保留，空数组清空。首次默认取当前课程的前 20 个关联版本，主讲义优先。最多保存 6 个公开学习问题。不要把资料正文、聊天记录或笔记发给网页生成器。

先读 [NextStep.md](NextStep.md)。完整开发安装后用 `npm run quality` 检查 ESLint、类型及测试覆盖率，用 `npm run bench` 检查性能预算。题库、实验库、课程进度、资料库和检查点共用 `src/shared/repository.js`，错误和可选诊断见 `src/shared/errors.js`。工程入口见[模块与依赖](docs/architecture.md)。测验经 `src/quiz-service.js` 访问，MCP 工具清单见 `src/mcp/contracts.js`。课程页和实验室的请求分别由 `web/campus-api.js` 和 `web/experiment-api.js` 处理。命令在 `src/service.js` 统一装配，通用校验从 `src/shared/contracts.js` 引入。P1 [多来源路线](docs/route.md) 使用独立路线修订号。见 `src/route-context.js`、`src/route-service.js`、`src/route-jobs.js` 和 `web/route.js`。P2 选卷首版见 `src/core/adaptive-selection.js`。选择范围为当前课程全部未答卷，跨课仅用于核对题目是否已见。题目复核和策略回放见 `src/insights-service.js`、`src/core/item-quality.js` 与 `src/core/policy-replay.js`。P3 续学只取本课程的短标签，见 `src/core/learning-memory.js` 和 [记忆说明](docs/memory.md)。已验证跨课程证据归属，已交卷题目的纠错见 `src/quiz/topics.js` 和 `web/memory-editor.js`。只在读取时应用更正，原始题目和作答不可改写。首页 [管理学习记录](docs/operations.md#管理学习记录) 见 `web/records.js` 与 `src/records-service.js`。导出和清除绑定当前课程会话、类别和资源版本，保留检查点清除标记与测验重置版本，防止旧讲解重新生效。[学习判断依据](docs/memory.md#判断依据与局限) 由 `src/progress-service.js` 汇总，`web/memory-basis.js` 展示。复习日期用 `basis.review`，队列最近来源可能是提前答对的其他题。作答定位只供本机查询，保持 MCP 聚合边界。[版本对比](docs/library.md#核对版本和引用) 见 `src/core/edition-diff.js`、`src/library-compare.js` 和 `web/library-compare.js`。只读查询按对照版及当前课程会话筛选引用。MCP 只返回增删统计、行号和引用状态。下一步完善失效引用的核对和修订。下文原版自适应选题、题目质量与策略回放归入 P2，保留既有 DSH 对照要求。

续学由 `src/core/orchestrator.js` 根据当前证据和每门课的有效检查点决定。浏览器只读取 `learning_flow` 返回的下一步，Codex 通过 `teacher_learning_plan` 读取同一结果。交卷后重新规划，复习生成检查目标和近期题族。

已接入[个人教学风格与自动备课](docs/learning-workflow.md)。先通过 learning_plan 读取当前学习证据，再复用已有活动。主会话负责真实教学进度，浏览器按需请求独立的 Codex CLI 单步生成。尚未评估真实模型在不同学科上的生成质量和技能自动触发率。

**已完成[作答证据差分](docs/dsh-evidence.md)、实际误选、显式反证、状态演进、BKT 和原版复习参考。** 已对照原版自适应选题、题目质量与策略回放。版本仍为 3.5.0，未发布。新出题字段与旧版回退见 [Quiz](docs/quiz.md#待验证的错因)。

- 当前项目为 [xiaobin118/Teacher](https://github.com/xiaobin118/Teacher)，从原会话工作区进入 `outputs/Teacher`。不要在上级目录或相邻的 DSH 仓库提交。
- 首批差分基于 main 的 5427018，package 版本 3.5.0。新会话先核对实际 HEAD。
- 原版为 [dsh-quiz-tutorial v3.5.0 · 8ffaa7d](https://github.com/xiaobin118/dsh-quiz-tutorial/tree/8ffaa7d9ccfbbad7fe423325a42da79d68695408)。两个项目版本号相同，能力尚未对齐。原版 npm 包锁定为开发依赖，完整安装后可直接审查 `node_modules/dsh-quiz-tutorial/`。见 [来源](docs/upstream.md)、[依赖审计](docs/dsh-audit.md) 和 [许可](NOTICE)。
- 下列版本是讨论中的开发顺序，尚未发布，不要据此提前改版本号。

### Workspace First 已交付范围

[动态互动课](docs/dynamic-ui.md) 由 Codex 编写逻辑并调用 teacher_ui_save 保存。QuickJS 在单独的 worker 里运行，生成的视图只能使用受限组件。页面重开时从初始状态开始。

支持宿主调用 teacher_import 传入指定材料的文本、拖入多份文件和 PPTX 提取。讲义 checkpoint 只做本页反馈。实验室复用已有递推模型绘图与预测。公开仓库仅请求 README，仍需验证真实联网环境。

首页常驻个人学习空间，支持跨课搜索。导入预览不创建课程。Codex 插件入口见 [安装说明](docs/codex.md)，teacher_home 无需传 ID。个人工作台不预置练习。示例在 README 和 `npm run demo`。导入主教材后进入三栏工作区，正文默认 14 px。可添加讲义、作业、代码和论文，选中后临时提问，显式保存笔记。右侧可手动关联 Codex 线程、查看待复习项。进度仍由宿主写入。

补充文件按课程与会话隔离，采用导入时的快照，仅在当前文件里本机查读。尚无文件夹同步或跨附件检索。Codex 链接只保存线程 ID 和标题，续学提示不带侧问历史。真实桌面端协议唤起与临时分支待验证。

## 用户如何学习

用户用 Codex Workspace 存放讲义、笔记、作业和代码，在不同对话中学习不同章节，通过 Resume 继续。希望 Teacher 复用这些资料和会话，组织长期记忆、知识关系、测验与教学反馈。**Quiz 如何出题、学生如何回答、证据如何改变下一次教学**是核心需求。

区分 Workspace、资料、课程、宿主线程、知识点和学习证据。一次对话可以涉及多个知识点，同一知识点也会跨会话和课程出现。Teacher 的课程 `sessionId` 与 Codex 线程 ID 含义不同。尚未实现自动绑定、读取所有对话历史或自动唤醒空闲对话。不要根据同名标题合并知识点。

### 主会话与 BTW 侧问（已接入资料侧问，宿主分支待验证）

工作台已移除对话面板和本地推进按钮。主会话用 teacher_step 推进，teacher_curriculum_progress 更新单元完成书签。顺便问只发本次资料问题，不继承历史，关闭丢弃。以下分支、笔记及返回主会话是后续目标。

学生在 Codex 等宿主的主会话中跟课、推导、作答、获得反馈并继续学习。Teacher 工作台承载资料、笔记、测验和进度展示。面板内的 AI 只负责临时解释细节。借鉴 Claude Code 的 BTW 交互，优先验证 Codex。

**后续目标是让 BTW 继承主会话的学习背景，临时问答不写回主会话。** 例如在 CS336 讲义中选中 `√d_k`，点「顺便问」询问为什么要除以它。临时分支可以沿用主会话刚推导的注意力公式。每次侧问都从已绑定的主线程重新分支，只回答一次，不继承上一次侧问。

1. **优先临时分支。** 验证 Teacher 能否在主线程之外，对用户选定且获准访问的 Codex 线程调用 [App Server 的 `thread/fork`](https://learn.chatgpt.com/docs/app-server)，设置 `ephemeral: true`。仅对返回的新线程调用 `turn/start`，附上问题和选段。Codex Desktop 的线程访问权限和本机版本支持仍待实测。
2. **降级到局部资料。** 无法安全分支时，标明「仅依据资料」，用问题、选段和本课少量相关片段发起独立请求。没有独立通道就提示不可用。现有 Agent Bridge 会在原线程收发工具消息，不能用作静默回退。
3. **回答后释放分支。** 面板提供「保存为笔记」「继续深入学习」「关闭」。保存时写入用户确认的内容和来源。继续学习时返回主会话，由学生决定是否带入问题。关闭丢弃未保存的问答。侧问和笔记均不自动推进进度或计为掌握证据。

**缓存只影响推理成本和延迟。** 由宿主或模型服务管理 KV Cache，参考 [Prompt Caching](https://developers.openai.com/api/docs/guides/prompt-caching/)。相同前缀有机会复用计算，Fork 不保证命中。命中的历史仍占用分支上下文窗口。即使缓存未命中，主线程历史也应保持不变。验收见 [process.md](process.md#侧问验收)。

## 当前能用什么

| 入口 | 已实现与边界 |
| --- | --- |
| [首次使用](README.md#快速开始) | 正常首页只需输入目标，课程 ID 自动生成。可直接开课或创建后导入资料。已有课程保留。七张实拍截图见 README。CS336、七门课图谱、预设实验在独立的 `npm run demo`。 |
| [课程与检索](docs/3.3.md) | 支持教材、课程网页、讲义选段、本页与本课检索、跨章对照和行号。每课一份主教材，另可手动添加补充资料。Workspace 多资料增量索引待做。 |
| [Agent Bridge](docs/agent-bridge.md) | 仅保留接口供旧客户端使用。当前 32 个 MCP 工具，侧问不会调用桥接。 |
| 宿主验证 | Codex 0.153.4 App Server 已用固定回复实测工具往返，没有测试模型推理质量。ChatGPT Desktop 只完成模拟客户端测试，待真机验收。用户要求优先 ChatGPT / Codex，Claude Code 桥接只列入后续计划。 |
| [课程题集](docs/quiz.md) | 单多选精确判分、提示、逐题帮助标记、错题重练、独立首答、迁移与延迟复测已有实现。见 [统计口径](docs/1.5.md)。 |
| [计算与编程](docs/practice.md) | 合并在「测验练习」下。数学与计算机基础算式、隔离 JavaScript 测试共 13 个题型。草稿与状态仅在标签页中。未写入课程证据。读码调试是内置 Python 轨迹模拟。 |
| [图谱](docs/graph.md) 与 [学习记忆](docs/memory.md) | 可查看完整先修分支、最短路径、跨课知识记录和复习计划。阅读完成、运行成功、请求提示都不能直接当成掌握。 |

## 原版能力核对表

原版文件均相对 npm 包的 `client/src/`。这是代码初查，仍需逐项行为测试。桌面端的 [DSH 适配器](src/adapters/dsh.js) 已覆盖插件委托和 Tutorial 存储，并未迁移全部 Quiz 历史。

| 原版入口 | Teacher 对照位置 | 接下来验证 |
| --- | --- | --- |
| `history.js`、`quiz-evidence.js` | [quiz-service](src/quiz-service.js)、[evidence](src/core/evidence.js) | 事件版本、选项快照、置信度、题族、重做、多知识点、独立性与排除原因 |
| `diagnosis.js`、`memory-evidence.js` | [diagnosis](src/core/diagnosis.js)、[memory](src/core/memory.js) | 实际误选与误区关联、独立反证、状态演进和证据追溯 |
| `student-model.js`、`review-scheduler.js` | [review](src/core/review.js)、[outcomes](src/core/outcomes.js) | 原版已有未校准的 bkt-v1。桌面端已有复习与成效统计，已移植默认 BKT 和原版复习参考。不要把实验用的 `model.js` 当作学生模型。 |
| `adaptive-selection.js`、`item-quality.js` | [advisor](src/core/advisor.js)、[policy](src/core/policy.js) | 推荐下一题、题目质量反馈、题目版本与重复误选。桌面建议和原版选题需分别核对。 |
| `policy-decision.js`、`policy-log.js` | [policy](src/core/policy.js)、[coach](web/coach.js) | 策略比较、时间与活动限制、排除理由、决策回放 |

优先读原版包内 `docs/student-model.md`、`cognitive-diagnosis.md`、`adaptive-selection.md`、`item-quality.md`、`policy.md`。原版独立观测对多知识点题保留零权重，对题族中的显式新变式有例外。当前 Teacher 要求明确独立且无提示。差异要记录原因，不能默默放宽条件。

## 讨论中的路线

1. **v3.6** 对照原版，先补作答证据与回放测试，再根据差异决定学生模型、复习和教学策略的移植范围。具体首批验收见 [process.md](process.md#第一批差分测试)。
2. **v3.7** 绑定 Workspace，支持学习者选择资料、增量索引、按来源检索与引用定位。保留现有 token 预算测试。
3. **v3.8** 关联宿主线程与课程，用小型学习摘要接续 Resume。验证 Codex 临时分支、主线程历史保护和局部资料降级，单独测量缓存收益。
4. **v3.9** 三栏阅读已实现。继续完善学习工具与桌面工作台的衔接。左侧资料与目录，中间讲义、测验、实验和代码，右侧按需展开 BTW 或笔记。收起后让出阅读空间。黑白、小字号、独立滚动、底边对齐。保留首次启动的简洁入口。旧设计稿 `teacher-workspace-cs336-v1.png` 仅供视觉参考，取消常驻聊天。不要新增 DESIGN.md。
5. **v4.0** 把真实作业、数学推导和编程练习接入统一的证据与教学决策流程。新题验证应区分独立完成、使用帮助和同题重做。

## 验证记录

第二批 Windows Node 24.15.0 通过 349 项测试及五组 Edge 脚本。使用隔离的 stdio MCP 客户端驱动课堂，未验证真实 Codex 临时分支。

首批差分在 Windows Node 24.15.0 通过原版 48 项、Teacher 相关基线 41 项及全量 335 项（含新增 12 项）。没有改变存储格式、公开命令或版本号。

[基线 CI](https://github.com/xiaobin118/Teacher/actions/runs/52633673149) 四组均通过，本机 323 项测试及五组浏览器脚本通过。随后单独复跑原版 48 项和 Teacher 41 项相关测试，均通过。这些是两套各自的测试，尚未证明迁移等价。
