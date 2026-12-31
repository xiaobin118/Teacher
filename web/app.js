import { mountLibrary } from './library.js'
import { mountFlow, mountStyle } from './learning.js'
import { installationProgress } from './learning-launch.js'
import { mountStudio } from './studio.js'
import { mountPersonal } from './personal.js'
import { initGraph } from './graph-library.js'
import { openTransfer } from './transfer.js'
import { mountReview } from './review.js'
import { openMemory } from './memory.js'
import { openRecords } from './records.js'
import { mountQuiz } from './quiz.js'
import { mountDebug } from './debug.js'
import { mountPractice } from './practice.js'
import { mountOutcomes } from './outcomes.js'
import { mountCoach } from './coach.js'
import { mountExperiment } from './experiment.js'
import { mountCampus } from './campus.js'
import { cs336 } from './cs336.js'
import { unitGuide } from './unit-guide.js'

const byId = id => document.getElementById(id)
const demo = document.body.hasAttribute('data-demo')
byId('start-cs336').hidden = !demo
document.querySelector('nav [data-page="debug"]').hidden = !demo
if (demo) document.querySelector('.local-label').textContent = '临时演示 · 退出后清除'
const pages = { collection: '资料库', home: '个人学习空间', studio: '互动课', campus: '课程路线', map: '知识图谱', quiz: '测验练习', lab: '实验室',
  lesson: '课程学习', review: '复习计划', debug: '读码调试', outcomes: '学习成效' }
const statuses = { active: '学习中', paused: '已暂停', completed: '已完成', cancelled: '已取消' }
const labels = {
  ask: '提问', explain: '讲解', example: '举例', counterexample: '反例', selfExplain: '自己解释',
  hint: '提示', verify: '迁移验证', skip: '跳过', summarize: '总结', pause: '暂停', resume: '恢复学习',
  prerequisite: '回到先修', respond: '已作答', finish: '结束课程', cancel: '取消课程', review: '复核',
}
const errors = {
  invalid: '请检查输入内容、ID 格式和长度。', conflict: '课程已存在或被更新，请重新打开课程。',
  not_found: '课程不存在，请刷新列表。', busy: '另一客户端正在写入，请稍后重试。',
  capacity: '存储容量已满，请在本机归档课程。', corrupt: '课程文件无法通过校验，请检查备份。',
  illegal: '当前步骤不支持该操作。', forbidden: '请用服务启动时提供的完整链接重新打开。',
}
const example = [
  ['csapp.bits', '二进制表示'], ['csapp.address', '内存地址', 'csapp.bits'],
  ['os.paging', '分页机制', 'csapp.address'], ['os.tlb', '地址转换缓存', 'os.paging'],
  ['os.vm', '虚拟内存', 'os.paging'], ['csapp.cache', '局部性与缓存', 'csapp.address'],
  ['os.replacement', '页面置换', 'os.vm', 'csapp.cache'],
  ['math.gradient', '梯度'], ['ml.optimization', '梯度下降', 'math.gradient'],
  ['ml.loss', '损失函数'], ['dl.training', '神经网络训练', 'ml.optimization', 'ml.loss'],
].map(([id, label, ...prerequisites]) => ({ id, label, prerequisites }))
const graph = initGraph({ request, onLearn: start, example: demo ? example : null, onTransfer: transfer, onMemory: memory })

function memory(topic, label) {
  if (pending) return
  sequence++ // A delayed course-open response must not replace the modal's page.
  openMemory({ request, topic, label, onLearn: openCourse,
    onTransfer: (id, target, name) => transfer(target, name, false, id),
    onChanged() {
      if (activePage === 'review') {
        const refresh = byId('review').querySelector('[data-review-refresh]')
        if (refresh && !refresh.disabled) refresh.click()
        else navigate('review')
      }
    },
  })
}

