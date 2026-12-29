# Teacher 项目交接

新会话请先读本文件和 [process.md](process.md)。这是开发交接，使用说明见 [README](README.md)。

## 从这里继续

**下一项建议做 DSH 原版与 Teacher 的作答证据对照。** 先用相同输入找出差异，迁移可复用的规则，保留桌面端已有的独立作答保护。不要从零设计 BKT、认知诊断或教学策略。用户已明确指出原版做过这些工作。

- 当前项目为 [xiaobin118/Teacher](https://github.com/xiaobin118/Teacher)，从原会话工作区进入 `outputs/Teacher`。不要在上级目录或相邻的 DSH 仓库提交。
- 交接前代码基线为 [main · 3be67b2](https://github.com/xiaobin118/Teacher/commit/3be67b20728ec4f0ea30b3a0c4ed3024cd04672c)，package 版本 3.5.0。新会话先核对实际 HEAD。
- 原版为 [dsh-quiz-tutorial v3.5.0 · 8ffaa7d](https://github.com/xiaobin118/dsh-quiz-tutorial/tree/8ffaa7d9ccfbbad7fe423325a42da79d68695408)。两个项目版本号相同，能力尚未对齐。原版 npm 包锁定为开发依赖，完整安装后可直接审查 `node_modules/dsh-quiz-tutorial/`。见 [来源](docs/upstream.md)、[依赖审计](docs/dsh-audit.md) 和 [许可](NOTICE)。
- 本次只交接文档。下列版本是讨论中的开发顺序，尚未发布，不要据此提前改版本号。

## 用户如何学习

用户用 Codex Workspace 存放讲义、笔记、作业和代码，在不同对话中学习不同章节，通过 Resume 继续。希望 Teacher 复用这些资料和会话，组织长期记忆、知识关系、测验与教学反馈。**Quiz 如何出题、学生如何回答、证据如何改变下一次教学**是核心需求。

区分 Workspace、资料、课程、宿主线程、知识点和学习证据。一次对话可以涉及多个知识点，同一知识点也会跨会话和课程出现。Teacher 的课程 `sessionId` 与 Codex 线程 ID 含义不同。尚未实现自动绑定、读取所有对话历史或自动唤醒空闲对话。不要根据同名标题合并知识点。

### 主会话与 BTW 侧问（目标行为，待实现）

学生在 Codex 等宿主的主会话中跟课、推导、作答、获得反馈并继续学习。Teacher 工作台承载资料、笔记、测验和进度展示。面板内的 AI 只负责临时解释细节。借鉴 Claude Code 的 BTW 交互，优先验证 Codex。

例如学习 CS336 时，选中公式中的一个符号，点「顺便问」并输入问题。只发送本次问题和用户明确选择的片段。回答一次即结束，下一问从空白开始。关闭即丢弃临时问答，只有点「保存为笔记」才保存内容和资料定位。笔记不会自动注入主会话或计为掌握证据。

主会话不接收侧问及回答，侧问也不读取主会话历史。独立推理仍会消耗 token。现有 Agent Bridge 在原线程收发工具消息，单次监听无法保证上下文隔离。先验证独立请求通道，无法隔离时明确提示不可用，禁止静默转发给主会话。验收见 [process.md](process.md#侧问验收)。

## 当前能用什么

| 入口 | 已实现与边界 |
| --- | --- |
| [首次使用](README.md#快速开始) | 正常首页只需输入目标，课程 ID 自动生成。可直接开课或创建后导入资料。已有课程保留。七张实拍截图见 README。CS336、七门课图谱、预设实验在独立的 `npm run demo`。 |
| [课程与检索](docs/3.3.md) | 支持教材、课程网页、讲义选段、本页与本课检索、跨章对照和行号。每课绑定一份资料。Workspace 多资料增量索引待做。 |
| [Agent Bridge](docs/agent-bridge.md) | MCP 提供 28 个工具。宿主先调用 `teacher_workspace`，再用 `teacher_bridge_wait` 等待一次问题，最多 45 秒。用同一 ID 调用 `teacher_bridge_reply`，网页最多等 120 秒。默认不分享页面摘要。讲义内问答有自己的本机检索或模型配置。 |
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
| `student-model.js`、`review-scheduler.js` | [review](src/core/review.js)、[outcomes](src/core/outcomes.js) | 原版已有未校准的 bkt-v1。桌面端已有复习与成效统计，未发现同等 BKT 实现。不要把实验用的 `model.js` 当作学生模型。 |
| `adaptive-selection.js`、`item-quality.js` | [advisor](src/core/advisor.js)、[policy](src/core/policy.js) | 推荐下一题、题目质量反馈、题目版本与重复误选。桌面建议和原版选题需分别核对。 |
| `policy-decision.js`、`policy-log.js` | [policy](src/core/policy.js)、[coach](web/coach.js) | 策略比较、时间与活动限制、排除理由、决策回放 |

优先读原版包内 `docs/student-model.md`、`cognitive-diagnosis.md`、`adaptive-selection.md`、`item-quality.md`、`policy.md`。原版独立观测对多知识点题保留零权重，对题族中的显式新变式有例外。当前 Teacher 要求明确独立且无提示。差异要记录原因，不能默默放宽条件。

## 讨论中的路线

1. **v3.6** 对照原版，先补作答证据与回放测试，再根据差异决定学生模型、复习和教学策略的移植范围。具体首批验收见 [process.md](process.md#第一批差分测试)。
2. **v3.7** 绑定 Workspace，支持学习者选择资料、增量索引、按来源检索与引用定位。保留现有 token 预算测试。
3. **v3.8** 关联宿主线程与课程，用小型学习摘要接续 Resume。先验证宿主实际开放的接口和权限。
4. **v3.9** 桌面工作台。左侧资料与目录，中间讲义、测验、实验和代码，右侧按需展开 BTW 或笔记。收起后让出阅读空间。黑白、小字号、独立滚动、底边对齐。保留首次启动的简洁入口。旧设计稿 `teacher-workspace-cs336-v1.png` 仅供视觉参考，取消常驻聊天。不要新增 DESIGN.md。
5. **v4.0** 把真实作业、数学推导和编程练习接入统一的证据与教学决策流程。新题验证应区分独立完成、使用帮助和同题重做。

## 上次验证

[基线 CI](https://github.com/xiaobin118/Teacher/actions/runs/52633673149) 四组均通过，本机 323 项测试及五组浏览器脚本通过。随后单独复跑原版 48 项和 Teacher 41 项相关测试，均通过。这些是两套各自的测试，尚未证明迁移等价。
