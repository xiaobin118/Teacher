const metrics = {
  practice: '基础练习', near: '同类变式', transfer: '跨知识点迁移', retention: '延迟复测', debug: '读码调试',
}
const reasons = {
  retry: '原题重练', familiar: '已见过题目或题族', assisted: '使用过帮助', unknown: '未说明作答方式',
  untagged: '缺少题族标记', unlinked: '无法确认先修关系', noBaseline: '缺少此前作答记录', early: '复测间隔不足 7 天',
}
const number = new Intl.NumberFormat('zh-CN')
const percent = new Intl.NumberFormat('zh-CN', { style: 'percent', maximumFractionDigits: 1 })

function el(tag, text, className) {
  const node = document.createElement(tag)
  if (text != null) node.textContent = text
  if (className) node.className = className
  return node
}

function bar(value, max) {
  const node = el('progress')
  node.max = max || 1
  node.value = value
  node.setAttribute('aria-hidden', 'true')
  return node
}

function firstAnswers(data) {
  const panel = el('section', '', 'outcome-answers')
  panel.append(el('h2', '独立首答正确率'))
  const table = el('table')
  const header = table.createTHead().insertRow()
  for (const text of ['题目用途', '答对 / 作答', '正确率']) header.append(el('th', text))
  const body = table.createTBody()
  for (const [key, label] of Object.entries(metrics)) {
    const { correct, total } = data[key]
    const row = body.insertRow()
    row.dataset.outcomeMetric = key
    const name = el('th', label)
    name.scope = 'row'
    row.append(name, el('td', total ? number.format(correct) + ' / ' + number.format(total) : '—'))
    const rate = el('div', '', 'outcome-rate')
    if (total) rate.append(bar(correct, total), el('b', percent.format(correct / total)))
    else rate.append(el('span', '暂无数据'))
    row.insertCell().append(rate)
  }
  panel.append(table, el('p', '只统计已标注题族的新题。独立作答依据本人标注和系统提示记录判断。'))
  return panel
}

function coveragePanel({ eligible, checked }) {
  const panel = el('section', '', 'outcome-coverage')
  panel.append(el('h2', '七天复测覆盖率'))
  const graphic = el('div', '', 'outcome-ring')
  graphic.innerHTML = `
    <svg viewBox="0 0 100 100" aria-hidden="true">
      <circle cx="50" cy="50" r="44" />
      <circle cx="50" cy="50" r="44" pathLength="100" transform="rotate(-90 50 50)" />
    </svg>`
  const ratio = eligible ? checked / eligible : 0
  graphic.querySelector('circle:last-child').setAttribute('stroke-dasharray', (ratio * 100) + ' 100')
  graphic.append(el('strong', eligible ? percent.format(ratio) : '—'))
  panel.append(graphic, el('b', eligible
    ? '已复测 ' + number.format(checked) + ' / ' + number.format(eligible) + ' 个知识点'
    : '暂无满 7 天的知识点'))
  panel.append(el('p', '在已有作答记录满 7 天的知识点中，统计至少完成一次有效复测的比例。答错也算完成，未复测不计为答错。'))
  return panel
}

function exclusions(data) {
  const panel = el('section', '', 'outcome-exclusions')
  panel.append(el('h2', '哪些作答未计入正确率？'))
  const items = el('dl')
  for (const [key, title] of Object.entries(reasons)) {
    const item = el('div')
    item.append(el('dt', title), el('dd', number.format(data[key])))
    items.append(item)
  }
  panel.append(items, el('p', '同类变式和延迟复测需要同一知识点的先前记录。迁移题还需确认先修关系，并有先修知识点的作答记录。'))
  return panel
}

function contextPanel({ measuredCourses, fullBytes, briefBytes, courseId }) {
  const panel = el('section', '', 'outcome-context')
  panel.append(el('h2', '教学上下文大小'))
  if (measuredCourses) {
    panel.append(el('p', '本机抽样课程 · ' + courseId + '。比较同一步骤的两种返回方式。'))
    for (const [title, size] of [['完整版', fullBytes], ['精简版', briefBytes]]) {
      const entry = el('div')
      entry.append(el('span', title), el('b', number.format(size) + ' 字节'),
        bar(size, Math.max(fullBytes, briefBytes)))
      panel.append(entry)
    }
  } else panel.append(el('p', '暂无可测量的课程。'))
  panel.append(el('p', '按 JSON 的 UTF-8 字节数比较。无法由此推算实际消耗的 token 或费用。'))
  return panel
}

export function mountOutcomes(root, { request }) {
  const box = el('div', '', 'outcomes')
  const tools = el('div', '', 'outcome-tools')
  const filter = el('select')
  filter.dataset.outcomeCourse = ''
  filter.setAttribute('aria-label', '按课程筛选学习成效')
  filter.add(new Option('全部课程', ''))
  const refresh = el('button', '刷新', 'plain')
  refresh.type = 'button'
  refresh.dataset.outcomeRefresh = ''
  const status = el('p')
  status.setAttribute('role', 'status')
  const error = el('p', '', 'outcome-error')
  error.setAttribute('role', 'alert')
  const body = el('div')
  tools.append(filter, refresh, status)
  box.append(tools, error, body)
  root.replaceChildren(box)

  let sequence = 0
  async function load() {
    const current = ++sequence
    const courseId = filter.value
    refresh.disabled = true
    error.hidden = true
    status.textContent = '正在读取作答记录…'
    body.replaceChildren()
    try {
      const data = await request('outcomes', courseId ? { courseId } : {})
      if (current !== sequence) return
      filter.replaceChildren(new Option('全部课程', ''), ...data.courses.map(id => new Option(id, id)))
      if (courseId && !data.courses.includes(courseId)) return load()
      filter.value = courseId
      const count = Object.values(data.metrics).reduce((sum, item) => sum + item.total, 0)
      const grid = el('div', '', 'outcome-grid')
      grid.append(firstAnswers(data.metrics), coveragePanel(data.coverage),
        exclusions(data.excluded), contextPanel(data.context))
      if (!count) {
        const empty = el('div', '', 'outcome-empty')
        empty.append(el('strong', data.courses.length ? '暂无符合条件的独立首答' : '还没有课程'),
          el('p', data.courses.length
            ? '试着独立完成一道已标注题族的新题，交卷前标明作答方式。暂无数据时无法判断正确率。'
            : '先在工作台新建课程，再到 Quiz 练习中完成新题。'))
        body.append(empty)
      }
      body.append(grid, el('p', '这里只汇总符合条件的作答。题目难度和参与复测的情况会影响结果，无法据此判断某种教学方式是否有效。'))
      status.textContent = '计入 ' + number.format(count) + ' 次独立首答'
    } catch (err) {
      if (current !== sequence) return
      status.textContent = ''
      error.textContent = err.message === 'not_found' ? '课程已不可用，请切换到全部课程。'
        : '暂时无法读取学习成效，请检查本机服务后刷新。'
      error.hidden = false
    } finally {
      if (current === sequence) refresh.disabled = false
    }
  }
  filter.onchange = refresh.onclick = load
  load()
  return () => { sequence++; box.remove() }
}
