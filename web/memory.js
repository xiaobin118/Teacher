import { percent } from './percent.js'
import { topicEditor } from './memory-editor.js'

const states = {
  empty: ['还没有作答记录', '先独立做一道新题，看看自己会怎么解。'],
  unverified: ['待独立验证', '有作答记录，暂时没有符合统计条件的独立首答。'],
  missed: ['独立首答有误', '回到课程梳理解题思路，再独立试一道新题。'],
  initial: ['已独立答对', '隔一段时间换个情境，再试试能否独立解题。'],
  retained: ['延迟复测答对', '间隔至少 7 天后独立答对了新题。可以尝试跨知识点应用。'],
  lapsed: ['延迟复测有误', '以前独立答对过，后来复测时答错了。可以回到课程检查哪一步卡住了。'],
}
const kinds = {
  practice: '基础练习', near: '同类变式', transfer: '跨知识点迁移', retention: '延迟复测', debug: '读码调试',
}
const excluded = {
  retry: '重做原题', familiar: '见过题目或题族', assisted: '使用过帮助', unknown: '作答方式不明',
  untagged: '缺少题族标记', unlinked: '无法确认先修关系', noBaseline: '缺少此前作答记录', early: '复测间隔不足 7 天',
}
const reviewReasons = {
  refresh: '独立首答有误，建议现在回顾，至少隔一天再独立尝试新题。',
  scheduled: '独立答对后已安排复习。提前答对不会延长当前间隔。',
  due: '已到复习时间。请换一道新题，先独立回想。',
  assisted: '这次使用了帮助，尚需独立验证。',
  unverified: '作答方式不明，暂不安排复习。',
  retry: '重做或已见过的题不能用于延长复习间隔。',
}
const localTime = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
})

function el(tag, text, className) {
  const node = document.createElement(tag)
  if (text != null) node.textContent = text
  if (className) node.className = className
  return node
}

function time(ms) {
  const node = el('time', localTime.format(ms))
  node.dateTime = new Date(ms).toISOString()
  return node
}

function overview(panel, data) {
  const [title, note] = states[data.state]
  panel.className = 'memory-summary'
  panel.replaceChildren(el('h3', title), el('p', note))
  if (data.lastAt != null) {
    const dates = el('dl')
    for (const [name, ms] of [['最近作答', data.lastAt], ['最近独立首答', data.lastIndependentAt], ['复习计划时间', data.dueAt]]) {
      const pair = el('div')
      const value = el('dd')
      value.append(ms == null ? '暂无' : time(ms))
      pair.append(el('dt', name), value)
      dates.append(pair)
    }
    panel.append(dates)
    const { review } = data
    if (review) {
      const reason = el('div', '', 'memory-review')
      const gap = review.intervalDays > 0 ? ' · 当前间隔 ' + review.intervalDays + ' 天' : ''
      const trace = el('small')
      trace.append('课程 ' + review.courseId + ' · 题集 ' + review.quizId + ' · ', time(review.timestamp))
      reason.append(el('strong', '复习依据' + gap), el('p', reviewReasons[review.status]), trace)
      panel.append(reason)
    }
    const { model, referenceReview, misconceptions } = data
    if (model) {
      const estimate = model.evidenceStatus === 'estimated'
        ? (100 * model.masteryEstimate).toFixed(1) + '%' : '证据不足'
      panel.append(el('p', 'BKT 估计 · ' + estimate + '（未校准，仅供参考） · 独立观测 ' + model.independentEvidenceCount + ' 次'))
    }
    if (referenceReview) {
      const next = referenceReview.nextReviewAt
      panel.append(el('small', '原版复习参考 · ' + (next == null ? '先做独立检查' : localTime.format(next))))
    }
    const phases = { suspected: '待辨析', repeated: '重复出现', needs_verification: '待定向验证',
      improving: '已有改善迹象', needs_reassessment: '需要重新评估' }
    for (const row of misconceptions) {
      panel.append(el('p', '可能误区 · ' + row.misconceptionId + ' · ' + phases[row.state] +
        ' · 支持 ' + row.supportingEvidenceCount + ' 次，反证 ' + row.counterevidenceCount + ' 次'))
    }
  }
}

function score(name, { correct, total }) {
  const row = el('div')
  const result = el('dd')
  if (total) result.append(el('b', percent(correct, total)), el('span', correct + ' / ' + total))
  else result.append(el('span', '暂无数据'))
  row.append(el('dt', name), result)
  return row
}

function results(data) {
  const panel = el('section', '', 'memory-results')
  const metrics = el('dl', '', 'memory-metrics')
  metrics.append(score('全部独立首答', data.independent), score('其中 · 延迟复测', data.retention),
    score('其中 · 跨知识点迁移', data.transfer))
  panel.append(el('h3', '独立首答正确率'), metrics)
  if (data.courses.length) {
    const courses = el('dl', '', 'memory-courses')
    for (const row of data.courses) courses.append(score(row.courseId, row))
    panel.append(el('h4', '各课程独立首答'), courses)
  }
  panel.append(el('p', '答对数 / 作答数仅统计符合条件的新题首答。复习时间由复习队列单独安排。'))
  return panel
}

