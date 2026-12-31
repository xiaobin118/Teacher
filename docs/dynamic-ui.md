# 为一节课生成交互界面

在已连接 Teacher 的 Codex 主会话中，可以直接描述学生要改变什么、观察什么、预测什么。

> 给我做一个波的叠加实验。两列正弦波同频、同向、等振幅。让我拖动相位差，同时看到两列波、合成波和相量图。先让我猜何时完全相消。

Teacher 将界面保存在本机工作区。学生可以自行探索，再回到主会话解释观察结果。界面中的点击、输入、提示和重置都不会更新学习进度，也不会写入独立作答证据。需要评分时另建课程测验。

## 试用三个例子

在项目根目录运行 `npm run demo -- --ui`，打开本机链接即可在顶部切换三份互动课。

可以先在「互动课 → 设计互动课 → 预览本机 .teacher.js」打开下列文件，不写入课程。要保存时，在仓库中请求 Codex 读取相应文件的完整源码，作为 `source` 调用 `teacher_ui_save`。可指定已有课程，或为示例单独开课。

| 源码 | 课堂操作 | 观察与追问 |
| --- | --- | --- |
| [波的叠加](examples/waves.teacher.js) | 将相位差从 60° 调到 180°，再调到 300° | 合振幅约为 1.73、0、1.73。前后两种情况的波峰是否在同一位置？ |
| [二分查找](examples/binary-search.teacher.js) | 先预测要排除的下标，再点「下一步」 | 中点依次是 5、8、6、7。若目标改为 30，何时可断定它不在数组中？ |
| [唐诗拾字](examples/poetry.teacher.js) | 先回忆缺字，再选意象，对照原句 | 李白、张继和杜甫分别借助哪些感官和动作组织画面？ |

## 工具与数据

`teacher_ui_save({ title, source, courseId? })` 接收简短标题和完整 JavaScript 源码。已有课程请传 `courseId`，省略时会创建课程。工具先验证初始画面，再保存到工作区，返回 `courseId`、`fileId`、`added` 和仅供本机使用的 `url`。请在本机打开完整链接，避免将其中的访问令牌贴进文档或聊天记录。相同课程、标题和源码的重复保存会返回 `added: false`。初始画面验证通过后，还需检查后续操作。

下面是可直接用作 `source` 的完整示例。学生活动只需一个滑块。

```js
function render(state, event) {
  const x = event.id === 'x' ? event.value : state.x ?? 2
  return { state: { x }, blocks: [
    { type: 'heading', text: '正方形的面积' },
    { type: 'range', id: 'x', label: '边长（厘米）', min: 1, max: 10, step: 1, value: x },
    { type: 'math', text: 'A=' + x + '^2=' + x * x },
    { type: 'text', text: '边长翻倍时，面积会怎样变化？' },
  ] }
}
```

首次调用为 `render({}, { id: 'init', value: null })`。之后每个事件都会在新的 QuickJS 上下文中运行同一段源码，输入上一次返回的 `state` 和当前事件。每次同步返回完整的 `{ state, blocks }`。状态必须是可用 JSON 表示的对象。刷新或重置后从头开始。源码不访问 DOM、网络或文件。避免模块导入、异步任务、全局计数器和无限循环。

## 画面字段

每个块都有 `type`。同一画面内的控件和可点击图形共用一套唯一 ID，匹配 `[a-zA-Z][a-zA-Z0-9_-]{0,48}`，保留 `init`。保持同一控件的 ID 和顺序稳定，便于连续拖动。

| type | 其余字段 | 事件 value |
| --- | --- | --- |
| `heading`、`text` | `text`，最多 4,000 字符 | 无 |
| `math` | `text`，最多 600 字符的 KaTeX 表达式，省略美元符号 | 无 |
| `button` | `id, label` | `true` |
| `range` | `id, label, min, max, step, value`，步长为正，值在范围内 | 数值 |
| `choices` | `id, label, options, value`，1–20 个字符串选项，未选时用 -1 | 从 0 开始的选项下标 |
| `input` | `id, label, value`，文本最多 1,000 字符 | 按回车或提交后的字符串 |
| `table` | `columns` 为字符串数组，`rows` 为逐行等宽的字符串数组，最多 24 列、100 行 | 无 |
| `group` | `children` 为子块数组，自适应横排 | 由子块触发 |
| `scene` | `width, height, items`，宽高各为 1–4,000，可选 `id` | 设置 ID 后点击空白处返回场景坐标 `{x, y}` |

场景按数组顺序绘制，原点在左上角。每个图形用 `type` 和以下字段描述，可增加 `stroke`、`strokeWidth`、`fill`。颜色使用 `black`、`white`、`none` 或 `#rrggbb` 灰度值，三个通道必须相同。为图形设置 `id` 后点击它会发送 `true`，不再触发场景点击。

- `line` 使用 `x1, y1, x2, y2`。
- `circle` 使用 `cx, cy, r`。
- `rect` 使用 `x, y, width, height`。
- `text` 使用 `x, y, text` 和可选字号 `size`。
- `path` 使用以 M 或 m 开头的 SVG 路径字符串 `d`，最多 16,000 字符。

源码最多 20,000 个 UTF-16 代码单元。每帧序列化后最多 65,536 个代码单元，包含 1–80 个块，最多嵌套 4 层，所有场景合计最多 400 个图形。若超限，可减少采样点、缩短表格、仅保存必要的状态。完整字段校验见 [ui-schema.js](../src/core/ui-schema.js)。
