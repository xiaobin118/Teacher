import { planPath } from '../src/core/path.js'
import { projectGraph } from '../src/core/projection.js'

const DX = 196, DY = 98

function arrange(levels) {
  const rows = Math.max(1, ...levels.map(level => level.length))
  levels.forEach((level, i) => level.forEach((p, j) => {
    p.x = (i + .5) * DX
    p.y = 14 + (j + .5 + (rows - level.length) / 2) * DY
  }))
  return { width: DX * levels.length, height: DY * rows + 28 }
}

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
  return { points, edges, goal, ...arrange(levels) }
}

export function edgePath(start, end) {
  // In the blocked column (or a self-loop) both ends meet the right edge.
  if (start.x === end.x) {
    const x = start.x + 77, y = start.y + 9, ty = end.y - 9
    return `M${x} ${y} C${x + 24} ${y} ${x + 24} ${ty} ${x} ${ty} m6 -4 l-6 4 6 4`
  }
  // A reciprocal link in the local view returns below its forward link.
  const direction = Math.sign(end.x - start.x)
  const offset = direction < 0 ? 15 : 0
  const x = start.x + direction * 77, y = start.y + offset
  const tx = end.x - direction * 78, ty = end.y + offset
  const bend = (x + tx) / 2
  const arrow = direction < 0 ? 'm6 -4 l-6 4 6 4' : 'm-6 -4 l6 4 -6 4'
  return `M${x} ${y} C${bend} ${y} ${bend} ${ty} ${tx} ${ty} ${arrow}`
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

function nodeLabel(label) {
  const first = short(label, 16.5)
  if (first === label) return svg('text', { y: 16 }, label)
  const split = first.length - 1
  const text = svg('text', { y: 4 })
  text.append(svg('tspan', { x: 0 }, label.slice(0, split)),
    svg('tspan', { x: 0, dy: 17 }, short(label.slice(split), 15)))
  return text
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

function element(tag, className, text) {
  const el = document.createElement(tag)
  el.className = className
  el.textContent = text
  return el
}

// A filtered view needs its own coordinates. Align each branch from the goal
// backwards so a short chain stays together even beside a much longer branch.
function layoutView(graph, mode, target, plan) {
  if (mode === 'all') return graph
  const { parents, children, order, additional } = plan
  const points = new Map(), levels = []
  function add(id, level) {
    if (points.has(id) || !graph.points.has(id)) return
    const p = { ...graph.points.get(id) }
    points.set(id, p)
    levels[level] ??= []
    levels[level].push(p)
  }
  if (mode === 'local' || !order.length) {
    add(target, 1)
    for (const id of parents) add(id, 0)
    for (const id of children) add(id, 2)
  } else {
    const ranks = new Map([[target, 0]])
    for (const id of order.slice().reverse()) {
      for (const parent of graph.points.get(id).parents ?? []) {
        ranks.set(parent, Math.max(ranks.get(parent) ?? 0, ranks.get(id) + 1))
      }
    }
    const other = new Set(additional)
    for (const id of order) if (!other.has(id)) add(id, ranks.get(id))
    for (const id of additional) add(id, ranks.get(id))
    levels.reverse()
  }
  const edges = graph.edges.filter(([a, b]) => points.has(a) && points.has(b)
    && (mode !== 'local' || a === target || b === target))
  return { points, edges, ...arrange(levels.filter(Boolean)) }
}

export function mountGraph(root, { nodes, onLearn, catalog, initialGoal, onSelect, onRecall, onMemory, sources }) {
  const graph = graphLayout(nodes)
  const { points, edges } = graph
  const box = document.createElement('section')
  box.className = 'tg-map'
  root.replaceChildren(box)
  if (!points.size) {
    box.textContent = '还没有知识点。导入教材提取知识点，或手动添加第一个知识点和它的先修关系。'
    return
  }
  // Only static markup. All course content is assigned as text.
  box.innerHTML = `
    <div class="tg-tools">
      <button type="button" class="tg-back" title="返回上一个目标" disabled>← 返回</button>
      <label class="tg-search"><svg class="ico" aria-hidden="true"><use href="#i-search"/></svg>
        <input type="search" placeholder="搜索知识点，回车定位" aria-label="搜索知识点"></label>
      <span aria-live="polite"></span>
      <button type="button" class="toggle-info" aria-controls="node-detail" aria-expanded="true">收起详情</button>
    </div>
    <section class="tg-visual">
      <div class="tg-toolbar">
        <div class="tg-modes" role="group" aria-label="图谱范围">
          <button type="button" data-mode="local">一跳邻居</button>
          <button type="button" data-mode="target">目标路径</button>
          <button type="button" data-mode="all">完整图谱</button>
        </div>
        <div class="tg-zoom"></div>
      </div>
      <div class="tg-field" tabindex="0" aria-label="先修图谱，从左向右学习"></div>
      <div class="tg-legend"></div>
    </section>
    <aside id="node-detail">
      <div class="tg-summary">
        <div><small></small><h3 tabindex="-1" aria-live="polite"></h3><p class="tg-review" hidden></p></div>
        <button type="button">开始学习</button>
        <button type="button" id="recall-open">合上图，回忆先修</button>
        <button type="button" id="memory-open" hidden>查看学习记录</button>
      </div>
      <div class="tg-route">
        <label>路线起点<select></select></label>
        <div class="tg-plan"></div>
      </div>
    </aside>
    <section class="tg-relations" aria-label="直接关系"></section>`
  const find = selector => box.querySelector(selector)
  const field = find('.tg-field'), search = find('input'), from = find('select')
  const learn = find('.tg-summary button'), route = find('.tg-plan')
  const detail = find('#node-detail'), toggle = find('.toggle-info'), back = find('.tg-back')
  const modes = box.querySelectorAll('[data-mode]')
  const canvas = svg('svg', { role: 'group', 'aria-label': '知识点关系' })
  field.append(canvas)
  const membership = new Map()
  for (const course of catalog?.courses ?? []) {
    for (const section of course.sections) {
      for (const id of section.ids) membership.set(id, course.title + ' · ' + section.title)
    }
  }
  from.add(new Option('不指定起点', ''))
  for (const p of points.values()) from.add(new Option(p.label + ' · ' + p.id, p.id))
  const history = []
  const badges = { refresh: '建议回顾', due: '到期复习', scheduled: '已排期', assisted: '借助提示', unverified: '未说明', retry: '重练' }
  let states = new Map(), unavailable = false
  function reviewBadge() {
    const node = find('.tg-review')
    node.hidden = !!catalog
    node.textContent = unavailable ? '复习记录暂不可用' : states.has(selected)
      ? '练习记录 · ' + badges[states.get(selected)] : '暂无练习记录'
  }
  let selected, plan, view, mode = 'local'
  let scale = 1, autoFit = true
  const reset = button('100%', () => fit(true))
  reset.title = '自适应缩放'
  reset.setAttribute('aria-label', reset.title)
  const out = button('−', () => resize(scale - .15)), plus = button('+', () => resize(scale + .15))
  out.setAttribute('aria-label', '缩小')
  plus.setAttribute('aria-label', '放大')
  find('.tg-zoom').append(out, reset, plus)

  function center() {
    const p = view.points.get(selected)
    field.scrollLeft = p.x * scale - field.clientWidth / 2
    field.scrollTop = p.y * scale - field.clientHeight / 2
  }
  function resize(value, automatic = false) {
    autoFit = automatic
    scale = Math.max(.35, Math.min(2, value))
    canvas.setAttribute('width', view.width * scale)
    canvas.setAttribute('height', view.height * scale)
    reset.textContent = Math.round(scale * 100) + '%'
    center()
  }
  function fit(overview = false) {
    const ratio = Math.min(field.clientWidth / view.width, field.clientHeight / view.height)
    resize(!overview && ratio < .68 ? .9 : Math.min(1.08, ratio), !overview)
  }
  function draw() {
    view = layoutView(graph, mode, selected, plan)
    for (const item of modes) item.setAttribute('aria-pressed', item.dataset.mode === mode)
    const roles = new Map(plan.order.map(id => [id, 'active']))
    for (const key of ['path', 'additional', 'foundation']) {
      for (const id of plan[key]) roles.set(id, key)
    }
    const steps = new Map(plan.path.map((id, i) => [id, i]))
    canvas.replaceChildren()
    canvas.setAttribute('viewBox', '0 0 ' + view.width + ' ' + view.height)
    for (const [a, b] of view.edges) {
      const line = svg('path', { d: edgePath(view.points.get(a), view.points.get(b)) })
      if (roles.has(a) && roles.has(b)) {
        const kind = steps.get(a) + 1 === steps.get(b) ? 'path'
          : [roles.get(a), roles.get(b)].includes('additional') ? 'additional'
            : roles.get(a) === 'foundation' ? 'foundation' : 'active'
        line.classList.add('tg-' + kind)
      }
      canvas.append(line)
    }
    const titles = { path: '最短路径', foundation: '起点基础', additional: '其他先修', active: '先修' }
    const visualOrder = [...view.points.values()].sort((a, b) => a.x - b.x || a.y - b.y)
    for (const p of visualOrder) {
      const role = roles.get(p.id)
      let caption = p.id === selected ? '目标' : p.id === from.value ? '起点' : titles[role]
      if (p.blocked) caption = '待检查'
      else if (states.has(p.id)) caption = badges[states.get(p.id)]
      const label = nodeLabel(p.label)
      const g = svg('g', { transform: `translate(${p.x} ${p.y})`, tabindex: p.id === selected ? 0 : -1,
        role: 'button', 'aria-label': p.label + ' ' + p.id + (states.has(p.id) ? ' ' + badges[states.get(p.id)] : ''), 'aria-pressed': p.id === selected,
        'data-id': p.id, class: role ? 'tg-' + role : 'tg-other' })
      g.append(svg('title', {}, p.label + ' · ' + p.id),
        svg('rect', { x: -77, y: -33, width: 154, height: 66, rx: 11 }),
        svg('text', { y: label.childElementCount ? -15 : -8 }, short(caption ? caption + ' · ' + p.id : p.id, 22)),
        label)
      g.onclick = () => select(p.id)
      g.onkeydown = event => {
        if (event.key.startsWith('Arrow')) {
          event.preventDefault()
          const forward = ['ArrowRight', 'ArrowDown'].includes(event.key)
          const neighbor = forward ? g.nextElementSibling : g.previousElementSibling
          if (neighbor?.matches('g')) neighbor.focus()
          return
        }
        if (['Enter', ' '].includes(event.key)) {
          event.preventDefault()
          select(p.id)
          canvas.querySelector('[aria-pressed=true]').focus({ preventScroll: true })
        }
      }
      canvas.append(g)
    }
    const legend = find('.tg-legend')
    legend.replaceChildren(element('span', '', '先修 → 后续  ·  ' + view.points.size + ' 个知识点'))
    if (plan.path.length) {
      for (const key of ['path', 'additional', 'foundation']) {
        if (plan[key].length) legend.append(element('span', 'tg-key tg-' + key, titles[key]))
      }
    }
    highlight()
    if (autoFit) fit()
    else resize(scale)
  }

  function topic(id, prefix = '') {
    const point = points.get(id)
    if (!point) return element('span', 'tg-warning', '缺少 ' + id)
    const entry = button(prefix + point.label, () => {
      showDetail(true)
      select(id)
      find('h3').focus()
    })
    entry.dataset.id = id
    entry.title = id
    return entry
  }

  function group(parent, key, title, expanded = true) {
    const ids = plan[key]
    const block = document.createElement('details')
    block.open = expanded
    block.dataset.group = key
    block.append(element('summary', '', title + ' · ' + ids.length))
    ids.forEach((id, i) => block.append(topic(id, key === 'path' || key === 'order' ? (i + 1) + '. ' : '')))
    if (!ids.length) block.append(element('p', '', '无'))
    parent.append(block)
  }

  function showPlan() {
    route.replaceChildren()
    if (plan.status === 'unsafe') {
      route.append(element('p', 'tg-warning', '先修缺失、冲突或循环，请检查 ' + plan.blocked.join('、')))
      return
    }
    if (plan.status === 'unreachable') {
      route.append(element('p', 'tg-warning', '该起点无法到达目标。可更换起点，或查看目标的完整学习顺序。'))
    }
    if (plan.path.length) {
      group(route, 'path', '最短路径')
      group(route, 'additional', '其他先修')
      group(route, 'foundation', '起点的基础')
      route.append(element('p', '', '分组仅表示依赖关系，未评估掌握程度。'))
    }
    group(route, 'order', '完整学习顺序（含目标）', !plan.path.length)
  }

  function showRelations() {
    const panel = find('.tg-relations')
    panel.replaceChildren()
    for (const key of ['parents', 'children']) {
      const incoming = key === 'parents'
      const section = element('div', '', '')
      section.dataset.group = key
      section.append(element('strong', '', (incoming ? '直接先修' : '直接后续') + ' · ' + plan[key].length))
      if (!plan[key].length) section.append(element('p', '', incoming ? '图中未列出先修。' : '图中未列出后续。'))
      for (const id of plan[key]) {
        const [a, b] = incoming ? [id, selected] : [selected, id]
        const explanation = catalog?.reasons?.[a + '>' + b]
        const row = element('div', 'tg-reason', '')
        row.append(topic(id))
        if (explanation) row.append(element('p', '', explanation))
        section.append(row)
      }
      panel.append(section)
    }
    panel.append(element('p', 'tg-source', '关系来源 · ' + (catalog?.source || '本机图谱的先修声明')))
    const source = sources?.find(row => row.id === selected)
    if (source) panel.append(element('p', 'tg-source tg-citation',
      [source.title, source.locator, '正文第 ' + source.line + ' 行', '「' + source.quote + '」'].filter(Boolean).join(' · ')))
  }

  function rememberGoal(id) {
    if (selected && selected !== id) {
      history.push({ id: selected, start: from.value, mode })
      if (history.length > 100) history.shift()
    }
  }
  function select(id, remember = true) {
    if (remember) rememberGoal(id)
    back.disabled = !history.length
    selected = id
    const p = points.get(id)
    plan = projectGraph(nodes, id, from.value || null)
    find('.tg-summary small').textContent = membership.get(id) ?? id
    const heading = find('h3')
    heading.textContent = p.label
    heading.title = id
    reviewBadge()
    learn.disabled = plan.status === 'unsafe'
    find('#recall-open').disabled = !onRecall || plan.status !== 'ok'
    showPlan()
    showRelations()
    detail.scrollTop = 0
    find('.tg-relations').scrollTop = 0
    draw()
    onSelect?.(id)
  }

  function showDetail(visible) {
    detail.hidden = !visible
    toggle.setAttribute('aria-expanded', String(visible))
    toggle.textContent = visible ? '收起详情' : '展开详情'
  }
  toggle.onclick = () => showDetail(detail.hidden)
  learn.onclick = () => onLearn(selected, points.get(selected).label)
  if (onMemory && !catalog) {
    const historyButton = find('#memory-open')
    historyButton.hidden = false
    historyButton.onclick = () => onMemory(selected, points.get(selected).label)
  }
  find('#recall-open').onclick = () => onRecall(selected)
  back.onclick = () => {
    const previous = history.pop()
    mode = previous.mode
    from.value = previous.start
    select(previous.id, false)
    if (back.disabled) search.focus()
  }
  from.onchange = () => {
    mode = 'target'
    autoFit = true
    select(selected)
  }
  for (const item of modes) item.onclick = () => {
    mode = item.dataset.mode
    autoFit = true
    draw()
  }
  let matches = [], next = 0
  function highlight() {
    const query = search.value.trim().toLowerCase()
    matches = []
    for (const p of points.values()) {
      if ((p.id + ' ' + p.label).toLowerCase().includes(query)) matches.push(p.id)
    }
    for (const g of canvas.querySelectorAll('g')) {
      g.classList.toggle('tg-dim', !matches.includes(g.dataset.id) && g.dataset.id !== selected)
    }
    find('.tg-tools span').textContent = query ? matches.length + ' 个匹配'
      : points.size + ' 个知识点 · ' + edges.length + ' 条关系'
  }
  search.oninput = () => {
    next = 0
    highlight()
  }
  search.onkeydown = event => {
    if (event.key === 'Enter' && !event.isComposing && matches.length) {
      event.preventDefault()
      select(matches[next++ % matches.length])
    }
  }
  select(points.has(initialGoal) ? initialGoal : graph.goal)
  const observer = new ResizeObserver(() => {
    if (field.clientWidth) autoFit ? fit() : center()
  })
  observer.observe(field)
  const cleanup = () => observer.disconnect()
  cleanup.setReview = items => {
    if (catalog) return
    unavailable = !items
    states = new Map((items || []).map(item => [item.topic, item.status]))
    reviewBadge()
    draw()
  }
  cleanup.select = id => {
    if (!points.has(id)) return
    rememberGoal(id)
    showDetail(true)
    from.value = search.value = ''
    next = 0
    mode = 'local'
    autoFit = true
    select(id, false)
  }
  return cleanup
}