function transfer(topic, label, reference, courseId = course?.courseId, preferred) {
  if (pending) return
  sequence++
  openTransfer({ request, topic, label, reference, courseId, preferred, onStart: start,
    onQuiz(filter) {
      select('quiz')
      releaseQuiz?.()
      quizSession = filter
      releaseQuiz = mountQuiz(byId('quiz-decks'), { request, demo, course: { courseId: filter }, onLearn: openCourse, onReady: openGenerated })
    },
  })
}
let course = null, releaseCoach, releaseQuiz, releaseLab, releaseReview, releaseCampus
let labSession, quizSession, releaseOutcomes
let sequence = 0
let pending = false

function element(tag, text, className) {
  const el = document.createElement(tag)
  el.textContent = text
  if (className) el.className = className
  return el
}

function button(text, run, variant = 'plain') {
  const el = element('button', text, variant)
  el.onclick = run
  return el
}

function message(text, target = byId('error')) {
  target.hidden = !text
  target.textContent = text
}

async function request(name, data = {}, signal) {
  const res = await fetch('/api/' + name, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Teacher': location.hash.slice(1).split('/')[0] },
    body: JSON.stringify(data), signal,
  })
  const result = await res.json()
  if (!res.ok || result.error) throw new Error(result.error)
  return result
}

async function task(name, data, show, form) {
  if (pending) return
  const target = form?.querySelector('[role=alert]') ?? byId('error')
  const ticket = ++sequence
  const write = name === 'start'
  pending = write
  message('', target)
  if (write) document.body.setAttribute('aria-busy', 'true')
  try {
    const result = await request(name, data)
    if (ticket === sequence) show(result)
  } catch (error) {
    if (ticket === sequence) {
      message(errors[error.message] ?? '无法连接教学服务，请检查本机服务和访问链接。', target)
      if (name === 'dashboard') {
        target.append(' ', button('重新读取课程', () => navigate('home')))
      }
    }
  } finally {
    if (write) {
      pending = false
      document.body.removeAttribute('aria-busy')
    }
  }
}

// Keep both editors mounted so switching question types preserves unsent answers.
const quizModes = byId('quiz-modes')
function showQuizMode(mode) {
  for (const control of quizModes.children) {
    const panel = byId(control.getAttribute('aria-controls'))
    panel.hidden = panel.id !== mode
    control.setAttribute('aria-pressed', String(!panel.hidden))
  }
  const practice = byId('practice')
  if (!practice.hidden && !practice.childElementCount) mountPractice(practice)
}
for (const control of quizModes.children) {
  control.onclick = () => showQuizMode(control.getAttribute('aria-controls'))
}

let releaseLibrary, releaseStudio, lessonFlow, homeFlow
function select(page) {
  if (activePage === 'studio' && page !== 'studio' && location.hash.includes('/ui/')) {
    history.replaceState(null, '', location.hash.split('/')[0])
  }
  lessonFlow?.dispose()
  lessonFlow = null
  releaseLibrary?.()
  releaseLibrary = null
  releaseStudio?.()
  releaseStudio = null
  releaseCampus?.()
  releaseCampus = null
  releaseReview?.()
  releaseReview = null
  releaseOutcomes?.()
  releaseOutcomes = null
  sequence++
  releaseCoach?.()
  releaseCoach = null
  const previous = activePage
  activePage = page
  releasePersonal?.()
  releasePersonal = null
  if (compact.matches || page === 'campus') toggleRail(false)
  else if (previous === 'campus') toggleRail(desktopRail)
  message('')
  for (const id of Object.keys(pages)) byId(id).hidden = id !== page
  quizModes.hidden = !demo || page !== 'quiz'
  if (demo && (page === 'quiz' || previous === 'quiz')) showQuizMode('quiz-decks')
  byId('title').textContent = pages[page]
  for (const item of document.querySelectorAll('.rail button')) {
    if (item.dataset.page === (['lesson', 'campus'].includes(page) ? 'home' : page)) item.setAttribute('aria-current', 'page')
    else item.removeAttribute('aria-current')
  }
  byId('crumb').textContent = page === 'home' ? '工作台' : pages[page]
  if (page !== previous) {
    byId('title').focus({ preventScroll: true })
    window.scrollTo(0, 0)
  }
}

