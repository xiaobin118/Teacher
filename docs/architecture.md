# Teacher 模块与依赖

从 `src/service.js` 查看本地命令的装配关系。从 [工作台的权限边界](rfc-002.md) 查看哪些操作可以经浏览器发起。

```mermaid
flowchart TD
  Clients["CLI / MCP / 工作台"] --> Service["service.js · 组装服务"]
  Service --> Registry["command-registry.js · 参数定义与分发"]
  Registry --> Sessions["session-service.js · 会话生命周期"]
  Registry --> Progress["progress-service.js · 作答与复习查询"]
  Registry --> Learning["learning-service.js · 学习计划"]
  Registry --> Resources["资料、路线、测验等资源服务"]
  Learning --> Checkpoint["learning-checkpoint.js · 恢复与并发检查"]
  Learning --> Policy["core/learning-policy.js · 教学建议"]
  Progress --> Core["core/ · 模型与复习算法"]
  Sessions --> Core
  Resources --> Shared["shared/contracts.js · ID、归属与错误"]
  Checkpoint --> Shared
  Shared --> Core
```

箭头表示调用方向。入口注入存储、时钟与 ID 生成器。服务可以通过注入的 `run` 调用其他命令，无需导入入口或构造新的 Teacher 实例。

## 修改功能时从哪里开始

| 需求 | 修改位置 | 需要保持的约束 |
| --- | --- | --- |
| 调整下一步建议 | `src/core/learning-policy.js` | 只使用传入的课程与计划，避免直接读写存储 |
| 修改续学检查点 | `src/learning-checkpoint.js` | 同步检查读写规则、课程归属、版本冲突和旧记录恢复 |
| 调整已学短词 | `src/core/learning-memory.js` | 区分当前进度与学过的知识点 |
| 修改复习依据 | `src/progress-service.js` 与对应核心算法 | 同次查询共享作答快照和时间 |
| 修改工作台 | `web/learning.js`、`learning-style.js`、`learning-launch.js` | 分别负责续学呈现、偏好编辑、活动启动。新增浏览器模块需核对 `src/web.js` 静态资源清单 |

## 模块边界

### 测验

外部服务统一从 `src/quiz-service.js` 调用测验。内部模块放在 `src/quiz/`。

| 文件 | 输入与输出 |
| --- | --- |
| `schema.js` | 校验命令、历史、存储结构和容量 |
| `repository.js` | `openBank(store)` 读取已校验快照，按会话过滤可见记录。保存携带快照版本和所属会话 |
| `topics.js` | 按原题索引校验和应用知识点更正，返回临时题集供证据计算和界面展示 |
| `attempt.js` | `applyAttempt` 接收题集、操作、参数、版本和时间，返回展示结果及需要保存的更新 |
| `evidence.js` | 从已筛选题集计算曝光、作答证据、选卷和摘要 |

`quiz_topic` 按需返回当前题干和归属，`quiz_topic_save` 核对会话、题库版本和旧知识点后写入可选的 `topicOverrides`。恢复最后一条更正会删除该字段。`topic_history` 按偏移量读取更早的作答。三条命令均不注册为 MCP 工具。

只有测验服务负责把作答结果交给存储层。调整提示或判题时，可直接用固定时间和只读输入测试逻辑，无需启动桌面存储。题目与答案留在题库内，跨服务传递筛选后的证据。

### MCP

`src/mcp.js` 负责 SDK 注册、传输格式与公开错误。内部模块放在 `src/mcp/`。

- `contracts.js` 显式列出工具、说明、输入约束和操作标注。服务新增命令后仍需单独决定是否暴露给助手。
- `handlers.js` 将工具映射到注入的服务或本地操作。`views.js` 选择允许返回给宿主的字段。
- `workspace.js` 按连接管理工作台和会话桥，连接关闭时释放资源。

### 课程与实验室

