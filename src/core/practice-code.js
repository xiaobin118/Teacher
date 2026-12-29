// This browser module is data only. It never compiles or executes learner input.
const catalogue = [
  {
    id: 'code.even', title: '判断奇偶性', params: 'n',
    prompt: '输入一个安全整数 n。如果它是偶数，返回布尔值 true，否则返回 false。请覆盖零和负数。',
    hint: '观察除以 2 的余数。负奇数的余数和正奇数相同吗？',
    body: '  return n % 2 === 0',
    cases: [
      ['正偶数', [8], true],
      ['正奇数', [17], false],
      ['零', [0], true],
      ['负偶数', [-12], true],
      ['负奇数', [-7], false],
      ['最大安全整数', [9007199254740991], false],
    ],
  },
  {
    id: 'code.gcd', title: '最大公约数', params: 'a, b',
    prompt: '输入两个安全整数 a、b，返回它们非负的最大公约数。约定两个输入都为零时返回 0。',
    hint: '先处理符号。若 a 和 b 都是某个整数的倍数，那么 a 除以 b 的余数呢？',
    body: `  a = Math.abs(a)
  b = Math.abs(b)
  while (b !== 0) {
    const remainder = a % b
    a = b
    b = remainder
  }
  return a`,
    cases: [
      ['一般情况', [48, 18], 6],
      ['互质', [13, 29], 1],
      ['负数与正数', [-21, 14], 7],
      ['第一个数为零', [0, -12], 12],
      ['第二个数为零', [-9, 0], 9],
      ['均为零', [0, 0], 0],
      ['两数相同', [15, 15], 15],
    ],
  },
  {
    id: 'code.prefix', title: '构造前缀和', params: 'values',
    prompt: '给定长度为 n 的整数数组 values，返回长度为 n + 1 的新数组。下标 i 处是前 i 个数的和，第一个元素为 0。请只遍历一次，保留原数组。所有和都在安全整数范围内。',
    hint: '把空前缀的和先放进结果。读到一个新数时，前缀和需要增加多少？',
    body: `  const sums = [0]
  for (const value of values) {
    sums.push(sums[sums.length - 1] + value)
  }
  return sums`,
    cases: [
      ['连续增长', [[1, 2, 3]], [0, 1, 3, 6]],
      ['空数组', [[]], [0]],
      ['单个元素', [[-5]], [0, -5]],
      ['含零', [[0, 3, 0]], [0, 0, 3, 3]],
      ['正负抵消', [[4, -4, 4, -4]], [0, 4, 0, 4, 0]],
      ['全部为负', [[-1, -2, -3]], [0, -1, -3, -6]],
    ],
  },
  {
    id: 'code.search', title: '二分查找左边界', params: 'values, target',
    prompt: '在非递减整数数组 values 中，找到第一个大于或等于整数 target 的元素，返回它从 0 开始的下标。若没有，返回数组长度。请用二分查找。',
    hint: '用左闭右开的区间记录尚未排除的位置。中点值恰好等于目标时，左边可能还有相同的值。',
    body: `  let left = 0
  let right = values.length
  while (left < right) {
    const mid = left + Math.floor((right - left) / 2)
    if (values[mid] < target) left = mid + 1
    else right = mid
  }
  return left`,
    cases: [
      ['重复目标', [[1, 3, 3, 3, 8], 3], 1],
      ['空数组', [[], 1], 0],
      ['小于最小值', [[2, 4], -1], 0],
      ['大于最大值', [[2, 4], 5], 2],
      ['落在间隙', [[-4, -2, 3], -1], 2],
      ['单元素命中', [[7], 7], 0],
      ['命中末尾', [[2, 4, 6], 6], 2],
    ],
  },
  {
    id: 'code.roundrobin', title: '时间片轮转调度', params: 'bursts, quantum',
    prompt: '所有进程同时就绪，按数组下标从 0 开始排队。bursts 是各进程所需的 CPU 时间，quantum 是时间片长度，均为 1 到 100 的整数。队首每次最多运行一个时间片，未完成就回到队尾。返回进程按完成先后排列的下标数组。',
    hint: '没有新进程到达时，每轮按原顺序扫描仍未完成的进程即可。记录每个进程的剩余时间。',
    body: `  const remaining = bursts.slice()
  const order = []
  while (order.length < remaining.length) {
    for (let i = 0; i < remaining.length; i++) {
      if (remaining[i] <= 0) continue
      remaining[i] -= quantum
      if (remaining[i] <= 0) order.push(i)
    }
  }
  return order`,
    cases: [
      ['多轮执行', [[5, 3, 1], 2], [2, 1, 0]],
      ['空队列', [[], 1], []],
      ['单进程', [[100], 1], [0]],
      ['时间片足够长', [[4, 1, 2], 5], [0, 1, 2]],
      ['同轮按序完成', [[2, 2, 1], 1], [2, 0, 1]],
      ['恰好用完时间片', [[4, 1, 2, 3], 2], [1, 2, 0, 3]],
    ],
  },
  {
    id: 'code.causal', title: '因果注意力掩码', params: 'length, windowSize',
    prompt: '为长度 length 的序列构造二维数组。第 i 行第 j 列表示位置 i 能否关注位置 j，能则填 1，否则填 0。只能看自己和最近的过去，含自己最多看 windowSize 个位置。length 为 0 到 64 的整数，windowSize 为正整数。',
    hint: '逐行考虑可见区间。未来位置必须屏蔽，窗口左边界还要结合当前位置和窗口宽度计算。',
    body: `  const mask = []
  for (let i = 0; i < length; i++) {
    const row = []
    for (let j = 0; j < length; j++) {
      row.push(j <= i && i - j < windowSize ? 1 : 0)
    }
    mask.push(row)
  }
  return mask`,
    cases: [
      ['完整因果掩码', [3, 3], [[1, 0, 0], [1, 1, 0], [1, 1, 1]]],
      ['空序列', [0, 2], []],
      ['单个位置', [1, 1], [[1]]],
      ['只能看自己', [3, 1], [[1, 0, 0], [0, 1, 0], [0, 0, 1]]],
      ['窗口超过序列', [2, 5], [[1, 0], [1, 1]]],
      ['滑动窗口', [4, 2], [[1, 0, 0, 0], [1, 1, 0, 0], [0, 1, 1, 0], [0, 0, 1, 1]]],
    ],
  },
]

export const codeTopics = catalogue.map(({ id, title }) => ({ id, title, subject: '编程' }))

export function codeProblem(id) {
  const item = catalogue.find(row => row.id === id)
  if (!item) return
  const { prompt, hint, params, body, cases } = item
  const wrap = source => 'function solve(' + params + ') {\n' + source + '\n}'
  return {
    prompt, hint, solution: wrap(body), starter: wrap('  // 在这里完成函数并返回结果'),
    tests: structuredClone(cases).map(([label, args, expected]) => ({ label, args, expected })),
  }
}