function navigate(page, target) {
  if (pending) return
  select(page)
  if (page === 'collection') releaseLibrary = mountLibrary(byId('collection'), { request, course, initial: target, onReady: openGenerated })
  if (page === 'studio') releaseStudio = mountStudio(byId('studio'), { request, target, course, demo })
  if (page === 'campus') openCampus(course)
  if (page === 'home') {
    if (!demo) {
      if (homeFlow) homeFlow.refresh()
      else homeFlow = mountFlow(byId('learning-home'), { request, surface: 'home', onReady: openGenerated, onComplete: refreshHome })
    }
    task('dashboard', {}, showCourses)
  }
  if (page === 'map') graph.show()
  if (page === 'outcomes') releaseOutcomes = mountOutcomes(byId('outcomes'), { request })
  if (page === 'review') releaseReview = mountReview(byId('review'), {
    request, onLearn: (courseId, topic, label) => task('open', { courseId }, lesson =>
      showLesson(lesson, topic ? { topic, label } : undefined)), onMemory: memory,
    onMap(id) { select('map'); graph.show(id) },
    onTransfer: (courseId, topic) => transfer(topic, topic, false, courseId),
    onPractice: (id, topic, label, kind) => transfer(topic, label, false, id, kind),
  })
  const props = { request, course, onLearn: openCourse, demo }
  // Keep the in-memory trace and draft across tab switches.
  if (demo && page === 'debug' && !byId('debug').childElementCount) mountDebug(byId('debug'), {
    request, demo, get course() { return course },
    onTransfer: (id, topic, description) => transfer(topic, description, true, id, 'debug'),
  })
  if (page === 'lab' && (!releaseLab || course?.sessionId !== labSession)) {
    releaseLab?.()
    labSession = course?.sessionId
    releaseLab = mountExperiment(byId('lab'), props)
  } else if (page === 'lab') {
    byId('lab').querySelector('[data-refresh]')?.click()
  }
  if (page === 'quiz' && (target?.quizId || !releaseQuiz || course?.sessionId !== quizSession)) {
    releaseQuiz?.()
    quizSession = course?.sessionId
    releaseQuiz = mountQuiz(byId('quiz-decks'), { ...props, initialQuiz: target?.quizId, onReady: openGenerated })
  } else if (page === 'quiz') {
    byId('quiz').querySelector('[data-refresh-list]')?.click()
  }
}

function start(topic, label, reference = false, example = false) {
  if (pending) return
  const form = byId('course-form')
  form.reset()
  byId('course-options').open = Boolean(topic || example)
  form.toggleAttribute('data-example', example)
  const warning = byId('topic-warning')
  warning.hidden = !reference
  warning.textContent = reference ? '示例 ID 为 ' + topic + '。默认不关联个人图谱。确认含义一致后，可在下方填写对应的个人知识点 ID。' : ''
  message('', form.querySelector('[role=alert]'))
  if (example) {
    const ids = new Set(library.map(c => c.courseId))
    let id = 'cs336'
    for (let n = 2; ids.has(id); n++) id = 'cs336-' + n
    form.elements.goal.value = cs336.title
    form.elements.courseId.value = id
    warning.hidden = false
    warning.textContent = '新建课程后可预览 Teacher 编写的 19 节中文导读。核对目录后再确认导入。'
  } else if (topic) {
    form.elements.goal.value = '理解' + (label || topic).slice(0, 238)
    form.elements.topics.value = reference ? '' : topic
    form.elements.courseId.value = topic.replaceAll('.', '-').slice(0, 64)
  }
  byId('start').showModal()
}

function openCourse(courseId) {
  task('open', { courseId }, showLesson)
}

