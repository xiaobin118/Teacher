// Only observed values determine the chart scale. Unrevealed data stays out of the SVG.
export function plot(chart, frames, count, baseline = [], cursor = frames.length - 1) {
  chart.replaceChildren()
  const values = frames.map(frame => frame.value)
  const reference = baseline.map(frame => frame.value)
  const low = Math.min(0, ...values, ...reference), high = Math.max(0, ...values, ...reference)
  const x = i => 16 + i * 468 / (Math.max(count, reference.length) - 1)
  const y = value => 146 - (value - low) / (high - low || 1) * 126
  function draw(tag, attrs) {
    const el = document.createElementNS('http://www.w3.org/2000/svg', tag)
    for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value)
    chart.append(el)
    return el
  }
  for (const row of [20, 62, 104, 146]) draw('line', { x1: 16, x2: 484, y1: row, y2: row, stroke: '#e5e5e5' })
  draw('line', { x1: 16, x2: 484, y1: y(0), y2: y(0), stroke: '#999' })
  if (reference.length) draw('polyline', { points: reference.map((v, i) => [x(i), y(v)]).join(' '),
    stroke: '#888', 'stroke-width': 2, 'stroke-dasharray': '5 4', fill: 'none' })
  if (chart.hasAttribute('data-live-chart')) {
    draw('line', { x1: x(cursor), x2: x(cursor), y1: 16, y2: 146, stroke: '#777', 'stroke-dasharray': '2 3' })
    for (const [value, row] of [[high, 13], [low, 160]]) {
      draw('text', { x: 16, y: row, fill: '#555', 'font-size': 11 }).textContent = Number(value.toPrecision(5))
    }
  }
  const points = values.map((v, i) => [x(i), y(v)])
  draw('polyline', { points: points.join(' '), stroke: '#222', 'stroke-width': 3, fill: 'none' })
  points.forEach(([cx, cy], i) => {
    const dot = draw('circle', { cx, cy, fill: '#222', stroke: '#fff',
      'stroke-width': 2, r: i === cursor ? 7 : 4 })
    const title = document.createElementNS(dot.namespaceURI, 'title')
    title.textContent = frames[i].label + ' · ' + values[i]
    dot.append(title)
  })
}

function traceElement(tag, text) {
  const node = document.createElement(tag)
  node.textContent = text
  return node
}

// Never parse snippets or variable text as markup. Only the selected step's
// snapshot and changes from its predecessor are shown alongside the listing.
export function mountTrace(panel, choose) {
  const find = selector => panel.querySelector(selector)
  const code = find('[data-trace-code]')
  const inputs = find('[data-trace-inputs]')
  const vars = find('[data-trace-vars]')
  function load(spec) {
    panel.hidden = spec.kind !== 'trace'
    code.replaceChildren()
    inputs.replaceChildren()
    vars.replaceChildren()
    if (panel.hidden) return
    find('[data-trace-language]').textContent = spec.language
    find('[data-trace-help]').textContent = '按预设步骤展示，不运行代码。' +
      (spec.variants ? '每组输入单独保留本页预测。回传时同时记录输入组号。' : '')
    if (spec.variants) {
      inputs.append('切换输入')
      for (const [i, run] of [spec, ...spec.variants].entries()) {
        const button = traceElement('button', run.input)
        button.type = 'button'
        button.dataset.traceVariant = i
        button.onclick = () => choose(i)
        inputs.append(button)
      }
    } else if (spec.input) inputs.append('输入', traceElement('code', spec.input))
    for (const [i, text] of spec.code.entries()) {
      const row = document.createElement('div')
      row.dataset.line = i + 1
      row.append(traceElement('span', i + 1), traceElement('code', text))
      code.append(row)
    }
  }
  function render(variant, frames) {
    const { line, variables } = frames.at(-1)
    find('[data-trace-position]').textContent = '第 ' + line + ' 行'
    for (const button of inputs.querySelectorAll('button')) {
      button.setAttribute('aria-pressed', String(Number(button.dataset.traceVariant) === variant))
    }
    code.querySelector('[aria-current]')?.removeAttribute('aria-current')
    const current = code.children[line - 1]
    current.setAttribute('aria-current', 'step')
    if (current.offsetTop < code.scrollTop || current.offsetTop + current.offsetHeight > code.scrollTop + code.clientHeight) {
      code.scrollTop = current.offsetTop - Math.max(0, (code.clientHeight - current.offsetHeight) / 2)
    }
    const previous = new Map(frames.at(-2)?.variables.map(({ name, value }) => [name, value]))
    vars.replaceChildren()
    if (!variables.length) vars.append('本步无变量')
    for (const { name, value } of variables) {
      const row = document.createElement('div')
      const changed = frames.length > 1 && previous.get(name) !== value
      row.append(traceElement('code', name + ' = ' + value))
      if (changed) row.append(traceElement('small', previous.has(name) ? '原值 ' + previous.get(name) : '新增'))
      vars.append(row)
    }
  }
  return { load, render }
}
