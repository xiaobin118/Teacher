function render(state, event) {
  const data = [2, 5, 8, 12, 17, 23, 29, 31, 37, 41, 48]
  const target = 31
  let step = state.step ?? 0
  if (event.id === 'reset') step = 0
  if (event.id === 'back') step = Math.max(0, step - 1)
  if (event.id === 'next') step++
  let lo = 0, hi = data.length - 1, found = false
  const rows = []
  while (rows.length < step) {
    const mid = Math.floor((lo + hi) / 2), n = data[mid]
    rows.push([String(rows.length + 1), '[' + lo + ', ' + hi + ']', String(mid),
      n === target ? n + ' = 31，命中' : n < target ? n + ' < 31，向右' : n + ' > 31，向左'])
    if (n === target) { found = true; break }
    if (n < target) lo = mid + 1
    else hi = mid - 1
  }
  const mid = Math.floor((lo + hi) / 2)
  const items = []
  const label = (x, y, text, size = 14, fill = 'black') => items.push({ type: 'text', x, y, text, size, fill })
  label(20, 26, 'INDEX', 12)
  label(20, 88, 'A[i]', 15)
  for (let i = 0; i < data.length; i++) {
    const x = 80 + 62 * i
    const excluded = i < lo || i > hi
    label(x + 20, 26, String(i), 13, '#666666')
    items.push({ type: 'rect', x, y: 49, width: 54, height: 62,
      fill: i === mid ? 'black' : excluded ? '#f3f3f3' : 'white', stroke: excluded ? '#eeeeee' : '#333333' })
    label(x + (data[i] < 10 ? 21 : 14), 87, String(data[i]), 21, i === mid ? 'white' : excluded ? '#aaaaaa' : 'black')
    if (i === mid) label(x + 12, 139, found ? '命中' : 'mid')
    if (i === lo || i === hi) label(x + 12, 162, lo === hi ? 'L=R' : i === lo ? '左界' : '右界')
  }
  const controls = [{ type: 'button', id: 'reset', label: '重置' }]
  if (step) controls.push({ type: 'button', id: 'back', label: '上一步' })
  if (!found) controls.push({ type: 'button', id: 'next', label: '下一步' })
  return { state: { step: rows.length }, blocks: [
    { type: 'heading', text: '二分查找 · 在升序数组中找 31' },
    { type: 'text', text: '下标从 0 开始。黑色是本轮中点，灰色是已排除的元素。' },
    { type: 'scene', width: 780, height: 180, items },
    { type: 'math', text: 'mid=\\left\\lfloor\\frac{' + lo + '+' + hi + '}{2}\\right\\rfloor=' + mid },
    { type: 'text', text: found ? '用 ' + rows.length + ' 次比较找到了下标 ' + mid + '。若改找 30，循环会在哪一步终止？'
      : '先预测：比较 ' + data[mid] + ' 与 31 后，应该保留哪些下标？' },
    { type: 'group', children: controls },
    ...(rows.length ? [{ type: 'table', columns: ['轮次', '比较前的闭区间', 'mid', '比较与决策'], rows }] : []),
  ] }
}