const stages = ['ask', 'explain', 'verify', 'summarize']
let library = [], filter = 'all'
const search = byId('query')
const recent = byId('recent')
const begin = byId('begin')
const dateFormat = new Intl.DateTimeFormat('zh-CN', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })

async function showPlan() {
  const panel = byId('today')
  panel.hidden = true
  const ticket = sequence
  if (!library.length) return
  try {
    const { items, labels, plan } = await request('review_queue', { dailyLimit: 1 })
    if (ticket !== sequence || !items.length) return
    const first = plan.items[0] ?? items[0]
    const topic = Object.hasOwn(labels, first.topic) ? labels[first.topic] : first.topic
    panel.querySelector('strong').textContent = plan.items.length ? '今日可复习 ' + (plan.remaining + 1) + ' 个知识点'
      : '下次复习 · ' + dateFormat.format(first.dueAt)
    panel.querySelector('p').textContent = topic + '  /  ' + first.courseId + '  ·  ' +
      ({ revisit: '先回顾错因，满一天后再验证。', near: '换个情境独立练习。', independent: '试一道独立新题。',
        retention: '试试七天延迟复测。' }[first.kind] ?? '等到复习时间再练习。')
    panel.hidden = false
  } catch { /* A review file error must not prevent opening a course. */ }
}

let releasePersonal
function showCourses(courses) {
  library = courses.sort((a, b) => b.updatedAt - a.updatedAt)
  const first = !demo && !library.length
  byId('library').hidden = false
  byId('welcome').hidden = demo
  byId('personal').hidden = demo
  document.querySelector('.features').hidden = first
  search.parentElement.hidden = first
  releasePersonal?.()
  if (!demo) releasePersonal = mountPersonal(byId('personal'), {
    courses: library, call: request,
    onOpen(session, location) {
      if (location.edition) return navigate('collection', location.edition)
      if (location.interactive) return navigate('studio', { courseId: session.courseId, fileId: location.fileId })
      course = session
      select('campus')
      openCampus(session, location.unitId, false, location)
    },
  })
  const ongoing = library.filter(c => ['active', 'paused'].includes(c.status))
  const latest = ongoing[0]
  byId('kicker').textContent = latest ? '上次学到「' + labels[latest.step] + '」' : '开启新课程'
  byId('headline').textContent = latest?.goal ?? '今天，想弄懂什么？'
  byId('subtitle').textContent = latest
    ? '上次学习 ' + dateFormat.format(latest.updatedAt)
    : '从一个问题出发，用自己的话讲清楚。'
  begin.querySelector('span').textContent = latest ? '继续学习' : library.length ? '开始新课程' : '开设第一门课'
  begin.onclick = () => latest ? openCourse(latest.courseId) : start()
  const reader = byId('open-reader')
  reader.hidden = !latest
  reader.onclick = latest ? () => task('open', { courseId: latest.courseId }, session => {
    course = session
    navigate('campus')
  }) : null
  recent.hidden = !ongoing.length
  recent.querySelector('div').replaceChildren(...ongoing.slice(0, 5).map(c => {
    const link = button('', () => openCourse(c.courseId), 'recent-link')
    link.append(element('span', c.goal))
    link.title = c.goal + ' · ' + c.courseId
    return link
  }))
  byId('total').textContent = courses.length
  showPlan()
  renderLibrary()
}