function timeline({ history, omitted, topic }, edit, request) {
  const panel = el('section', '', 'memory-history')
  panel.append(el('h3', '最近作答'))
  const list = el('ol')
  function append({ timestamp, courseId, quizId, number, familyId, kind, correct, corrected }) {
    const item = el('li')
    const counted = Object.hasOwn(kinds, kind)
    const name = counted ? kinds[kind] : '未计入 · ' + (Object.hasOwn(excluded, kind) ? excluded[kind] : '信息不足')
    item.className = counted ? (correct ? 'memory-hit' : 'memory-miss') : 'memory-excluded'
    const source = el('span', courseId, 'memory-source')
    if (quizId) source.append(el('small', '题集 ' + quizId + (number ? ' · 第 ' + number + ' 题' : '')))
    if (familyId) {
      const toggle = el('button', '查看题族')
      toggle.type = 'button'
      toggle.setAttribute('aria-expanded', 'false')
      toggle.onclick = () => {
        const expand = toggle.getAttribute('aria-expanded') !== 'true'
        toggle.setAttribute('aria-expanded', String(expand))
        toggle.textContent = expand ? '题族 · ' + familyId : '查看题族'
      }
      source.append(toggle)
    }
    if (courseId && quizId && Number.isInteger(number) && number > 0) {
      const button = el('button', corrected ? '已纠正 · 修改或恢复' : '纠正知识点')
      button.type = 'button'
      button.dataset.topicEdit = ''
      button.setAttribute('aria-expanded', 'false')
      button.onclick = () => edit(button, { courseId, quizId, number })
      source.append(button)
    }
    item.append(time(timestamp), source, el('span', name), el('b', correct ? '答对' : '答错'))
    list.append(item)
  }
  history.forEach(append)
  panel.append(list)
  if (!omitted) return panel
  const more = el('button', '查看更早作答（剩余 ' + omitted + ' 条）', 'plain')
  more.type = 'button'
  more.dataset.historyMore = ''
  more.onclick = async () => {
    more.disabled = true
    const offset = list.childElementCount
    try {
      const page = await request('topic_history', { topic, offset })
      if (!panel.isConnected) return
      page.history.forEach(append)
      if (!page.omitted) more.remove()
      else more.textContent = '查看更早作答（剩余 ' + page.omitted + ' 条）'
      list.children[offset]?.querySelector('[data-topic-edit]')?.focus()
    } catch {
      more.textContent = '读取失败，重试'
    } finally { more.disabled = false }
  }
  panel.append(more)
  return panel
}

export function openMemory({ request, topic, label, onTransfer, onLearn, onChanged = () => {} }) {
  const opener = document.activeElement
  const dialog = el('dialog', '', 'desk-dialog')
  dialog.id = 'memory'
  dialog.setAttribute('aria-labelledby', 'memory-title')
  dialog.innerHTML = `
    <header>
      <h2 id="memory-title"><small>知识点记录</small><span></span></h2>
      <button type="button" class="plain" data-memory-close>关闭</button>
    </header>
    <div class="memory-body" role="region" aria-label="知识点作答详情" tabindex="0">
      <section role="status"></section>
    </div>
    <footer hidden>
      <label>课程<select data-memory-course></select></label>
      <small hidden>可在下一步选择或新建课程。</small>
      <button type="button" data-memory-learn class="plain">回课程</button>
      <button type="button" data-memory-transfer class="cta">请出新题</button>
    </footer>`
  const find = selector => dialog.querySelector(selector)
  const body = find('.memory-body'), close = find('[data-memory-close]')
  const select = find('select'), learn = find('[data-memory-learn]'), transfer = find('[data-memory-transfer]')
  function actions(courses) {
    select.replaceChildren()
    const empty = courses.length === 0
    find('label').hidden = learn.hidden = empty
    find('footer small').hidden = !empty
    if (courses.length > 1) select.add(new Option('请选择课程', ''))
    for (const { courseId } of courses) select.add(new Option(courseId, courseId))
    select.onchange = () => {
      learn.disabled = !select.value
      transfer.disabled = !empty && !select.value
    }
    select.onchange()
    learn.onclick = () => { dialog.close(); onLearn(select.value) }
    transfer.onclick = () => { dialog.close(); onTransfer(select.value, topic, label) }
    find('footer').hidden = false
  }

  const summary = find('[role=status]')
  async function load(notice = '', next = topic, title = label) {
    topic = next
    label = title
    find('h2 span').textContent = label || topic
    find('h2 small').textContent = '知识点记录' + (label && label !== topic ? ' · ' + topic : '')
    find('footer').hidden = true
    delete dialog.dataset.topic
    delete dialog.dataset.memoryState
    close.focus()
    body.replaceChildren(summary)
    body.scrollTop = 0
    if (notice) {
      const message = el('p', notice)
      message.dataset.topicNotice = ''
      message.setAttribute('role', 'status')
      body.prepend(message)
    }
    summary.textContent = '正在读取作答记录…'
    try {
      const data = await request('topic_memory', { topic })
      if (!dialog.open) return
      overview(summary, data)
      body.append(results(data))
      if (data.history.length) body.append(timeline(data, topicEditor({ el, request, topic, reload: load, changed: onChanged }), request))
      actions(data.courses)
      dialog.dataset.topic = topic
      dialog.dataset.memoryState = data.state
    } catch {
      if (!dialog.open) return
      const error = el('p', '暂时无法读取作答记录，请检查本机服务后重试。')
      error.setAttribute('role', 'alert')
      const retry = el('button', '重试', 'plain')
      retry.type = 'button'
      retry.onclick = () => load(notice)
      body.replaceChildren(error, retry)
    }
  }
  close.onclick = () => dialog.close()
  dialog.onclose = () => {
    dialog.remove()
    if (document.activeElement === document.body && opener?.isConnected) opener.focus()
  }
  document.body.append(dialog)
  dialog.showModal()
  load()
}