`web/campus.js` 负责页面装配和生命周期。`campus-api.js` 维护课程与会话归属，草稿导入先创建课程，再使用正式预览令牌。`campus-model.js` 处理纯计算，`campus-ui.js` 提供控件，`campus-import.js` 与 `campus-reader.js` 分别处理导入预览和分页阅读。

`web/experiment.js` 负责实验界面和异步状态。`src/core/experiment-trial.js` 负责解析实验、预测和回放，不依赖 DOM。`web/experiment-view.js` 绘制图表和代码执行轨迹。`web/experiment-api.js` 只把实验 ID、版本、观察次数、预测次数和可选变体编号发给观察接口。

## 新增命令

1. 在所属服务旁定义参数和处理函数。在 `src/service.js` 注册一次。重复名称在启动时就会报错。
2. 需要统一校验时用 `validated`，处理函数接收已解析的参数。允许直接调用且内部已有校验的资源服务用 `resource`，入口仅检查存储能力，避免重复转换。
3. 按需单独配置 CLI、MCP 和浏览器权限。内部命令注册不会自动授权外部访问。
4. 新增模块测试和经过 `createTeacher` 的行为测试。校验非法参数、缺失资源和跨会话隔离，写操作还要覆盖版本冲突。

## 共享仓储

题库、实验库、课程进度、学习检查点和资料库通过 `src/shared/repository.js` 的 `openRepository(store, key, schema, initial)` 读取一次带版本的快照。只有存储返回 `null` 才使用初始值和版本零。检查点省略初始值，读取结果可能为 `undefined`，写入仍须提供完整数据。校验器同时检查版本和业务数据，损坏的记录返回 `corrupt`，不能用空库覆盖。

调用 `save(next, owner, expected)` 时先按下一版本校验内容，再由存储适配器在写锁内核对旧版本、可选的课程归属与相关资源版本。返回值为新版本号。冲突时应重新读取并依据新状态决策。资料库发布新版时由适配器的 `writeLibrary` 在同一把锁下写正文和目录。单独关联课程仍使用带归属校验的目录更新。保存检查点会同时核对课程进度、资料目录、题库、工作区以及适用的路线版本。

## 错误和诊断

业务代码用 `fail(code)` 抛出错误。CLI、MCP 和工作台用 `publicError(error)` 生成公开响应。未知错误统一映射为 `unavailable`。存储适配器保留自己的错误类型，便于在内部识别文件系统故障。

可选的 `TEACHER_LOG=error` 仅记录进入 `createTeacher` 的最外层命令最终失败。内部调用恢复成功、工具协议层校验、页面交互和启动失败均不在这个日志范围。日志不写 stdout，不保存文件。CLI 原有错误 JSON 仍在 stderr 的最后一行。

```json
{"level":"error","event":"command_failed","command":"quiz_submit","code":"conflict"}
```

## 渐进类型检查

`tsconfig.json` 通过 `files` 显式选择首批 JavaScript 模块，启用 `checkJs`、严格空值和索引检查、精确可选属性与 `noEmit`。已覆盖命令分发、仓储、错误处理、课程和实验接口、课程页面模型、轻量记忆、检索问题拆分及原文行号定位。前端的请求与返回值映射见 `web/api-contracts.d.ts`。`types/*.contract.ts` 只供编译器验证，例如遗漏会话归属、混淆版本类型、把自定义错误码当作公开码。接入新模块时增加对应文件和接口断言，保留对不可信输入的运行时校验。

## 自动检查

运行 `node --test test/architecture.test.js test/command-registry.test.js`，然后运行 `npm run quality` 和 `npm run test:ui`。

架构测试解析 `src/` 的相对静态导入与转导出，检查循环、核心层越界和共享层反向依赖。核心层只相对引用核心层，共享层可以引用共享层和核心层。测验和 MCP 的内部模块只能经各自的入口从外部访问。另有 `test/web-modules.test.js` 从 HTTP 加载并链接主页面和两个 Worker 的静态依赖，不执行页面代码。动态导入和用户交互还需浏览器回归。
