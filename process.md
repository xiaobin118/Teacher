# Teacher 开发流程

新会话先看 [initialize.md](initialize.md)，配合 [handoff.md](handoff.md) 和 [progress.md](progress.md) 使用。以下命令均从 Teacher 仓库根目录运行，适用 Windows PowerShell。先看最新用户指令和当前检出版本，再决定本轮范围。

## 本地与 CI 质量检查

开发使用 Node 22.13 以上的 22 系列版本或 Node 24。安装运行 `npm ci --ignore-scripts`。提交前运行 `npm run quality`，下列任一步失败都会返回非零。

| 命令 | 检查范围 |
| --- | --- |
| `npm run lint` | 业务代码、前端、插件、命令行、脚本及测试的 JavaScript，警告上限为零 |
| `npm run typecheck` | [严格检查模块](docs/architecture.md#渐进类型检查)和静态接口断言 |
| `npm run coverage` | 运行完整 Node 测试，统计测试加载的 `src/**/*.js`。行、分支、函数整体下限分别为 93%、91%、93% |

这三个下限根据 Node 24 的本地基线 95.92%、94.30%、95.65% 留出约 3 个百分点。未加载文件和浏览器代码不计入这组覆盖率。快速回归可单独运行 `npm test`。排查仓储与日志可运行 `node --test test/repository.test.js test/errors.test.js test/study-repository.test.js test/library-repository.test.js`。

GitHub Actions 在 Windows、Ubuntu 上分别用 Node 22 和 24 执行质量检查。Ubuntu 的 Node 24 组合还运行 `npm run bench` 与 `npm run test:ui`。每组最后验证省略开发依赖后 CLI 可运行。

### 性能回归

`npm run bench` 依次检查续学、上下文、阅读证据和跨单元检索。续学基准在临时目录创建同一门课，分别关联 1 和 24 份资料。列目录只读取一次目录记录。固定样本的简短回顾不能加载正文，资源读取调用次数不得随资料数量增加，且不超过 16 次，返回 JSON 不超过 256 字节。这里统计的是存储接口调用和响应大小，不能用来推断磁盘耗时或所有课程的响应上限。

## 模块边界

参照[模块与依赖](docs/architecture.md)选择修改位置。运行 `node --test test/architecture.test.js test/command-registry.test.js` 检查依赖方向、循环、命令冲突和校验职责。这些检查也包含在 `npm test` 中。

### 测验、MCP 与前端接口

运行 `node --test test/quiz-boundaries.test.js test/mcp-contract.test.js test/campus-modules.test.js test/experiment-api.test.js test/web-modules.test.js`。检查题库快照、提示和提交的版本保护，工具参数和权限，导入时的课程归属，实验回传字段，以及主页面和 Worker 的模块链接。新增前端静态资源要在 `src/web.js` 明确登记。涉及动态导入或页面状态时补跑 `npm run test:ui`。

## 学习记录管理回归

用临时目录运行 `node --test test/records-service.test.js test/quiz-records.test.js test/activity-records.test.js test/web.test.js`，核对导出字段、课程和会话隔离、旧版本冲突、重启后检查点失效及浏览器访问限制。用 `node scripts/records-ui.mjs` 验证下载、取消、并发更新和窄屏确认。只用测试生成的资料做清除回归。

## 作答知识点纠错

运行 `node --test test/quiz-topic.test.js test/memory.test.js test/web.test.js` 和 `node scripts/memory-ui.mjs`。核对单题更正、重练、撤销、同题族曝光、分页、失效版本及跨会话隔离。MCP 不提供逐题纠错工具。

## 轻量续学与作答依据

运行 `node --test test/learning-memory.test.js test/memory.test.js test/memory-service.test.js test/mcp.test.js` 和 `node scripts/memory-ui.mjs`。检查重启后能续学、简短回顾不含讲解、未作答的题目不算学过、跨课程记录可按来源核对。

用 `node --test test/memory-basis.test.js test/review-basis.test.js test/diagnosis-basis.test.js` 检查复习日期依据、延迟复测、实际误选、定向反证与超期提醒。浏览器回归展开「判断依据与局限」，验证跨页作答、窄屏、提前答对和 31 天后回访。原版 DSH 对照结果与 MCP 摘要均应保持不变。

## 题目复核与策略回放

运行 `node --test test/item-quality.test.js test/policy-replay.test.js test/insights-service.test.js test/mcp.test.js` 和 `node scripts/insights-ui.mjs`。核对真实标签与选项的差异、同一时刻分组、历史截断、辅助和独立反证、评价冲突、清除与课程隔离。确认查看回放和临时请求不会修改长期偏好。

## 自适应选卷回归

运行 `node --test test/adaptive-selection.test.js test/learning-service.test.js test/dsh-replay.test.js` 和 `node scripts/learning-ui.mjs`。验证六级顺序、跨课曝光、题族、误区反证、显示上限以外的题集、检查点优先和推荐理由。

## 多来源路线回归

运行 `node --test test/route-*.test.js test/mcp.test.js` 和 `node scripts/route-ui.mjs`。隔离临时数据，用模拟模型测试范围、证据、引用、取消、并发编辑、版本变化提示、按单元学习与重启续学。不得将脚本结果作为真实模型教学质量的证明。

## 资料库回归

运行 `node --test test/edition-diff.test.js test/library-compare.test.js test/route-service.test.js test/mcp.test.js`。检查多段变更、重复行和大文本回退，验证跨课、换版和归档重建后的引用范围，确保只读比较保留固定版本和学习进度。浏览器测试 `node scripts/library-ui.mjs` 与 `node scripts/route-ui.mjs` 覆盖保存后自动对比、反向选择、窄屏以及从路线进入和返回。

运行 `node --test test/library-*.test.js test/mcp.test.js` 和 `node scripts/library-ui.mjs`。验证零课程收藏、重复导入、跨课程固定版本、旧资料只读、版本引用、取消勾选、笔记隔离和移动端。使用临时目录和合成文本。

补源与共用生成器运行 `node --test test/research-*.test.js test/learning-generator.test.js test/mcp.test.js` 和 `node scripts/library-ui.mjs`。用模拟检索验证默认离线、已有命中和候选时零请求、公开词隔离、失败、取消与收录。截图使用模拟候选，不代表真实网页质量。

续学运行 `node --test test/learning-*.test.js test/mcp.test.js` 和 `node scripts/learning-ui.mjs`。验证真实 CLI 进程重启、讲解和活动复用、可用版本与原文行号、资料解绑、交卷后保留问题、归档后同名重建，以及直接续学零生成调用。

## 个人教学流程回归

运行 `node --test test/exam-session.test.js test/worksheet-review.test.js test/browser-launch.test.js test/mcp-contract.test.js test/learning-generator.test.js` 与 `node scripts/bridge-ui.mjs`。检查题组输入与复制、换章复测、清除及重启、桌面启动去重和无图形界面的回退。浏览器测试只捕获脚本内的模拟剪贴板。`scripts/exam-case.mjs` 提供隔离的九题样本和模拟模型回复。检查分段讲评、未学概念、过期题组拒写及答题原文未落入课程记录。用临时课件和真实 MCP 检查资料正文、路线、图谱与练习的关联。核对主会话切换考点后，无需切换浏览器焦点即可看到新题。口头反馈不得计入独立作答，只有模拟学生自行交卷后才有正式成绩。脚本模拟宿主调用，无法保证每种模型都会选择相同的工具。

运行 `node --test test/learning-*.test.js test/orchestrator.test.js test/mcp.test.js test/web.test.js` 和 `node scripts/onboarding-ui.mjs`。浏览器回归注入固定模型输出，使用临时学习目录。核对风格持久化、重用未答练习、取消、旧版本拒写、首页即时刷新与打开活动。验证重启续学不调用模型、交卷后旧讲解失效、跨课最近活动判定和新题族检查。测试期间不要向真实模型提交私人课程。

## 开工

```powershell
git rev-parse --show-toplevel
git status -sb
git remote -v
git log -5 --oneline
git fetch origin
git rev-list --left-right --count origin/main...HEAD
node --version
```

确认远端是 `xiaobin118/Teacher`。如有其他人的未提交修改，保留并避开冲突。落后时先检查远端变化，在干净且可以快进的 main 上用 `git pull --ff-only origin main`。不要重置工作区或强推。

开发使用 Node.js 22.13+ 或 24 LTS。全新检出或依赖变动后运行 `npm ci --ignore-scripts`。此命令重建 node_modules，含用于对照的 DSH 原版开发依赖。若之前按 README 省略了开发依赖，需要先完整安装。

```powershell
npm ls --depth=0
node -p "require('./node_modules/dsh-quiz-tutorial/package.json').version"
```

预期原版为 3.5.0。对照 [docs/dsh-audit.md](docs/dsh-audit.md)、[docs/upstream.md](docs/upstream.md) 和锁文件。不要直接修改 node_modules。

## 第一批差分测试

**首批已交付[测验证据字段对照表](docs/dsh-evidence.md)。** 继续开发时先复跑以下用例，新增差异沿用同一组加载器和合成材料。

```powershell
node --test test/dsh-evidence.test.js test/dsh-diagnosis.test.js test/dsh-replay.test.js test/dsh-model.test.js test/quiz-misconceptions.test.js
```

1. 从原版 `test/student-model.test.js`、`test/learning-diagnosis.test.js` 追踪测试加载方式、历史校验和 `deriveQuizEvidence`。从 Teacher 的 [测验入口](src/quiz-service.js) 追到 [独立性规则](src/core/evidence.js) 和 [诊断](src/core/diagnosis.js)。参考 [已有 DSH 对照测试](test/dsh.test.js)。
2. 用合成材料固定时钟、题目版本、题族、选项、知识点和提交顺序。将同一学习情境分别构造成两个系统的合法输入。只在测试层加载原版，不要求生产环境安装 DSH。
3. 逐条比较题目身份、知识点、正误、是否独立、权重、排除原因、误区关联和下一步建议。记录哪些字段可直接映射、哪些语义不同、哪些完全缺失。缺失值保持未知，不伪造独立作答、置信度或历史快照。
4. 把每项差异归类为已一致、有意差异、字段不足或待修缺陷。为优先缺陷写失败用例，再做最小迁移并复跑。保留原版 MIT 版权说明，更新 [来源表](docs/upstream.md)。
5. 先验证派生结果和旧记录可读性。涉及存储时给出向后兼容读取、旧版 fixture 和回退测试。不要自动改写个人历史。需要改变公开协议或破坏兼容性时，先向用户说明影响。

| 合成情境 | 必查结果 |
| --- | --- |
| 独立单选、多选少选或多选 | 精确集合判分，首答计数可解释 |
| 置信度缺失、猜测、高信心答错 | 缺省保留未知，核对原版置信度对诊断和 BKT 的不同作用 |
| 已看提示、解析、外部帮助、未声明 | 单独比较每个来源，桌面现有保护不得退化 |
| 同题重做、换顺序、换版本、同族参数替换、结构变式 | 明确区分题目身份和题族，记录原版允许新证据的条件 |
| 多知识点、无稳定 ID、实际误选与未选干扰项 | 不把综合题错误归给每个知识点，不凭题干构造标签 |
| 反复误选、独立反证、普通答对 | 区分支持证据、反证与不足以消除误区的观测 |
| 重复事件、乱序、未来时间、重启重放 | 固定时钟下结果稳定，重复数据不应重复计分 |

首批验收看同一情境的实际差异与理由。两套测试独立通过只能作为基线。BKT 估计未校准，不能作为学生已经掌握的证明。

## 复现基线

在原版目录内运行测试，可避免 Node 默认忽略 node_modules 中的测试。上次这两组分别为 48 项和 41 项。

```powershell
Push-Location node_modules/dsh-quiz-tutorial
try {
  node --test test/student-model.test.js test/learning-diagnosis.test.js test/policy-decision.test.js test/adaptive-selection.test.js test/item-quality.test.js
  if ($LASTEXITCODE) { throw 'DSH baseline failed' }
} finally {
  Pop-Location
}
node --test test/evidence.test.js test/diagnosis.test.js test/quiz-service.test.js test/policy.test.js test/outcomes.test.js
```

## 侧问验收

以下用于后续 BTW 实现。使用合成课程与临时目录，分别检查模型请求、宿主线程事件和 Teacher 持久化记录。

1. **确认继承范围。** 在已绑定的主线程、另一课程和第一次侧问中分别放入独特标记。从同一主线程调用两次 `thread/fork`，确认 `ephemeral: true`，两个新 ID 互异且均不同于主线程。两次均能使用主线程标记，均看不到另一课程的标记。第二次看不到第一次侧问和回答。
2. **核对主线程。** 在没有其他活动的主线程上，记录侧问前后的轮次、消息、工具事件和可见上下文用量。确认 `turn/start` 仅发往新线程，主线程未新增侧问相关事件。「继续深入学习」默认只返回主会话。单独测试用户主动带入问题的路径。
3. **验证降级。** 模拟线程未绑定、权限不足、Fork 不可用和返回原线程 ID。确认界面标明「仅依据资料」，独立请求仅含本次问题、选段和本课获准检索的片段，不包含主线程历史。独立通道也不可用时，提示失败，不调用原线程桥接。
4. **回收与保存。** 成功、取消、超时、刷新或切课后检查临时分支释放，迟到回复不得写入新页面。关闭后未保存内容不进入笔记、索引或摘要。保存后重开笔记可定位原文，重复点击不生成副本。检查进度、作答记录和掌握判断均未变化。
5. **独立测量缓存。** 固定模型、主线程快照和选段，重复测试相同前缀下的不同问题。逐次记录分支输入 token、缓存命中 token、输出 token 和首字延迟。可观测时用命中 token 总数除以输入 token 总数。缺失指标标为「不可观测」，不要从响应速度推断命中。缓存未命中时仍须通过前四项。分别报告模拟测试和 Codex Desktop 实测结果。

## 协作与验收

用户要求并行协作时，按文件边界分工。建议一人只读核查原版语义，一人编写合成 fixture 和差分测试，一人负责独立审查。主代理负责接口约定、实现集成、回归和 Git 交付。避免多人同时修改同一文件。用中文说明结果、取舍和未验证项。

| 改动 | 验证方式 |
| --- | --- |
| 核心、适配器与数据格式 | 先跑相关文件，再运行 `npm test`。使用临时目录或独立的 `TEACHER_DATA_DIR`，不要读写真实学习记录。 |
| 阅读、检索和提示词 | 运行 `npm run bench:reader`、`npm run bench:topk` 和按需运行 `npm run bench:context`。同时记录证据命中与输入 token，不能仅凭输入缩短推断答案质量。 |
| UI 与工作台 | `npm run test:ui` 覆盖首次启动、工作台、课程、计算编程、宿主进度同步与隔离侧问。需本机 Edge 或 Chrome。检查空数据、有数据、切换和刷新，保持桌面三栏底边一致。 |
| MCP 与 Agent Bridge | `node --test test/mcp.test.js test/bridge-mcp.test.js test/agent-bridge.test.js`。已安装 Codex 时可另跑 `node scripts/verify-codex-bridge.mjs`，它使用临时配置和固定回复，不会调用模型。 |
| 文档与示例 | `npm run demo` 使用临时目录。需要更新截图时，将 `TEACHER_GUIDE` 设为一个新的临时输出目录，再执行 `node scripts/onboarding-ui.mjs`。检查后只替换对应图片，勿暴露工作台私有链接。 |

不要把测试用的模拟客户端表述成真机验收。确认生产安装不依赖开发包的检查可在干净检出或 CI 中执行，避免移除工作目录中的开发依赖。

## 工作区回归

动态互动课执行 `node --test test/interactive.test.js` 和 `node scripts/interactive-ui.mjs`。检查非法视图、超时、状态隔离、工具保存、跨课程搜索和重新打开。

运行 `npm run test:ui` 时一并验证多文件目录、随堂自测、实验基线和合成 PPTX。检查会话资料导入用 `node --test test/mcp.test.js`。

- 运行 `node --test test/workspace-service.test.js test/document.test.js test/web.test.js` 检查课程隔离、版本冲突、本机公式资源与导入内容安全。
- 在首次启动脚本中验证空库首页、导入预览零写入、跨课检索、导入主教材、保存侧问、刷新后找回笔记、添加注意力讲义和窄屏目录。确认续学提示不含问答，截图不含真实会话标识和地址。
- 桌面端检查 14 px 正文、12 px 侧栏和独立滚动。选段答疑不改变阅读栏宽度。验证外部 Codex 协议或临时分支时，单独记录真实宿主结果。

## 交付

此前开发会话中用户已授权推送 Teacher 的 `main` 并检查 CI。按当前会话的实际授权和分支保护执行。交接文档本身不授予推送、发布、改安装或访问个人记录的权限。

1. 运行 `git status -sb` 和 `git diff --check`，只暂存本轮文件，检查 `git diff --cached --stat`、`git diff --cached --check` 与实际差异。
2. 按改动选择 `feat`、`fix`、`test` 或 `docs` 提交。推送前检查远端是否有新提交，若有先整合并复测。正常推送使用 `git push origin HEAD:main`。
3. 用 `git rev-parse HEAD` 和 `git ls-remote origin refs/heads/main` 对照提交。查看[该提交的 GitHub Actions](https://github.com/xiaobin118/Teacher/actions)，确认 Ubuntu 与 Windows 上 Node 22、24 的结果。失败时按日志处理，未跑完就标为待验证。
4. 用中文报告修改、实测、限制、提交和 CI 链接。里程碑变化后更新 [progress.md](progress.md) 的功能基线、验证范围和下一项建议验收。开发入口变化同步 [initialize.md](initialize.md)，架构或交互约定变化同步 [handoff.md](handoff.md)，产品路线变化同步 [NextStep.md](NextStep.md)。区分功能提交与后续文档提交。
