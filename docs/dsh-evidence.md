# 作答证据差分（DSH 3.5.0）

从 Teacher 根目录运行，需完整安装开发依赖。测试通过原版 `test/learning-helpers.mjs` 在 VM 中加载锁定的客户端。Teacher 端走真实题集服务或读取合成的 v1 记录。测试不访问个人历史，生产代码不加载 DSH。

```powershell
node --test test/dsh-evidence.test.js test/dsh-diagnosis.test.js test/dsh-replay.test.js
```

## 字段与行为

| 情境 | DSH | Teacher | 结论 |
| --- | --- | --- | --- |
| 单选与多选 | selected、correctAnswers → isCorrect | answers → feedback.right → outcomes | 已一致。顺序无关，少选和多选均错。桌面只保留结果，不反推所选项 |
| 题目身份 | deckId + questionId，改 questionVersion 不刷新 | 不可变 quizId + index，跨题集按同知识点的规范化题干与无序选项比对 | 字段不足。换序仍识别熟题，改写题干且换题集、未标题族时可能漏识别 |
| 题族 | variantFamilyId + variant.type，参数替换排除，显式结构变式可独立 | familyId 重复按 familiar 排除 | 有意差异。桌面无变式快照，role 不能证明结构变化 |
| 归因 | knowledgeIds，综合题每个稳定 ID 权重 0，无稳定 ID 不计 | 必填单个 knowledgeId → topic | 字段不足。拒绝多标签或缺标签输入，不能取第一项充当唯一考点 |
| 独立性 | independent、reason、evidenceWeight（1 或 0） | independentAttempt 与 attemptExclusion，成效统计另需题族及相应基线 | 有意差异。独立首答可用于先修排序，未标题族的题不进入成效分母。桌面不存 BKT 权重 |
| 帮助 | explanationViewedBefore、mode、attemptNumber。缺少桌面的逐题帮助声明 | solutionSeen、retry、hintLevel、externalHelp、assisted | 有意差异。须明确无帮助，未知不计。原版没有对应字段时只对照可表达的输入 |
| 帮助明细与汇总冲突 | 不能直接表达 | 复习、成效、先修排序共用排除判断 | 已修缺陷。直接传入 assisted=false 且有提示、解析或外援时禁止推进复习或计分。正常提交已汇总帮助 |
| 信心 | confidence 未填、1、4 的同一错答得到相同 BKT 估计，4 增加高信心错误计数 | 无对应字段 | 字段不足。保持未知，不能由答错或求助推测 |
| 实际误选 | misconceptionSnapshots 只关联选中的干扰项，综合题需显式关联知识点 | 错题可带题级 misconceptionId | 字段不足。选不同错误选项可能得到同一建议，不能称为已识别的误区 |
| 反证与建议 | 两次不同题族误选后 needs_verification，普通正确不变，显式 verificationTargets 独立答对后 improving，再错 needs_reassessment | 两套题的不同题族误选从 contrast 到 explain，之后同知识点新题独立答对撤下建议 | 有意差异。撤下教学建议不证明具体误区已消除。桌面缺少验证目标 |
| 重复回放 | 按事件 id 保留首条有效投影 | 从已校验批次读取 attempt，按 courseId、sessionId、quizId、index、attempt 去重 | 已修缺陷。成效、分维度统计与记忆通过 measureAttempts 共享规则。同毫秒不同重做分开，身份不全时不猜测 |
| 时钟与重启 | submittedAt 晚于时钟只计曝光，按时间与 ID 回放 | timestamp 晚于时钟不计成绩，熟题曝光沿用资源修订顺序 | 已一致（计分）。对照含乱序、重复、同毫秒重做和重新读取序列化数据，不要求两端曝光顺序相同 |

## 迁移取舍

保留现有复习间隔和教学建议。下一步先验证能否从作者提供的选项映射中仅保存实际命中的误区 ID，以及如何记录显式验证目标。旧记录没有选择快照，不能回填。新增协议或存储字段前先核对容量、隐私、兼容读取和回退。

之后用同一批证据对照原版 student-model、review-scheduler、adaptive-selection、item-quality 和 policy-decision。原版 bkt-v1 未校准，仅适合做对照。首批没有移植模型、调度算法或选题策略。
