import { mountGraph } from './graph.js'
import { mountExperiment } from './experiment.js'
import { planPath } from '../src/core/path.js'
import { parseJson } from '../src/parse-json.js'

const byId = id => document.getElementById(id)
const pages = { home: '学习工作台', map: '知识图谱', lab: '实验室', lesson: '课程学习' }
const statuses = { active: '学习中', paused: '已暂停', completed: '已完成', cancelled: '已取消' }
const labels = {
  ask: '提问', explain: '讲解', example: '举例', counterexample: '反例', selfExplain: '自己解释',
  hint: '提示', verify: '迁移验证', skip: '跳过', summarize: '总结', pause: '暂停', resume: '恢复学习',
  prerequisite: '回到先修', respond: '我已回答', finish: '结束课程', cancel: '取消课程', review: '复核',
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
let nodes = example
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

async function request(name, data = {}) {
  const res = await fetch('/api/' + name, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Teacher': location.hash.slice(1) },
    body: JSON.stringify(data),
  })
  const result = await res.json()
  if (!res.ok || result.error) throw new Error(result.error)
  return result
}

async function task(name, data, show, form) {
  if (pending) return
  const target = form?.querySelector('[role=alert]') ?? byId('error')
  const ticket = ++sequence
  const write = name === 'step' || name === 'start'
  pending = write
  message('', target)
  if (write) document.body.setAttribute('aria-busy', 'true')
  try {
    const result = await request(name, data)
    if (ticket === sequence) show(result)
  } catch (error) {
    if (ticket === sequence) {
      message(errors[error.message] ?? '无法连接教学服务，请检查本机服务和访问链接。', target)
      if (name === 'list') byId('courses').replaceChildren()
    }
  } finally {
    if (write) {
      pending = false
      document.body.removeAttribute('aria-busy')
    }
  }
}

function select(page) {
  sequence++
  message('')
  for (const id of Object.keys(pages)) byId(id).hidden = id !== page
  byId('title').textContent = pages[page]
  for (const item of document.querySelectorAll('.rail button')) {
    if (item.dataset.page === (page === 'lesson' ? 'home' : page)) item.setAttribute('aria-current', 'page')
    else item.removeAttribute('aria-current')
  }
  window.scrollTo(0, 0)
}

function navigate(page) {
  if (pending) return
  select(page)
  if (page === 'home') task('list', {}, showCourses)
  if (page === 'map' && !byId('graph-root').childElementCount) drawGraph()
  if (page === 'lab' && !byId('lab').childElementCount) mountExperiment(byId('lab'))
}

function start(topic) {
  if (pending) return
  const form = byId('course-form')
  form.reset()
  message('', form.querySelector('[role=alert]'))
  if (topic) {
    form.elements.goal.value = '理解' + (nodes.find(n => n.id === topic)?.label || topic)
    form.elements.topics.value = topic
    form.elements.courseId.value = topic.replaceAll('.', '-').slice(0, 64)
  }
  byId('start').showModal()
}

function drawGraph() {
  byId('source').textContent = (nodes === example ? '跨课程示例' : '自定义图谱') + ' · ' + nodes.length + ' 个节点'
  byId('graph-root').replaceChildren()
  mountGraph(byId('graph-root'), { nodes, onLearn: start })
}

function openCourse(courseId) {
  task('open', { courseId }, showLesson)
}

function showCourses(courses) {
  const list = byId('courses')
  list.replaceChildren()
  if (!courses.length) {
    list.append(element('p', '还没有课程。新建课程后，你可以在这里接着上次的步骤学习。', 'empty'))
    return
  }
  for (const { courseId, revision, status } of courses) {
    const active = ['paused', 'active'].includes(status)
    const row = button('', () => openCourse(courseId), 'course-link')
    row.append(element('strong', courseId), element('small', '版本 ' + revision),
      element('span', statuses[status]), element('b', active ? '继续学习 →' : '查看 →'))
    list.append(row)
  }
}

function showLesson(s) {
  select('lesson')
  const { courseId, sessionId, revision } = s
  const root = byId('lesson')
  const top = element('div', '', 'desk-row')
  top.append(button('← 我的课程', () => navigate('home')), button('刷新课程', () => openCourse(courseId)))
  const card = element('article', '', 'lesson-card')
  card.append(element('small', [courseId, statuses[s.status], '版本 ' + revision, ...s.topics].join(' · ')),
    element('h2', s.goal))
  if (s.prompt) {
    card.append(element('strong', labels[s.step]))
    if (s.localPrompt) card.append(element('blockquote', s.localPrompt.text))
    card.append(element('p', s.prompt))
  }
  if (s.review) card.append(element('small', '仅记录回答动作。可在本机 CLI 复核，或选择下一个学习步骤。'))
  if (s.actions.includes('respond')) card.append(element('small', '请先在对话中或独立作答。「我已回答」只记录动作，不保存答案或评分。'))
  const actions = element('div', '', 'lesson-actions')
  for (const action of s.actions) {
    const control = button(labels[action], () => {
      if (['finish', 'cancel'].includes(action) && !confirm('确定要' + labels[action] + '吗？此操作不可撤回。')) return
      const args = { courseId, sessionId, revision, action }
      if (action === 'prerequisite') {
        args.knowledgeId = prompt('输入先修知识点 ID，例如 math.gradient')?.trim()
        if (!args.knowledgeId) return
      }
      task('step', args, showLesson)
    }, action === s.next ? 'cta' : 'plain')
    if (action === s.next) actions.prepend(control)
    else actions.append(control)
  }
  card.append(actions)
  root.replaceChildren(top, card)
}

for (const el of document.querySelectorAll('[data-page]')) el.onclick = () => navigate(el.dataset.page)
for (const el of document.querySelectorAll('[data-close]')) el.onclick = () => {
  if (!pending) el.closest('dialog').close()
}
byId('start').oncancel = event => { if (pending) event.preventDefault() }
byId('new').onclick = byId('begin').onclick = () => start()
byId('refresh').onclick = () => navigate('home')
byId('course-form').onsubmit = event => {
  event.preventDefault()
  const form = event.currentTarget
  const args = Object.fromEntries(new FormData(form))
  args.topics = args.topics.trim().split(/[,，\s]+/).filter(Boolean)
  task('start', args, session => {
    byId('start').close()
    showLesson(session)
  }, form)
}

const editor = byId('graph-form')
byId('edit').onclick = () => {
  message('', editor.querySelector('[role=alert]'))
  editor.elements.nodes.value = JSON.stringify(nodes, null, 2)
  byId('editor').showModal()
}
byId('sample').onclick = () => { editor.elements.nodes.value = JSON.stringify(example, null, 2) }
editor.onsubmit = event => {
  event.preventDefault()
  let parsed
  try {
    if (editor.elements.nodes.value.length > 1048576) throw new Error()
    parsed = parseJson(editor.elements.nodes.value)
    planPath(parsed, parsed[0].id)
    if (new Set(parsed.map(n => n.id)).size !== parsed.length) throw new Error()
  } catch {
    message('请提供 1 至 200 个有效节点，ID 不能重复。请参考示例中的字段和格式。', editor.querySelector('[role=alert]'))
    return
  }
  nodes = parsed
  drawGraph()
  byId('editor').close()
}
navigate('home')