function renderLibrary() {
  const list = byId('courses')
  const filters = byId('filters')
  if (!library.length) {
    filters.hidden = true
    if (!demo) {
      list.replaceChildren(element('p', '收藏的资料可在资料库查看。导入课程资料或新建课程后，课程会显示在这里。', 'personal-status'))
      return
    }
    const empty = element('div', '', 'empty')
    empty.append(element('strong', '还没有课程'), element('p', '新建课程，或从知识图谱选择一个起点。'),
      button('从图谱选课 →', () => navigate('map'), 'text-action'))
    list.replaceChildren(empty)
    return
  }
  const options = { all: '全部', ...statuses }
  filters.hidden = false
  const query = search.value.trim().toLowerCase()
  const matching = library.filter(c => (c.goal + ' ' + c.courseId).toLowerCase().includes(query))
  const rows = key => matching.filter(c => key === 'all' || c.status === key)
  if (!filters.childElementCount) {
    for (const key of Object.keys(options)) {
      const tab = button(options[key], () => { filter = key; renderLibrary() }, 'tab')
      tab.dataset.filter = key
      filters.append(tab)
    }
  }
  for (const tab of filters.children) {
    const key = tab.dataset.filter
    tab.setAttribute('aria-pressed', String(filter === key))
    tab.textContent = options[key] + '  ' + rows(key).length
  }
  list.replaceChildren()
  for (const { courseId, goal, updatedAt, visited, step, status } of rows(filter)) {
    const card = button('', () => openCourse(courseId), 'course-link')
    const top = element('span', '', 'meta')
    top.append(element('strong', goal), element('small', courseId))
    const meter = element('span', '', 'milestones')
    meter.setAttribute('aria-label', '已访问 ' + visited.length + ' 个主要环节，共 4 个')
    for (const stage of stages) {
      const mark = element('span', labels[stage], visited.includes(stage) ? 'visited' : '')
      mark.title = visited.includes(stage) ? '已访问' : '未访问'
      meter.append(mark)
    }
    const foot = element('span', '', 'meta')
    foot.append(element('span', statuses[status], 'badge ' + status), element('small', dateFormat.format(updatedAt)))
    card.append(top, meter, foot, element('b', labels[step] + ' ›'))
    list.append(card)
  }
  if (!list.childElementCount) list.append(element('p', '没有匹配的课程，试试其他关键词或筛选条件。', 'empty'))
}
search.oninput = renderLibrary

function openCampus(session, initialUnit, showExample = false, location = {}) {
  releaseCampus?.()
  let { courseId, sessionId } = session
  const root = element('div')
  byId('campus').replaceChildren(root)
  byId('back-label').textContent = courseId ? '返回课堂' : '返回工作台'
  byId('campus-back').onclick = () => courseId ? openCourse(courseId) : navigate('home')
  releaseCampus = mountCampus({ root, call: request, courseId, sessionId, initialUnit, showExample, demo, language: 'zh',
    location, newCourseId,
    onCreated(created) {
      course = created
      courseId = created.courseId
      sessionId = created.sessionId
      byId('back-label').textContent = '返回课堂'
    },
    onNavigate: navigate,
    onSwitch(id) {
      task('open', { courseId: id }, next => {
        course = next
        openCampus(next)
      })
    },
    onStudy(unit) {
      task('open', { courseId }, lesson => {
        if (sessionId !== lesson.sessionId) return message(errors.conflict)
        showLesson(lesson, { topic: unit.topic, label: unit.title, unit })
      })
    },
    onSelect(unit, container, editLink) {
      unitGuide(container, { request, courseId, sessionId, unit, editLink,
        onMap(id) { select('map'); graph.show(id) },
        onCourse(match) {
          task('open', { courseId: match.courseId }, next => {
            course = next
            openCampus(next, match.unitId)
            window.scrollTo(0, 0)
          })
        },
      })
    },
  })
}

