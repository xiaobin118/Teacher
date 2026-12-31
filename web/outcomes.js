import { percent } from './percent.js'

const metrics = {
  practice: '基础练习', near: '同类变式', transfer: '跨知识点迁移', retention: '延迟复测', debug: '读码调试',
}
const reasons = {
  retry: '原题重练', familiar: '已见过题目或题族', assisted: '使用过帮助', unknown: '未说明作答方式',
  untagged: '缺少题族标记', unlinked: '无法确认先修关系', noBaseline: '缺少此前作答记录', early: '复测间隔不足 7 天',
}
const number = new Intl.NumberFormat('zh-CN')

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
    if (total) rate.append(bar(correct, total), el('b', percent(correct, total)))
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
  graphic.append(el('strong', percent(checked, eligible)))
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

const flags = {
  'repeated-miss': '同题多次答错', 'repeated-tag': '重复命中同一误选标签', 'cross-family': '跨题族命中同一标签',
}
const ratings = { clear: '表述清楚', unclear: '措辞不清', key: '答案可能有误', ambiguous: '有歧义' }
const actions = {
  contrast: '出辨析题', counterexample: '讲解反例', independent: '安排独立练习', recheck: '换题验证',
  apply: '对比实验', retention: '延迟复测', transfer: '迁移验证',
}
const states = {
  suspected: '初步怀疑', repeated: '重复出现', needs_verification: '需要验证',
  improving: '已有改善迹象', needs_reassessment: '需要重新评估',
}
const date = new Intl.DateTimeFormat('zh-CN', {
  month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
})

function questionPreview(row, courseId, request) {
  const details = el('details', '', 'insight-preview')
  const summary = el('summary', '查看题目')
  const body = el('div')
  body.setAttribute('role', 'status')
  details.append(summary, body)
  let read
  details.ontoggle = async () => {
    read?.abort()
    body.replaceChildren()
    if (!details.open) return
    read = new AbortController()
    const { signal } = read
    body.textContent = '正在读取…'
    try {
      const deck = await request('quiz_open', { quizId: row.quizId }, signal)
      if (signal.aborted || !details.isConnected) return
      const question = deck.questions[row.number - 1]
      if (deck.courseId !== courseId || deck.quizId !== row.quizId ||
        question?.index !== row.number - 1 || question.knowledgeId !== row.topic) throw Error('conflict')
      const choices = el('ol')
      choices.type = 'A'
      for (const text of question.options) choices.append(el('li', text))
      body.replaceChildren(el('div', question.prompt), choices)
    } catch {
      if (!signal.aborted) body.textContent = '无法核对题目，请刷新后重试。'
    }
  }
  return details
}

function qualityPanel({ quality, ratingRevision, sessionId }, courseId, request) {
  const section = el('section', '', 'insight-quality')
  const heading = el('h2', '题目质量复核')
  const count = el('small')
  heading.append(count)
  section.append(heading, el('p', '个人反馈只用于复核，不改变成绩或教学偏好。重复答错包含重做，无法单独证明题目有误。'))
  const { rows } = quality
  if (!rows.length) {
    section.append(el('p', '交卷后可在这里评价题目。'))
    return section
  }
  const titles = new Map()
  for (const { title, quizId } of rows) {
    if (!titles.has(title)) titles.set(title, new Set())
    titles.get(title).add(quizId)
  }
  const status = el('div', '', 'insight-status')
  status.setAttribute('role', 'status')
  const controls = el('fieldset')
  controls.setAttribute('aria-label', '逐题反馈')
  section.append(status, controls)
  const pageSize = 5
  let offset = 0
  function draw() {
    count.textContent = quality.flaggedCount + ' / ' + rows.length + ' 题待复核'
    controls.replaceChildren()
    for (const row of rows.slice(offset, offset + pageSize)) {
      const title = (row.title || row.quizId) + ' · 第 ' + row.number + ' 题'
      const extra = row.title && titles.get(row.title).size > 1 ? row.quizId : ''
      const card = el('div', '', 'insight-item')
      card.dataset.itemQuiz = row.quizId
      card.dataset.itemNumber = row.number
      const info = el('div')
      info.append(el('strong', title), el('small', [...new Set([extra, row.topic, row.familyId].filter(Boolean))].join(' · ')))
      const select = el('select')
      select.setAttribute('aria-label', title + ' ' + extra + ' · 题目评价')
      select.dataset.itemRate = ''
      select.add(new Option(row.rating ? '清除评价' : '未评价', ''))
      for (const [key, label] of Object.entries(ratings)) select.add(new Option(label, key))
      select.value = row.rating ?? ''
      select.onchange = async () => {
        const rating = select.value || null
        controls.disabled = true
        status.textContent = '正在保存…'
        try {
          const result = await request('item_rate', { courseId, sessionId, revision: ratingRevision,
            quizId: row.quizId, number: row.number, rating })
          ratingRevision = result.revision
          row.rating = rating
          const flagged = item => item.flags.length ? 2 : Number(!!item.rating && item.rating !== 'clear')
          quality.flaggedCount = rows.filter(flagged).length
          rows.sort((a, b) => flagged(b) - flagged(a) ||
            (a.quizId < b.quizId ? -1 : a.quizId > b.quizId ? 1 : 0) || a.number - b.number)
          const index = rows.indexOf(row)
          offset = Math.floor(index / pageSize) * pageSize
          status.textContent = rating ? '题目评价已保存。' : '已清除评价。'
          draw()
          controls.disabled = false
          controls.querySelectorAll('select')[index - offset].focus({ preventScroll: true })
        } catch (error) {
          select.value = row.rating ?? ''
          controls.disabled = ['conflict', 'not_found', 'stale'].includes(error.message)
          status.textContent = controls.disabled ? '评价或课程已更新，请刷新后再试。' : '未能保存评价，请刷新确认。'
        }
      }
      const summary = el('div', '', 'insight-item-summary')
      summary.append(el('small', '作答 ' + row.attemptCount + ' 次 · 答错 ' + row.missCount +
        ' 次 · 独立首答' + (row.independentCount ? row.correctCount ? '正确' : '错误' : '暂无记录')))
      for (const flag of row.flags) summary.append(el('span', flags[flag]))
      card.append(info, select, summary, questionPreview(row, courseId, request))
      controls.append(card)
    }
    if (rows.length <= pageSize) return
    const pages = el('div', '', 'insight-pages')
    for (const delta of [-pageSize, pageSize]) {
      const button = el('button', delta < 0 ? '上一页' : '下一页', 'plain')
      button.type = 'button'
      button.disabled = offset + delta < 0 || offset + delta >= rows.length
      button.onclick = () => { offset += delta; draw() }
      pages.append(button)
    }
    pages.firstChild.after(el('small', (1 + offset / pageSize) + ' / ' + Math.ceil(rows.length / pageSize)))
    controls.append(pages)
  }
  draw()
  return section
}

