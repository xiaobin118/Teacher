import { planPath } from '../src/core/path.js'

const DX = 204, DY = 94

// Layer the DAG in linear time. Cycles, conflicts, missing inputs and their
// descendants remain inspectable in a separate column, outside study routes.
export function graphLayout(nodes) {
  planPath(nodes, 'check') // Apply the core's schema and size bounds before indexing.
  const points = new Map(), edges = []
  for (const { id, label, prerequisites } of nodes) {
    if (!points.has(id)) points.set(id, { id, depth: 0, children: [], blocked: true })
    const point = points.get(id)
    if (label) {
      if (point.label && point.label !== label.trim()) point.conflict = true
      point.label = label.trim()
    }
    if (prerequisites) {
      const ids = [...new Set(prerequisites)].sort()
      if (point.parents && point.parents.join() !== ids.join()) point.conflict = true
      point.parents = ids
    }
  }
  const queue = []
  for (const p of points.values()) {
    p.label ??= p.id
    p.remaining = p.parents?.length ?? 0
    if (!p.remaining && !p.conflict) queue.push(p)
    for (const id of p.parents ?? []) {
      if (!points.has(id)) continue
      points.get(id).children.push(p)
      edges.push([id, p.id])
    }
  }
  const levels = []
  let goal = points.keys().next().value
  for (const p of queue) {
    p.blocked = false
    goal = p.id
    levels[p.depth] ??= []
    levels[p.depth].push(p)
    for (const child of p.children) {
      child.depth = Math.max(child.depth, p.depth + 1)
      if (!--child.remaining && !child.conflict) queue.push(child)
    }
  }
  const unsafe = [...points.values()].filter(p => p.blocked)
  if (unsafe.length) levels.push(unsafe)
  const rows = Math.max(1, ...levels.map(level => level.length))
  levels.forEach((level, i) => level.forEach((p, j) => {
    p.x = (i + .5) * DX
    p.y = 14 + (j + .5 + (rows - level.length) / 2) * DY
  }))
  return { points, edges, goal, width: DX * levels.length, height: DY * rows + 28 }
}

function short(text, limit) {
  let n = 0, out = ''
  for (const char of text) {
    n += char.codePointAt(0) < 128 ? 1 : 1.8
    if (n > limit) return out + '…'
    out += char
  }
  return out
}

function svg(tag, attributes, text) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag)
  for (const [key, value] of Object.entries(attributes)) el.setAttribute(key, value)
  if (text) el.textContent = text
  return el
}

function button(label, action) {
  const el = document.createElement('button')
  el.textContent = label
  el.type = 'button'
  el.onclick = action
  return el
}

