import { mountDaily } from './daily.js'

const groups = [
  { id: 'all', title: '全部知识点', icon: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z' },
  { id: 'now', title: '现在复习', icon: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M12 7v5l3 2' },
  { id: 'pending', title: '待独立验证', icon: 'M9 4H5v16h14V4h-4M9 3h6v4H9zM8 14l3 3 5-6' },
  { id: 'scheduled', title: '稍后复习', icon: 'M4 5h16v15H4zM8 3v4m8-4v4M4 10h16M8 15h3' },
]

const states = {
  refresh: ['now', '需要回顾', '独立首答有误。现在可以回顾，至少间隔一天再独立做新题。'],
  due: ['now', '已到期', '独立首答正确，已到复习时间。先不看笔记，试试新情境。'],
  assisted: ['pending', '使用过帮助', '这次作答借助了提示或讲解。建议独立完成一道新题。'],
  unverified: ['pending', '信息不足', '无法确认是否独立首答，暂不安排复习时间。'],
  retry: ['pending', '重复练习', '这次是重练。换一道新题，检验能否独立应用。'],
  scheduled: ['scheduled', '已安排', '独立首答正确，建议等到下次复习时再试新题。'],
}

const localTime = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
})

function el(tag, text, className) {
  const node = document.createElement(tag)
  if (text != null) node.textContent = text
  if (className) node.className = className
  return node
}

function button(label, run, className) {
  const node = el('button', label, className)
  node.type = 'button'
  node.onclick = run
  return node
}

function date(ms) {
  const node = el('time', localTime.format(ms))
  node.dateTime = new Date(ms).toISOString()
  return node
}