function policyPanel({ total, rows }) {
  const section = el('section', '', 'insight-replay')
  const heading = el('h2', '教学策略回放')
  heading.append(el('small', '模拟 · 最近 ' + rows.length + ' / ' + total + ' 组'))
  section.append(heading, el('p', '按作答时间逐步重算，比较使用和忽略误区诊断时的建议。模拟结果无法证明实际教学效果。'))
  if (!rows.length) section.append(el('p', '暂无可回放的作答记录。'))
  const suggestion = action => action ? (actions[action.reason] || '继续学习') +
    (action.goalId ? ' · ' + action.goalId : '') : '暂无建议'
  const list = el('div', '', 'insight-timeline')
  for (const row of rows.toReversed()) {
    const entry = el('article')
    entry.dataset.policyChanged = String(row.changed)
    const top = el('div')
    const counts = [
      row.independent && '独立答对 ' + row.correct + ' / ' + row.independent,
      row.assisted && '辅助 ' + row.assisted, row.excluded && '排除 ' + row.excluded,
    ].filter(Boolean)
    top.append(el('strong', date.format(row.timestamp)), el('small', counts.join(' · ')))
    entry.append(top, el('div', '建议 · ' + suggestion(row.suggestion)))
    if (row.changed) entry.append(el('small', '忽略诊断时 · ' + suggestion(row.baseline)))
    else entry.append(el('small', '两种建议一致'))
    if (row.diagnosis.length) {
      const details = el('details')
      const first = row.diagnosis[0]
      details.append(el('summary', first.topic + ' · ' + states[first.state] +
        (row.diagnosis.length > 1 ? ' 等 ' + row.diagnosis.length + ' 项' : '')))
      for (const d of row.diagnosis) {
        const label = d.topic + ' · ' + states[d.state]
        details.append(el('small', label + ' · 支持 ' + d.supportingEvidenceCount + ' · 反证 ' + d.counterevidenceCount))
      }
      entry.append(details)
    }
    list.append(entry)
  }
  section.append(list)
  return section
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

  let sequence = 0, pending
  async function load() {
    pending?.abort()
    pending = new AbortController()
    const current = ++sequence
    const courseId = filter.value
    refresh.disabled = true
    error.hidden = true
    status.textContent = '正在读取作答记录…'
    body.replaceChildren()
    try {
      const data = await request('outcomes', courseId ? { courseId } : {}, pending.signal)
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
            : '先在工作台新建课程，再到「测验练习」中完成课程题集。'))
        body.append(empty)
      }
      const insights = el('div')
      if (data.courses.length) {
        insights.className = 'teaching-insights'
        insights.append(el('p', courseId ? '正在读取题目评价和策略回放…' : '选择一门课程，查看题目质量复核和教学策略回放。'))
        body.append(insights)
      }
      body.append(grid, el('p', '这里只汇总符合条件的作答。题目难度和参与复测的情况会影响结果，无法据此判断某种教学方式是否有效。'))
      status.textContent = '计入 ' + number.format(count) + ' 次独立首答'
      if (courseId) {
        try {
          const data = await request('teaching_insights', { courseId }, pending.signal)
          if (current !== sequence) return
          insights.replaceChildren(qualityPanel(data, courseId, request), policyPanel(data.replay))
        } catch {
          if (current === sequence) insights.replaceChildren(el('p', '暂时无法读取题目评价和策略回放，请刷新重试。'))
        }
      }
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
  return () => { sequence++; pending?.abort(); box.remove() }
}