function showLesson(s, revisit) {
  select('lesson')
  course = s
  const { courseId, revision } = s
  const root = byId('lesson')
  const top = element('div', '', 'desk-row')
  top.append(button('← 我的课程', () => navigate('home')), button('刷新课程', () => openCourse(courseId)))
  const campus = button('课程路线与教材', () => navigate('campus'), 'cta')
  campus.dataset.page = 'campus'
  top.insertBefore(campus, top.lastChild)
  top.insertBefore(button('资料库', () => navigate('collection'), 'plain'), top.lastChild)
  top.insertBefore(button('互动课', () => navigate('studio'), 'plain'), top.lastChild)
  const card = element('article', '', 'lesson-card')
  card.tabIndex = -1
  card.setAttribute('aria-label', labels[s.step])
  card.append(element('small', [courseId, statuses[s.status], '版本 ' + revision, ...s.topics].join(' · ')),
    element('h2', s.goal))
  if (revisit?.unit) {
    const { unit } = revisit
    const note = element('section', '', 'daily-revisit')
    note.append(element('strong', unit.title), element('p', unit.objective),
      button('知识点记录', () => memory(unit.topic, unit.title)), button('返回课程路线', () => navigate('campus')))
    card.append(note)
  } else if (revisit) {
    const { topic, label } = revisit
    const note = element('section', '', 'daily-revisit')
    note.append(element('strong', '今日回顾 · ' + label),
      element('p', '先不看答案。上次用了哪条规则？改变哪个条件会让原来的判断失效？请举一个反例。'),
      button('核对学习记录', () => memory(topic, label)),
      button('返回今日计划', () => navigate('review')))
    card.append(note)
  }
  const progress = element('div', '', 'host-progress')
  progress.setAttribute('role', 'status')
  progress.append(element('strong', '当前环节 · ' + labels[s.step]),
    element('small', '在 Codex 中作答后同步进度。生成材料不会自动推进课程。'))
  if (!demo) {
    const launch = element('div')
    card.append(launch)
    lessonFlow = mountFlow(launch, { request, courseId, surface: 'course', onReady: openGenerated })
  }
  card.append(progress)
  root.replaceChildren(top, card)
  releaseCoach = mountCoach(card, { request, course, navigate, onLearn: openCourse, labels,
    onMap(id) { select('map'); graph.show(id) } })
  card.focus({ preventScroll: true })
  if (card.getBoundingClientRect().top < 0) card.scrollIntoView({ block: 'start' })
}

for (const el of document.querySelectorAll('[data-page]')) el.onclick = () => navigate(el.dataset.page)
for (const el of document.querySelectorAll('[data-close]')) el.onclick = () => {
  if (!pending) el.closest('dialog').close()
}
byId('start').oncancel = event => { if (pending) event.preventDefault() }
byId('new').onclick = begin.onclick = () => start()
byId('start-cs336').onclick = () => start(null, null, false, true)
byId('refresh').onclick = () => navigate('home')
const newCourseId = () => 'course-' + crypto.randomUUID().slice(0, 8)
byId('collect-source').onclick = () => navigate('collection', { create: true })
byId('first-import').onclick = () => {
  select('campus')
  openCampus({})
}
function openGenerated(result) {
  if (result.open === 'exam') return navigate('collection', { examTopic: result.topic, courseId: result.courseId })
  if (result.open === 'map') return navigate('map')
  if (result.open === 'review') return navigate('review')
  task('open', { courseId: result.courseId }, session => {
    course = session
    if (result.open === 'route') navigate('collection', { routeCourseId: result.courseId })
    else if (result.open === 'source') navigate('collection', result.source)
    else if (result.open === 'quiz') navigate('quiz', result)
    else if (result.open === 'interactive') navigate('studio', result)
    else showLesson(session)
  })
}
if (demo) {
  byId('manage-records').remove()
} else {
  mountStyle(byId('learning-style'), { request })
  byId('manage-records').onclick = () => openRecords({ request, onCleared() {
    if (activePage !== 'home') return
    homeFlow?.refresh()
    task('dashboard', {}, showCourses)
  } })
}
byId('course-form').onsubmit = event => {
  event.preventDefault()
  const form = event.currentTarget
  const args = Object.fromEntries(new FormData(form))
  if (!args.courseId) args.courseId = newCourseId()
  args.topics = args.topics.trim().split(/[,，\s]+/).filter(Boolean)
  task('start', args, session => {
    byId('start').close()
    if (form.hasAttribute('data-example')) {
      course = session
      select('campus')
      openCampus(session, undefined, true)
    } else showLesson(session)
  }, form)
}

