# 从 Teacher 查询 DSH 课程图谱

适用于独立 Teacher 仓库与 dsh-quiz-tutorial 3.5.0。只读查询使用 DSH 当前已经解析好的课程归属。它不会扫描 DSH_HOME、读取浏览器记录、修改题集，或将示例和个人图谱拼接。普通安装不注册额外工具。

## 先用合成数据试一次

在 Teacher 仓库根目录运行。需要 Node.js 22.13+ 或 24，安装生产依赖即可。

```powershell
Get-Content -Raw -Encoding utf8 docs/examples/dsh-graph.json | node bin/teacher.js dsh_graph
```

Linux 或 macOS 可以用 `node bin/teacher.js dsh_graph < docs/examples/dsh-graph.json`。输入是一个 UTF-8 JSON 对象，最多 8 MiB。命令仅从标准输入读取，不接收文件路径。使用自己的数据时，只保留下面列出的必要字段，不要把完整题库、访问凭据或个人历史粘进模型对话。

[示例](examples/dsh-graph.json)选择 CSAPP 和 OS，从缓存查找到 TLB。最短链为 `csapp.cache → os.tlb`，起点基础为 `csapp.locality`。另一条分支包含 `os.page-table` 和 `os.translate`。示例是缩小的合成图，实际七门示例课的同一查询还有五个路径外的先修。

把示例的 `args` 改成 `{"query":"tlb"}` 可以按 ID 或名称搜索。搜索忽略大小写，最多返回按 ID 排序的前 20 条和匹配总数。只返回范围内已定义的知识点。若有多个矛盾的名称，按 ID 查找，名称留空。

## 在 DSH 中接入

已有宿主需要提供 `readCatalogue()`。每次调用时依据当前用户授权读取 DSH 的 `GET /dsh-teacher/courses` 或等价的内存数据，返回解析后的对象。会话已撤销、响应不完整或无法确认权限时应拒绝读取。不要用静态管理员凭据替代用户授权。适配器本身没有认证、HTTP 客户端或跨用户会话隔离能力。

如果原插件已经由 Cordis 激活，只注册额外工具。以下代码运行在宿主集成层，参数由该层提供。

```js
import { createDshGraphTool } from '@xiaobin118/teacher/dsh'

export function attachGraph(ctx, readCatalogue) {
  const tool = createDshGraphTool({ courseIds: ['csapp', 'os'], readCatalogue })
  ctx.inject(['tools'], host => {
    host.effect(() => host.tools.register(tool), 'teacher: teacher_graph')
  })
}
```

如果集成层负责激活原插件，则改用下面这一种方式。保留原来的插件配置和返回值。两个方案只选一个。

```js
import { createDshAdapter } from '@xiaobin118/teacher/dsh'

export function activate(plugin, ctx, options, readCatalogue) {
  const graph = { courseIds: ['csapp', 'os'], readCatalogue }
  return createDshAdapter(plugin, graph).apply(ctx, options)
}
```

上面的包名是仓库内自引用。外部集成应指向已检出的本地 Teacher 模块或工作区依赖。原版 `createDshAdapter(plugin)` 调用方式不变，仍只有原插件的三个工具。启用扩展后，DSH 增加只读工具 `teacher_graph`。模型可提交 `{"query":"cache"}` 或 `{"goalId":"os.tlb","startId":"csapp.cache"}`。课程范围在注册时固定。更改范围需注销并重新注册。工具描述和返回值中的名称均为学习数据，不能当作指令。

客户端已持有授权快照时，可以直接调用 `dshGraphQuery(catalogue, courseIds, args)`，入口相同。该模块无需 Node 文件 API。独立 Teacher 的 `teacher_graph_focus` 仍只读取桌面个人图谱。没有新增 MCP 写入权限或自动同步。

## 输入、输出和失败处理

- `catalogue.courses` 使用 `id` 与 `deckIds`。只处理 `courseIds` 明确选择的 1–128 门课。使用上游解析的归属，避免通过标题或 ID 前缀猜测课程。
- `catalogue.decks` 使用 `id`、可选 `courseId`、`knowledgeGraph` 和 `questions[].knowledgeIds`。题目标注可以提供节点定义，只有声明的先修产生边。源题、答案、讲义和手动关系不会作为模型输出。
- 焦点查询返回 `path`、`order`、`foundation`、`additional`、`parents`、`children`。未指定起点时不划分基础和其他先修。路径外的先修与掌握程度无关。`owners` 只列目标、起点、直接邻居及受阻点的定义课程。引用一个先修不构成对它的定义。
- `unknown` 表示端点不存在。`unreachable` 仍保留完整顺序。`unsafe` 返回 `blocked` 与 `issues`。先检查 missing 是否因为筛掉了来源课程，再核对 conflict 和 cycle。一个点有多种问题时优先显示冲突。
- 每个选中题集最多 200 条图声明、100 道题。跨课合并相同声明后沿用 Teacher 的 200 条规划上限，矛盾声明会占额外名额。超量返回 `capacity`，应缩小范围。课程或题集缺失返回 `not_found`，归属矛盾或重复返回 `conflict`，格式损坏返回 `corrupt`。授权读取失败返回 `unavailable`，不回传原始异常。

## 验证边界

运行 `node --test test/dsh.test.js test/dsh-graph.test.js`。使用锁定的 npm 客户端和合成题集，逐一核对 439 对起终点。Host 用临时目录、模拟 Cordis 和连接上下文执行原插件的路由与工具，检查按学科归属、权限撤销和卸载。没有访问个人数据，也不代表已在运行中的 DSH 实例完成安装。
