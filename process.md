# Teacher 开发流程

配合 [handoff.md](handoff.md) 使用。以下命令均从 Teacher 仓库根目录运行，适用 Windows PowerShell。先看最新用户指令和当前检出版本，再决定本轮范围。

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

**建议首个交付物为可重复运行的测验证据差分测试和字段对照表。** 先查现有用例，有测试覆盖的部分直接复用。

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

1. 在主会话、未选择的段落和第一次侧问中放入不同的标记。确认第一次请求只含本次问题和选段等允许内容，第二次请求不含第一次的标记或回答。两次均不得向主线程写入问答或工具调用。
2. 关闭、刷新、超时或切换课程后，临时问答不再出现，迟到的回复不得写入新页面。隔离通道不可用时验证未调用主线程桥接。
3. 点击「保存为笔记」后重开课程，能从笔记回到原文。重复点击不生成副本。未保存的问答不写入笔记、检索索引或学习摘要。
4. 比较侧问前后的课程进度、作答记录与掌握判断，确认侧问和保存笔记均不推进学习。回到主会话后，原有作答与反馈流程仍可继续。

## 协作与验收

用户要求并行协作时，按文件边界分工。建议一人只读核查原版语义，一人编写合成 fixture 和差分测试，一人负责独立审查。主代理负责接口约定、实现集成、回归和 Git 交付。避免多人同时修改同一文件。用中文说明结果、取舍和未验证项。

| 改动 | 验证方式 |
| --- | --- |
| 核心、适配器与数据格式 | 先跑相关文件，再运行 `npm test`。使用临时目录或独立的 `TEACHER_DATA_DIR`，不要读写真实学习记录。 |
| 阅读、检索和提示词 | 运行 `npm run bench:reader`、`npm run bench:topk` 和按需运行 `npm run bench:context`。同时记录证据命中与输入 token，不能仅凭输入缩短推断答案质量。 |
| UI 与工作台 | `npm run test:ui` 覆盖首次启动、工作台、课程、计算编程、桥接。需本机 Edge 或 Chrome。检查空数据、有数据、切换和刷新，保持桌面三栏底边一致。 |
| MCP 与 Agent Bridge | `node --test test/mcp.test.js test/bridge-mcp.test.js test/agent-bridge.test.js`。已安装 Codex 时可另跑 `node scripts/verify-codex-bridge.mjs`，它使用临时配置和固定回复，不会调用模型。 |
| 文档与示例 | `npm run demo` 使用临时目录。需要更新截图时，将 `TEACHER_GUIDE` 设为一个新的临时输出目录，再执行 `node scripts/onboarding-ui.mjs`。检查后只替换对应图片，勿暴露工作台私有链接。 |

不要把测试用的模拟客户端表述成真机验收。确认生产安装不依赖开发包的检查可在干净检出或 CI 中执行，避免移除工作目录中的开发依赖。

## 交付

用户此前明确授权直接提交并推送 Teacher 的 `main`。按最新授权和分支保护执行。文档交接本身不授权下一轮自动发布版本、打标签、合并其他分支或发布 npm 包。

1. 运行 `git status -sb` 和 `git diff --check`，只暂存本轮文件，检查 `git diff --cached --stat`、`git diff --cached --check` 与实际差异。
2. 按改动选择 `feat`、`fix`、`test` 或 `docs` 提交。推送前检查远端是否有新提交，若有先整合并复测。正常推送使用 `git push origin HEAD:main`。
3. 用 `git rev-parse HEAD` 和 `git ls-remote origin refs/heads/main` 对照提交。查看[该提交的 GitHub Actions](https://github.com/xiaobin118/Teacher/actions)，确认 Ubuntu 与 Windows 上 Node 22、24 的结果。失败时按日志处理，未跑完就标为待验证。
4. 用中文报告修改、实测、限制、提交和 CI 链接。里程碑变化后同步交接文档，把计划与已交付功能分开。
