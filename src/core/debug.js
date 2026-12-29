// Python snippets are display text. Only these bounded, hand-written models
// produce frames. Learner input can select a case, never supply instructions.
const lessons = [
  {
    id: 'maximum', title: '算法 · 找最大值', topic: 'python.maximum',
    goal: '从非空整数列表中找出最大值。',
    inputs: [{ nums: [-5, -1, -8] }, { nums: [-2, -9, -4] }, { nums: [-7, 3, 1] }],
    lines: ['best = 0', 'for x in nums:', '    if x > best:', '        best = x', 'print(best)'],
    bug: 1, fix: 'best = nums[0]',
    reason: '全是负数时，没有一个数比 0 大，best 会一直是列表外的 0。用首项初始化，才能保证 best 始终来自列表。',
    transfer: '用一段全新的 Python 代码考查极值初始化，要求找出让错误暴露的输入并解释原因。',
    expected: ({ nums }) => Math.max(...nums),
    trace({ nums }, fixed, step) {
      let best = fixed ? nums[0] : 0
      step(1, { best }, '设置起始值。')
      for (const x of nums) {
        step(2, { x }, '取出下一个数。')
        step(3, {}, x + ' > ' + best + (x > best ? ' 成立。' : ' 不成立。'))
        if (x > best) {
          best = x
          step(4, { best }, '更新目前的最大值。')
        }
      }
      step(2, {}, '已遍历所有数，退出循环。')
      return best
    },
  },
  {
    id: 'count', title: '统计 · 及格人数', topic: 'python.threshold',
    goal: '统计成绩达到及格线 cutoff 的人数，刚好压线也算及格。',
    inputs: [{ scores: [72, 60, 58], cutoff: 60 }, { scores: [65, 51, 65], cutoff: 65 },
      { scores: [70, 59, 79], cutoff: 60 }],
    lines: ['count = 0', 'for s in scores:', '    if s > cutoff:', '        count += 1', 'print(count)'],
    bug: 3, fix: '    if s >= cutoff:',
    reason: '大于号只统计超过及格线的成绩。当成绩恰好等于及格线时，条件为假，计数少了一人。用大于等于就能纳入压线成绩。',
    transfer: '用一段全新的 Python 区间筛选代码考查边界是否包含，要求指出误计的记录并说明原因。',
    expected: ({ scores, cutoff }) => scores.filter(score => score >= cutoff).length,
    trace({ scores, cutoff }, fixed, step) {
      let count = 0
      step(1, { count }, '计数从 0 开始。')
      for (const s of scores) {
        step(2, { s }, '读取一份成绩。')
        const pass = fixed ? s >= cutoff : s > cutoff
        step(3, {}, s + (fixed ? ' >= ' : ' > ') + cutoff + (pass ? ' 成立。' : ' 不成立。'))
        if (pass) step(4, { count: ++count }, '人数加一。')
      }
      step(2, {}, '所有成绩已读取，退出循环。')
      return count
    },
  },
  {
    id: 'growth', title: '生物 · 细胞倍增', topic: 'python.range',
    goal: '假设细胞数量每轮翻倍。从 start 个细胞出发，求完成 rounds 轮后的总数。',
    inputs: [{ start: 3, rounds: 3 }, { start: 5, rounds: 1 }, { start: 2, rounds: 4 }],
    lines: ['cells = start', 'for i in range(1, rounds):', '    cells *= 2', 'print(cells)'],
    bug: 2, fix: 'for i in range(1, rounds + 1):',
    reason: 'range 不含右端点。轮数为 3 时，原循环只取 1 和 2，少翻倍一次。把右端点加一，最后一轮才会执行。',
    transfer: '用新的 Python 递推任务考查循环次数，要求找出迭代边界错误，并用最小输入说明原因。',
    expected: ({ start, rounds }) => start * 2 ** rounds,
    trace({ start, rounds }, fixed, step) {
      let cells = start
      step(1, { cells }, '读取初始数量。')
      for (let i = 1; i < rounds + Number(fixed); i++) {
        step(2, { i }, '进入第 ' + i + ' 轮。')
        cells *= 2
        step(3, { cells }, '数量翻倍。')
      }
      step(2, {}, '没有下一个轮次，退出循环。')
      return cells
    },
  },
  {
    id: 'search', title: '算法 · 二分查找', topic: 'python.binary-search',
    goal: '在严格递增的列表 a 中查找 key，输出从 0 开始的下标。找不到时输出 -1。',
    inputs: [{ a: [2, 5, 7, 9], key: 9 }, { a: [1, 4, 6], key: 1 }, { a: [1, 3, 5], key: 4 }],
    lines: ['lo = 0', 'hi = len(a) - 1', 'pos = -1', 'while lo < hi:', '    m = (lo + hi) // 2',
      '    if a[m] == key:', '        pos = m', '        break', '    if a[m] < key:',
      '        lo = m + 1', '    else:', '        hi = m - 1', 'print(pos)'],
    bug: 4, fix: 'while lo <= hi:',
    reason: '左右下标都在候选范围内。lo 和 hi 相等时还有一个元素没查，原条件却让循环结束。允许两端相等，就能检查最后一个候选。',
    transfer: '给一段全新的 Python 二分查找代码，考查闭区间不变量，要求定位边界错误并给出反例。',
    expected: ({ a, key }) => a.indexOf(key),
    trace({ a, key }, fixed, step) {
      let lo = 0, hi = a.length - 1, pos = -1
      step(1, { lo }, '左端从首项开始。')
      step(2, { hi }, '右端从末项开始。')
      step(3, { pos }, '暂时没有找到目标。')
      while (true) {
        const search = fixed ? lo <= hi : lo < hi
        step(4, {}, lo + (fixed ? ' <= ' : ' < ') + hi + (search ? ' 成立。' : ' 不成立，退出循环。'))
        if (!search) break
        const m = Math.floor((lo + hi) / 2)
        step(5, { m }, '取中间下标。')
        step(6, {}, '中间值 ' + a[m] + (a[m] === key ? ' 等于目标。' : ' 不等于目标。'))
        if (a[m] === key) {
          pos = m
          step(7, { pos }, '记录下标。')
          step(8, {}, '找到目标，退出循环。')
          break
        }
        step(9, {}, a[m] + (a[m] < key ? ' 小于目标。' : ' 大于目标。'))
        if (a[m] < key) {
          lo = m + 1
          step(10, { lo }, '只保留右半段。')
        } else {
          hi = m - 1
          step(12, { hi }, '只保留左半段。')
        }
      }
      return pos
    },
  },
]

