// Two coherent, co-propagating waves at a fixed instant. Distances are in wavelengths.
function render(state, event) {
  let phase = state.phase ?? 60
  if (event.id === 'phase') phase = event.value
  if (event.id === 'together') phase = 0
  if (event.id === 'opposite') phase = 180
  if (event.id === 'reset') phase = 60
  const phi = phase * Math.PI / 180
  const amplitude = Math.abs(2 * Math.cos(phi / 2))
  const items = []
  function label(x, y, text, size = 14, fill = '#555555') {
    items.push({ type: 'text', x, y, text, size, fill })
  }
  function line(x1, y1, x2, y2, stroke = '#e1e1e1', strokeWidth = 1) {
    items.push({ type: 'line', x1, y1, x2, y2, stroke, strokeWidth })
  }
  function wave(offset, center, scale, stroke, strokeWidth, sum = false) {
    let d = ''
    for (let i = 0; i <= 128; i++) {
      const angle = i * Math.PI / 32
      const value = Math.sin(angle + offset) + (sum ? Math.sin(angle) : 0)
      d += (i ? ' L' : 'M') + (60 + i * 4) + ' ' + (center - scale * value).toFixed(1)
    }
    items.push({ type: 'path', d, fill: 'none', stroke, strokeWidth })
  }
  items.push({ type: 'rect', x: 0, y: 0, width: 820, height: 300, fill: '#fafafa' })
  label(24, 25, '01    两列入射波', 15, 'black')
  line(380, 19, 407, 19, '#191919', 2)
  label(415, 24, '波 A')
  line(479, 19, 506, 19, '#929292', 2)
  label(514, 24, '波 B')
  label(24, 144, '02    合成波', 15, 'black')
  for (let i = 0; i <= 8; i++) {
    const x = 60 + i * 64
    line(x, 39, x, 111)
    line(x, 159, x, 261)
    if (i % 2 === 0) label(x - 7, 284, ['0', 'λ/2', 'λ', '3λ/2', '2λ'][i / 2], 12)
  }
  for (const [y, text] of [[45, '+1'], [75, '0'], [105, '−1'], [162, '+2'], [210, '0'], [258, '−2']]) {
    label(25, y + 4, text, 12)
    line(60, y, 572, y, text === '0' ? '#aaaaaa' : '#e7e7e7')
  }
  wave(phi, 75, 30, '#929292', 2.5)
  wave(0, 75, 30, '#191919', 1.8)
  wave(phi, 210, 24, 'black', 3, true)
  // A phasor diagram. The resultant vector is the diagonal of the parallelogram.
  line(604, 18, 604, 282)
  label(632, 26, '相位差   ' + phase + '°', 15, 'black')
  const x = 690, y = 117, r = 48
  const dx = r * Math.cos(phi), dy = -r * Math.sin(phi)
  items.push({ type: 'circle', cx: x, cy: y, r, stroke: '#cccccc', fill: 'none' })
  line(x, y, x + r, y, '#555555', 2)
  line(x, y, x + dx, y + dy, '#999999', 2)
  line(x + dx, y + dy, x + r + dx, y + dy)
  line(x + r, y, x + r + dx, y + dy)
  line(x, y, x + r + dx, y + dy, 'black', 3)
  items.push({ type: 'circle', cx: x + r + dx, cy: y + dy, r: 4, fill: 'black' })
  label(632, 205, '合振幅 / 单波振幅', 13)
  label(632, 251, amplitude.toFixed(2), 38, 'black')
  label(632, 279, phase === 180 ? '完全相消' : amplitude === 2 ? '完全相长' : '部分叠加', 13)
  return { state: { phase }, blocks: [
    { type: 'heading', text: '两列波叠加，什么时候会消失？' },
    { type: 'text', text: '两列正弦波同向传播，振幅均为 1，频率与波长相同。先猜一个相位差，再拖动滑块验证。' },
    { type: 'scene', width: 820, height: 300, items },
    { type: 'range', id: 'phase', label: '相位差 φ（度）', min: 0, max: 360, step: 15, value: phase },
    { type: 'group', children: [
      { type: 'button', id: 'together', label: '同相  0°' },
      { type: 'button', id: 'opposite', label: '反相  180°' },
      { type: 'button', id: 'reset', label: '恢复  60°' },
    ] },
    { type: 'math', text: 'A_{\\rm sum}=2\\left|\\cos\\frac{\\varphi}{2}\\right|=' + amplitude.toFixed(2) },
    { type: 'text', text: phase === 180 ? '波峰和波谷处处抵消。若其中一列的振幅减半，合成波还会消失吗？'
      : '右图把两列波表示为等长向量。比较 60° 和 300°，合振幅和波峰位置分别有什么变化？' },
  ] }
}