export function mountGraph(root, { nodes, onLearn }) {
  const { points, edges, goal, width, height } = graphLayout(nodes)
  const box = document.createElement('section')
  box.className = 'tg-map'
  root.replaceChildren(box)
  if (!points.size) {
    box.textContent = '当前图谱为空。点击「编辑图谱数据」添加知识点或载入示例。'
    return
  }
  // Only static markup. All course content is assigned as text.
  box.innerHTML = `
    <div class="tg-tools">
      <input type="search" placeholder="搜索知识点，回车定位" aria-label="搜索知识点">
      <span aria-live="polite"></span>
      <div class="tg-zoom"></div>
      <button type="button" class="toggle-info" aria-controls="node-detail" aria-expanded="true">收起详情</button>
    </div>
    <div class="tg-field" tabindex="0" aria-label="先修图谱，从左向右学习"></div>
    <aside id="node-detail"><div class="tg-summary"><div><small></small><h3></h3></div>
      <button type="button">开始学习</button></div>
    <div class="tg-route"><label>路线起点 <select></select></label>
      <div aria-live="polite"></div></div></aside>`
  const find = selector => box.querySelector(selector)
  const field = find('.tg-field'), search = find('input'), from = find('select')
  const learn = find('.tg-summary button'), route = find('.tg-route div')
  const canvas = svg('svg', { viewBox: '0 0 ' + width + ' ' + height, role: 'group', 'aria-label': '知识点关系' })
  field.append(canvas)
  let selected = goal, scale = 1
  const lines = edges.map(([a, b]) => {
    const start = points.get(a), end = points.get(b)
    const x = start.x + 78, y = start.y, tx = end.x - 78, ty = end.y
    const bend = x + (tx - x) / 2
    const line = svg('path', { d: `M${x} ${y} C${bend} ${y} ${bend} ${ty} ${tx} ${ty} m-6 -4 l6 4 -6 4` })
    canvas.append(line)
    return line
  })
  from.add(new Option('全部先修', ''))
  for (const p of points.values()) {
    from.add(new Option(p.label + ' · ' + p.id, p.id))
    const g = svg('g', { transform: `translate(${p.x} ${p.y})`, tabindex: 0,
      role: 'button', 'aria-label': p.label + ' ' + p.id })
    g.append(svg('title', {}, p.label + ' · ' + p.id),
      svg('rect', { x: -78, y: -31, width: 156, height: 62, rx: 12 }),
      svg('text', { x: -63, y: -8 }, p.blocked ? '待检查' : short(p.id, 17)),
      svg('text', { x: -63, y: 15 }, short(p.label, 15)))
    g.addEventListener('click', () => select(p.id))
    g.addEventListener('keydown', event => {
      if (['Enter', ' '].includes(event.key)) {
        event.preventDefault()
        select(p.id)
      }
    })
    p.element = g
    canvas.append(g)
  }

  function center() {
    const p = points.get(selected)
    field.scrollLeft = p.x * scale - field.clientWidth / 2
    field.scrollTop = p.y * scale - field.clientHeight / 2
  }
  let autoFit = true
  function resize(value, automatic = false) {
    autoFit = automatic
    scale = Math.max(.5, Math.min(2, value))
    canvas.setAttribute('width', width * scale)
    canvas.setAttribute('height', height * scale)
    reset.textContent = Math.round(scale * 100) + '%'
    center()
  }
  function fit() {
    // Show the complete graph when it fits at a legible scale.
    const ratio = Math.min(field.clientWidth / width, field.clientHeight / height)
    resize(ratio < .70 ? .9 : Math.min(1, ratio), true)
  }
  const reset = button('100%', fit)
  reset.title = '自适应缩放'
  reset.setAttribute('aria-label', reset.title)
  const out = button('−', () => resize(scale - .15)), plus = button('+', () => resize(scale + .15))
  out.setAttribute('aria-label', '缩小')
  plus.setAttribute('aria-label', '放大')
  find('.tg-zoom').append(out, reset, plus)

  function select(id) {
    selected = id
    const p = points.get(id)
    const result = planPath(nodes, id, from.value || null)
    const ids = from.value ? result.path : result.order
    const active = new Set(ids)
    for (const point of points.values()) {
      point.element.setAttribute('aria-pressed', point === p)
      point.element.classList.toggle('tg-active', active.has(point.id))
    }
    edges.forEach(([a, b], i) => lines[i].classList.toggle('tg-active',
      active.has(a) && active.has(b) && (!from.value || ids.indexOf(b) === ids.indexOf(a) + 1)))
    find('small').textContent = id
    find('h3').textContent = p.label
    learn.disabled = result.status === 'unsafe'
    route.replaceChildren()
    if (result.status === 'unsafe') route.textContent = '先修缺失、冲突或循环，请检查 ' + result.blocked.join('、')
    else if (!ids.length) route.textContent = '该起点无法到达目标，请更换起点。'
    else {
      route.append(from.value ? '最短路径' : '学习顺序')
      for (const [index, step] of ids.entries()) {
        const entry = button((index + 1) + '. ' + points.get(step).label, () => select(step))
        entry.title = step
        route.append(entry)
      }
    }
    center()
  }
  const detail = find('#node-detail'), toggle = find('.toggle-info')
  toggle.onclick = () => {
    detail.hidden = !detail.hidden
    toggle.setAttribute('aria-expanded', String(!detail.hidden))
    toggle.textContent = detail.hidden ? '展开详情' : '收起详情'
  }
  // Keep the active topic visible after changing panes or resizing the window.
  const observer = new ResizeObserver(() => {
    if (field.clientWidth) autoFit ? fit() : center()
  })
  observer.observe(field)
  learn.onclick = () => onLearn(selected, points.get(selected).label)
  from.onchange = () => select(selected)
  let matches = [], next = 0
  search.oninput = () => {
    const query = search.value.trim().toLowerCase()
    matches = []
    next = 0
    for (const p of points.values()) {
      const match = (p.id + ' ' + p.label).toLowerCase().includes(query)
      p.element.classList.toggle('tg-dim', !match)
      if (match) matches.push(p.id)
    }
    find('span').textContent = query ? matches.length + ' 个匹配' : points.size + ' 个知识点 · ' + edges.length + ' 条关系'
  }
  search.onkeydown = event => {
    if (event.key === 'Enter' && matches.length) {
      event.preventDefault()
      select(matches[next++ % matches.length])
    }
  }
  search.oninput()
  // Preserve readable labels on phones and long chains. The field scrolls.
  fit()
  select(goal)
  return () => observer.disconnect()
}