export function mountReview(root, { request, onLearn, onMap, onTransfer, onMemory, onPractice }) {
  let alive = true, data, filter = 'all'
  const box = el('div', '', 'rv')
  box.innerHTML = `
    <div class="rv-tools">
      <label><svg class="ico" aria-hidden="true"><use href="#i-search"/></svg>
        <input type="search" placeholder="搜索知识点或课程" aria-label="搜索复习知识点或课程"></label>
      <button type="button" data-review-refresh class="plain">
        <svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M20 4v6h-6M4 20v-6h6M20 10a8.2 8.2 0 0 0-15-3M4 14a8.2 8.2 0 0 0 15 3"/></svg>刷新
      </button>
    </div>
    <p class="rv-error" role="alert" hidden></p>
    <div class="rv-filters" role="group" aria-label="按复习状态筛选" hidden></div>
    <div class="rv-meta">
      <span role="status">正在读取复习记录…</span>
      <details hidden>
        <summary>如何安排复习？</summary>
        <p>每个知识点只列一次。独立首答正确后，初次间隔为 1 天。
        到期后独立答对新题，间隔依次延长至 3、7、14、30 天。
        答错可立即回顾，至少隔一天独立答对新题后重新计时。重练、借助提示和提前答对都不会延长间隔。
        这些记录仅供复习参考，不能据此判断掌握程度。</p>
      </details>
    </div>
    <div class="rv-list"></div>`
  const agenda = el('div')
  root.replaceChildren(agenda, box)
  const daily = mountDaily(agenda, { request, onLearn, onMemory, onPractice })
  const find = selector => box.querySelector(selector)
  const refresh = find('[data-review-refresh]'), search = find('input')
  const filters = find('.rv-filters'), list = find('.rv-list'), message = find('[role=status]')
  const alert = find('.rv-error'), help = find('details')

  for (const group of groups) {
    const tab = button('', () => { filter = group.id; render() })
    tab.dataset.reviewFilter = group.id
    tab.innerHTML = `<svg class="ico" aria-hidden="true" viewBox="0 0 24 24"><path d="${group.icon}"/></svg>`
    tab.append(el('span', group.title), el('strong'))
    filters.append(tab)
  }

  function itemCard(item) {
    const { topic, courseId, status, dueAt, intervalDays, delayedChecks } = item
    const known = Object.hasOwn(data.labels, topic)
    const label = known ? data.labels[topic] || topic : topic
    const [, badge, reason] = states[status]
    const card = el('article', '', 'rv-item')
    card.dataset.topic = topic
    card.dataset.status = status
    const info = el('div', '', 'rv-info')
    const heading = el('div', '', 'rv-heading')
    heading.append(el('h3', label), el('span', badge))
    info.append(heading, el('p', reason))
    if (status === 'refresh' || dueAt != null && intervalDays > 0) {
      const schedule = el('div', '', 'rv-schedule')
      if (status === 'refresh') schedule.append('答错时间 ', date(item.timestamp))
      else schedule.append(status === 'due' ? '原定复习 ' : '下次复习 ', date(dueAt),
        el('span', '间隔 ' + intervalDays + ' 天'))
      info.append(schedule)
    }
    const source = el('details', '', 'rv-source')
    source.append(el('summary', '依据 · ' + courseId))
    const record = el('p', '作答时间 ')
    record.append(date(item.timestamp))
    source.append(record, el('p', '题集 ' + item.quizId + ' · 知识点 ' + topic))
    if (delayedChecks != null) source.append(el('p', '间隔验证 ' + delayedChecks + ' 次'))
    info.append(source)
    const actions = el('div', '', 'rv-actions')
    function action(id, label, callback, style = 'plain') {
      const control = button(label, callback, style)
      control.dataset.reviewAction = id
      actions.append(control)
    }
    action('learn', '回课程', () => onLearn(courseId))
    action('memory', '学习记录', () => onMemory(topic, label))
    if (known) action('map', '看图谱', () => onMap(topic))
    action('transfer', '请出新题', () => onTransfer(courseId, topic), status === 'scheduled' ? 'plain' : 'cta')
    card.append(info, actions)
    return card
  }

  function render() {
    const query = search.value.trim().toLowerCase()
    const items = data.items.filter(({ topic, courseId }) => !query ||
      [topic, courseId, Object.hasOwn(data.labels, topic) ? data.labels[topic] || '' : '']
        .some(text => text.toLowerCase().includes(query)))
    const buckets = { all: items, now: [], pending: [], scheduled: [] }
    for (const item of items) buckets[states[item.status][0]].push(item)
    for (const tab of filters.children) {
      const key = tab.dataset.reviewFilter
      tab.setAttribute('aria-pressed', String(key === filter))
      tab.querySelector('strong').textContent = buckets[key].length
    }
    const total = buckets[filter].length
    message.textContent = (query ? '匹配 ' : '显示 ') + total + ' 个知识点'
    list.replaceChildren()
    if (!total) {
      const empty = el('section', '', 'rv-empty')
      if (!data.items.length) {
        empty.append(el('h2', '还没有复习记录'), el('p', '在「Quiz 练习」中提交一份题集，再回到这里刷新。'))
      } else {
        empty.append(el('h2', query ? '没有匹配的知识点' : '这一组暂时没有知识点'),
          button('查看全部', () => {
            search.value = ''
            filter = 'all'
            render()
            search.focus()
          }, 'plain'))
      }
      list.append(empty)
      return
    }
    for (const { id, title } of groups.slice(1)) {
      if (!buckets[id].length || (filter !== 'all' && filter !== id)) continue
      const section = el('section', '', 'rv-group')
      section.dataset.reviewGroup = id
      section.append(el('h2', title))
      const rows = el('div', '', 'rv-rows')
      section.append(rows)
      list.append(section)
      for (const item of buckets[id]) rows.append(itemCard(item))
    }
  }

  async function load() {
    if (!alive || refresh.disabled) return
    refresh.disabled = true
    alert.hidden = true
    box.setAttribute('aria-busy', 'true')
    try {
      const snapshot = request('review_queue', { dailyLimit: daily.limit })
      daily.refresh(snapshot.then(({ plan, labels }) => ({ ...plan, labels })))
      const next = await snapshot
      if (!alive) return
      data = next
      search.disabled = filters.hidden = help.hidden = !data.items.length
      if (!data.items.length) {
        filter = 'all'
        search.value = ''
      }
      render()
    } catch {
      if (!alive) return
      alert.textContent = data ? '刷新失败，仍显示上次读取的记录。请检查本机服务后重试。'
        : '暂时无法读取复习记录。请检查本机服务后点击刷新。'
      alert.hidden = false
      if (!data) message.textContent = ''
    } finally {
      box.removeAttribute('aria-busy')
      refresh.disabled = false
    }
  }

  refresh.onclick = load
  search.disabled = true
  search.oninput = render
  load()
  return () => { alive = false; daily.destroy() }
}
