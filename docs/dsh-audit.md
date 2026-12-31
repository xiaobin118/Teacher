# DSH 接入与依赖审计

上游 `v3.5.0` 标签指向 [xiaobin118/dsh-quiz-tutorial 的 8ffaa7d](https://github.com/xiaobin118/dsh-quiz-tutorial/tree/8ffaa7d9ccfbbad7fe423325a42da79d68695408)。[npm 发布包 3.5.0](https://www.npmjs.com/package/dsh-quiz-tutorial/v/3.5.0) 已校验 SHA-512，包内 262 个文件与该提交逐字节一致。Teacher 的 [DSH 适配器](../src/adapters/dsh.js) 用 `DSH_BASELINE` 记录包名、版本和完整提交。下表的路径均相对于上游仓库。

DSH 用户可继续运行原插件。Teacher 保留两处接入点，一处在 Host 委托插件激活，另一处在浏览器复用已有的 Tutorial 读写函数。两个进程互相独立。桌面 CLI 和 MCP 不会读取浏览器历史。

[DSH 图谱适配器](dsh-graph.md)可在上述边界内按明确课程范围只读查询。只有宿主提供授权目录读取函数并启用工具时，才会增加 `teacher_graph`。默认集成保持原样。

## 未答卷的选择

对照上游 `client/src/adaptive-selection.js`，Teacher 从未答题集中查找尚未曝光的题目。排序依次考虑独立误答、逾期、到期、需要独立诊断、新知识和未到期。相同优先级下优先检查未解决的误区，然后比较 BKT 预期信息增益。信息增益只描述估计不确定性的变化，不表示直接提高了学习成绩。

Teacher 复用完整题集，避免重排已经保存的题目。题目是否曝光按当前有效课程的正文、选项和题族判断，学习状态只参考本课。无本课证据时保留未曝光题目的原始顺序。若所有候选都已曝光，仍可打开原来的未答卷。显式请求与有效讲解优先。测试见 [DSH 对照和选卷回放](../test/adaptive-selection.test.js)。

## Host 和插件加载

| 上游文件 | 依赖与行为 | 迁移边界 |
| --- | --- | --- |
| `package.json`、`cordis.patch.yml`、`index.js` | Cordis 补丁加载插件。入口使用 `ctx.inject`、`effect` 注册 webServer、connection、tools、skills 服务。 | 委托原版 `apply(ctx, options)`，保留模块生命周期和目录选项。 |
| `modules/registry.js` | 校验各模块的工具、路由、存储命名空间与面板归属。登记 Quiz、Notes、Lab、Tutorial、Memory、Curriculum、Policy 和 Graph。 | 模块与注册表继续由 DSH 管理。 |
| `shared/host/http.js`、`index.js` | 私有路由要求认证，并检查 Host、连接许可、owner 会话、HTTP 方法和请求体。只有 Mermaid 静态资源公开。 | 沿用 DSH 的认证与访问控制，桌面入口不转发这些路由。 |
| `shared/host/storage.js`、`shared/host/courses.js` | 通过 `DSH_HOME` 或 `~/.dsh` 定位数据。课程使用 `dsh-teacher/courses`，检查材料授权、路径和文件边界。 | 课程目录、新建课程和引用原文取决于 Host。Core 只接收材料引用元数据，引用不授予文件读取权。 |
| `modules/quiz/host.js`、`skill.md`、`vendor/mermaid.min.js` | 题集目录为 `dsh-quiz/decks`，暴露 `quiz_list_decks`、`quiz_save_deck`、`quiz_delete_deck` 和 `dsh-quiz` 技能。 | 题集修改、独立答题证据及渲染资源留在原插件。 |
| `modules/tutorial/host.js`、`teacher-skill.md` | 读取技能文本并注册 `dsh-teacher`。 | Host 不持有浏览器教程记录，也没有读写教程的 HTTP 接口。 |

## 浏览器和教学状态

下表除构建脚本和产物外的文件均位于上游 `client/src/`。

| 文件 | 依赖与行为 | 迁移边界 |
| --- | --- | --- |
| `tools/build_client.mjs`、`client.js`、`panel.js`、`components.js`、`locale.js`、`styles.js` | 构建脚本按序拼接经典脚本。运行时依赖 `window.__ModuleLoader__`、React、DSH 的 slots、locale、layout 和可选的 `@deepseek-ai/dsh-client-ui-primitives`。 | 原面板、主题、Markdown 和 KaTeX 留在 DSH。生成的 `client.js` 不作为 ESM 导入。 |
| `base.js`、`state.js`、`page.js`、`teacher.js`、`mermaid.js` | 从脚本 URL 推导部署前缀。同源请求访问 `/dsh-quiz/decks`、`/dsh-quiz/decks/delete`、`/dsh-teacher/courses`、`/dsh-teacher/courses/create`、`/dsh-teacher/notes/citation`，DOM 加载 `/dsh-quiz/mermaid.min.js`。 | 不将网络、脚本注入或图表渲染引入 Core。 |
| `teacher-page.js`、`tutorial-page.js`、`teacher-notes.js`、`memory-page.js`、`peer-page.js`、`coding-page.js`、`learning-ui.js` | 涉及活动课程、storage/focus 通知、确认框、定时器、剪贴板、Blob 下载等操作。 | 操作由用户界面发起，Core 不复制文本、不发送消息。 |
| `history.js`、`page.js`、`memory-profile.js`、`autonomy-store.js`、`curriculum-store.js`、`policy-log.js`、`global-views.js` | Quiz 的答题、文件夹和历史记录以及其他模块各有独立的浏览器键，部分写入使用 Web Locks。 | 不迁移这些键，不将教程事件作为 Quiz 成绩。 |
| `tutorial-bridge.js`、`peer-bridge.js` | 生成含 `/skill dsh-teacher`、`/skill dsh-quiz` 的手动请求。教程还依据课程题集、学习证据和知识图谱筛选练习。 | DSH 命令和真实题集选择留给上游。可移植部分包括教学请求和候选反馈校验。 |
| `tutorial-engine.js`、`tutorial-lessons.js`、`learning-core.js`、`history.js` | 纯状态转换、双语教学步骤、公共事件格式与 JSON 比较。 | 抽取到 [Core](../src/core/index.js)，由调用方提供时间、会话标识和课程范围。 |
| `tutorial-store.js` | 同一来源下的 `dsh-teacher:tutorial:v1` 保存所有课程的会话和事件。上游限制为 32 个会话、512 个事件、256 KiB。 | 通过注入复用读写、锁、容量控制和错误处理，无需复制浏览器存储。 |

## 如何接入

在已有 DSH Host 集成里传入完整插件对象。每个插件实例只调用一次激活函数。如果 Cordis 已加载原插件，就保留原来的激活方式。

```js
import { createDshAdapter } from './src/adapters/dsh.js'

export function activate(plugin, ctx, options) {
  return createDshAdapter(plugin).apply(ctx, options)
}
```

浏览器接入时，在能访问原函数的客户端作用域内注入它们。以下代码假定已把 Teacher 模块打包进同一客户端。上游构建工具只拼接脚本，直接安装此仓库不会改动原面板。

```js
const store = createDshStore({ readTutorialStore, commitTutorialSession })
const current = await store.read(courseId)
if (current) {
  const { session } = current
  const next = advanceTutorial(session, { type: 'pause', revision: session.revision }, now)
  if (next.ok) await store.commit(session, next)
}
```

- `list()` 仅给出课程 ID、修订号和状态。`read(courseId)` 返回该课的会话及有序事件，缺失时返回 `null`。会话保留 `schemaVersion` 和 `policyVersion`。
- `commit(previous, transition)` 在新建时接受 `null`，推进时比较完整前态。每次读取检查重复 ID、课程归属及逐条重放。未知来源、类型和新版事件须通过公共格式校验，保留在原存储中，排除在本课重放之外。
- 原写入函数在锁内重新核对前态。缺少 Web Locks 时上游仅能复读检查，跨标签页仍可能竞争。适配器收到成功回执后再读一次，透传 `degraded: true` 供 UI 提示。若另一写入抢先推进，可能收到 `conflict`，应先重新读取。损坏、版本不兼容和容量错误通过 `Error.code` 返回，不清空或修复数据。

## 复核方式

在 Teacher 根目录运行 `node --test test/dsh.test.js` 验证注入、隔离、冲突和错误。默认验证锁文件固定的 npm 版本。要对照其他可信副本，将 `DSH_UPSTREAM` 设为已核验的上游源码或 npm 解包目录，目录内应有 `package.json` 和 `index.js`。以下 PowerShell 命令假设已将 npm 包解压到相邻的 `package` 目录。

```powershell
$env:DSH_UPSTREAM = '../package'
node --test test/dsh.test.js
```

[集成测试](../test/dsh.test.js) 已在上述 npm 包上运行。Host 测试向原版 `index.js` 提供临时目录和模拟上下文，核对六条路由的认证标记、三个工具、两个技能及全部注销操作。客户端测试通过上游 `test/learning-helpers.mjs` 在 Node VM 中运行原版 `client.js`，使用内存存储。DSH 创建会话，Teacher 推进，DSH 暂停，双方校验事件。测试未启动真实 DSH 服务或浏览器，未验证用户登录、面板挂载和跨标签页锁。