export const debugCases = lessons.map(({ id, title }) => ({ id, title }))

function replay(lesson, input, fixed) {
  const frames = []
  let state = {}
  function step(line, changes, note) {
    if (!lesson.lines[line - 1] || frames.length >= 64 || !Object.values(changes).every(Number.isSafeInteger)) {
      throw new Error('Invalid trace')
    }
    state = { ...state, ...changes }
    frames.push({ line, state, note })
  }
  const output = lesson.trace(input, fixed, step)
  if (!Number.isSafeInteger(output) || (fixed && output !== lesson.expected(input))) throw new Error('Invalid output')
  step(lesson.lines.length, {}, '输出 ' + output + '。')
  return { output, frames }
}

function integer(answer) {
  if (typeof answer !== 'string' || !/^[+-]?\d{1,9}$/.test(answer.trim())) throw new TypeError('请填写 9 位以内的整数。')
  return Number(answer)
}

// A null answer explicitly opts out. A blank answer is a validation error.
export function createDebugSession(id) {
  const lesson = lessons.find(row => row.id === id)
  if (!lesson) throw new TypeError('Unknown exercise')
  const { lines, bug, fix, reason, inputs, title, goal, topic, transfer } = lesson
  let stage = 'predict', prediction, diagnosis, verification, variant = 1
  function requireStage(name) {
    if (stage !== name) throw new Error('Invalid stage')
  }
  return {
    predict(answer) {
      requireStage('predict')
      prediction = answer === null ? null : integer(answer)
      stage = 'diagnose'
    },
    diagnose(answer) {
      requireStage('diagnose')
      if (answer === null) diagnosis = null
      else {
        const { line, explanation } = answer
        if (!Number.isInteger(line) || !lines[line - 1]) throw new TypeError('请选择出错的行。')
        if (typeof explanation !== 'string' || !explanation.trim() || explanation.length > 500) {
          throw new TypeError('请用 500 字以内说明原因。')
        }
        diagnosis = { line, explanation: explanation.trim() }
      }
      stage = 'verify'
    },
    choose(index) {
      requireStage('verify')
      if (!Number.isInteger(index) || index < 1 || index >= inputs.length) throw new RangeError('Unknown input')
      variant = index
    },
    verify(answer) {
      requireStage('verify')
      verification = answer === null ? null : integer(answer)
      stage = 'result'
    },
    view() {
      const view = { stage, title, goal, lines, input: inputs[0] }
      if (stage !== 'predict') Object.assign(view, { prediction, original: replay(lesson, inputs[0], false) })
      if (stage === 'verify' || stage === 'result') Object.assign(view, {
        diagnosis, bug, fix, reason, variant, alternatives: inputs.slice(1), fixedLines: lines.with(bug - 1, fix),
      })
      if (stage === 'result') Object.assign(view, {
        verification, before: replay(lesson, inputs[variant], false), after: replay(lesson, inputs[variant], true),
        topic, transfer,
      })
      return structuredClone(view)
    },
  }
}