const compact = matchMedia('(max-width: 930px)')
const rail = byId('sidebar'), menu = byId('menu'), grip = byId('resize')
let activePage = 'home', desktopRail = true
const drawer = () => compact.matches || activePage === 'campus'
function toggleRail(open) {
  const modal = drawer() && open
  if (!drawer()) desktopRail = open
  document.body.classList.toggle('rail-drawer', drawer())
  document.body.classList.toggle('rail-open', open)
  rail.inert = !open
  document.querySelector('main').inert = modal
  byId('shade').hidden = !modal
  menu.setAttribute('aria-expanded', String(open))
  if (modal) byId('dismiss').focus()
  else if (!open && rail.contains(document.activeElement)) menu.focus()
}
menu.onclick = () => toggleRail(rail.inert)
byId('dismiss').onclick = byId('shade').onclick = () => { toggleRail(false); menu.focus() }
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !byId('shade').hidden) byId('dismiss').click()
})
function resizeRail(width) {
  const value = Math.round(Math.max(192, Math.min(width, 300)))
  document.body.style.setProperty('--rail', value + 'px')
  grip.setAttribute('aria-valuenow', value)
}
grip.onpointerdown = e => grip.setPointerCapture(e.pointerId)
grip.onpointermove = e => { if (grip.hasPointerCapture(e.pointerId)) resizeRail(e.clientX) }
grip.ondblclick = () => resizeRail(216)
grip.onkeydown = e => {
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    e.preventDefault()
    resizeRail(Number(grip.getAttribute('aria-valuenow')) + (e.key === 'ArrowLeft' ? -8 : 8))
  }
}
compact.onchange = () => {
  if (activePage !== 'campus') toggleRail(!compact.matches && desktopRail)
}
// A same-connection change counter keeps a visible, side-by-side lesson
// current without polling student data or replacing drafts or quiz answers.
if (!demo) {
  let revision = 0
  const installation = installationProgress()
  byId('title').after(installation.panel)
  async function watchHost() {
    try {
      if (!document.hidden && ['home', 'lesson'].includes(activePage) && !pending && !document.querySelector('dialog[open]')) {
        const change = await request('learning_sync')
        installation.update(change.installation)
        if (change.revision == null && !change.installation) return
        // Progress can update during typing, but replacing the lesson must wait.
        if (change.revision != null && revision !== change.revision && !pending &&
            !document.querySelector('dialog[open]') && !document.activeElement?.matches('input, textarea, select, [contenteditable]')) {
          if (activePage === 'home') {
            homeFlow?.refresh()
            refreshHome()
          } else if (activePage === 'lesson') lessonFlow?.refresh()
          revision = change.revision
        }
      }
    } catch { /* Retain the last lesson across a transient connection failure. */ }
    setTimeout(watchHost, 2500)
  }
  setTimeout(watchHost, 2500)
}
// Codex may have added materials since this tab last had focus.
window.addEventListener('focus', () => {
  if (activePage === 'home') homeFlow?.refresh()
  refreshHome()
})
async function refreshHome() {
  if (activePage !== 'home' || pending || document.querySelector('dialog[open]')) return
  const ticket = sequence
  try {
    const rows = await request('dashboard')
    if (sequence !== ticket || activePage !== 'home' || byId('personal-query')?.value) return
    if (rows.length !== library.length || rows.some(row => !library.some(old =>
      old.courseId === row.courseId && old.revision === row.revision))) showCourses(rows)
  } catch { /* Keep the current view available offline. */ }
}
toggleRail(!compact.matches)
function followActivity() {
  const [, route, courseId, fileId] = location.hash.split('/')
  if (route === 'ui' && courseId && fileId) navigate('studio', { courseId, fileId })
  else navigate('home')
}
window.addEventListener('hashchange', followActivity)
followActivity()
