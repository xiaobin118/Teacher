import { mountReflection } from './reflection.js'

const actions = { discuss: '回到已复核的思路，用反例再检查一次。', check: '先独立试一道新题。', example: '对照一个例子，找出判断分叉的位置。',
  near: '换一个情境，试一道新的变式题。', transfer: '试着把方法用到另一个知识点。', retention: '距离上次练习已满七天，可以做一次延迟复测。',
  resolve: '先检查图谱中的循环或缺失依赖。' }
const node = (tag, text, cls) => {
  const el = document.createElement(tag)
  if (text) el.textContent = text
  if (cls) el.className = cls
  return el
}
function button(label, click) {
  const control = node('button', label, 'plain')
  control.type = 'button'
  control.onclick = click
  return control
}
function disclosure(label) {
  const details = node('details', '', 'campus-card unit-disclosure')
  details.append(node('summary', label))
  return details
}
const score = pair => pair.total ? pair.correct + ' / ' + pair.total : '暂无记录'

export function unitGuide(root, { request, courseId, sessionId, unit, editLink, onMap, onCourse }) {
  const owner = { courseId, sessionId }
  const params = { ...owner, unitId: unit.id }
  const panel = node('section', '', 'campus-card unit-advice')
  const history = node('div'), reflection = node('div')
  const routes = disclosure('先修关系与跨课连接')
  const materials = disclosure('资料关联')
  const report = disclosure('课程学习变化')
  root.append(panel)
  root.append(history, reflection, routes, materials, report)
  let generation = 0
  async function advise() {
    const ticket = ++generation
    try {
      const { evidence, decision } = await request('learner_profile', params)
      if (ticket !== generation) return
      const header = node('div', '推荐下一步', 'unit-caption')
      panel.replaceChildren(header, node('strong', actions[decision.action]))
      if (decision.target !== unit.topic) panel.append(node('p', (decision.action === 'transfer' ? '迁移目标 · ' : '先修知识 · ') + decision.target))
      if (evidence) {
        const stats = node('div', '', 'unit-stats')
        for (const [label, value] of [['独立作答', score(evidence.independent)], ['延迟复测', score(evidence.retention)],
          ['迁移应用', score(evidence.transfer)], ['使用帮助', evidence.assisted + ' 次']]) {
          const stat = node('div', label)
          stat.append(node('strong', value))
          stats.append(stat)
        }
        panel.append(stats, node('small', '同知识点跨课统计。延迟和迁移是独立作答的子集。另有 ' + evidence.excluded + ' 条未计入。'))
      } else panel.append(node('small', '还没有独立作答记录。阅读进度不会影响判断。'))
    } catch { panel.textContent = '学习证据暂时无法读取。' }
  }
  advise()
  function showNotes(topic) {
    const target = node('div')
    reflection.replaceChildren(target)
    mountReflection(target, { request, courseId, sessionId, topic, title: topic === unit.topic ? unit.title : topic, onChange: advise })
  }
  showNotes(unit.topic)
  request('reasoning_topics', owner).then(({ topics }) => {
    if (!topics.some(t => t !== unit.topic)) return
    const select = node('select')
    for (const topic of new Set([unit.topic, ...topics])) select.append(new Option(topic === unit.topic ? '当前知识点' : topic, topic))
    select.onchange = () => showNotes(select.value)
    const label = node('label', '本课思路记录')
    label.append(select)
    history.className = 'campus-card unit-history'
    history.append(label)
  }).catch(() => { history.textContent = '无法加载历史知识点。' })

  function onceOpen(element, load) {
    element.ontoggle = async () => {
      if (!element.open) return
      const body = node('div', '正在读取…')
      element.replaceChildren(element.firstChild, body)
      try { await load(body) } catch { body.textContent = '无法打开，请收起后重试。' }
    }
  }
  onceOpen(routes, async body => {
    const result = await request('curriculum_map', params)
    const heading = result.status === 'ok' ? '建议顺序 · ' + result.order.join(' → ')
      : result.status === 'unsafe' ? '存在未解决的先修关系，请核对图谱。' : '图谱尚未关联此 ID。可在上方保存已有知识点 ID。'
    body.replaceChildren(node('p', heading), button('查看全局图谱', () => onMap(unit.topic)))
    for (const match of result.matches) {
      body.append(button(match.courseId + ' · ' + match.unitId + ' · ' + match.topic, () => onCourse(match)))
    }
    if (result.matches.length < result.total) body.append(node('small', '显示前 40 条，共 ' + result.total + ' 条。'))
  })
  onceOpen(report, async body => {
    const r = await request('curriculum_evaluation', owner)
    body.replaceChildren(node('strong', '可比较的知识点 · ' + r.comparable),
      node('p', '由错到对 ' + r.improving + '　两次都对 ' + r.stableHigh + '　两次都错 ' + r.stableLow + '　由对到错 ' + r.regressing),
      node('p', '延迟复测 ' + score(r.retention) + '　迁移应用 ' + score(r.transfer)),
      node('small', '按本课程关联的知识点跨课汇总，比较首次独立练习与最近一次换题族练习。另有 ' + r.excluded + ' 条记录未计入。样本变化无法证明教学因果。'))
  })

  const name = node('input'), url = node('input'), message = node('small')
  message.setAttribute('role', 'status')
  name.placeholder = '资料名称，例如 Lecture 2 讲义'
  name.maxLength = 160
  url.placeholder = 'https://…'
  url.type = 'url'
  url.maxLength = 2048
  for (const el of [name, url]) el.setAttribute('aria-label', el.placeholder)
  const list = node('div')
  const add = button('关联至本单元', () => save('add', { label: name.value.trim(), url: url.value.trim() }))
  const suggest = button('匹配单元', async () => {
    try {
      const { suggestions } = await request('curriculum_suggest', { ...owner, label: name.value })
      message.textContent = suggestions.map(s => s.unitId + ' · ' + s.reason).join(' / ') || '没有明确匹配，请自行选择。'
    } catch { message.textContent = '请先填写名称。' }
  })
  async function save(action, { label, url: address }) {
    try {
      const links = await editLink({ action, label, url: address })
      if (!links) return
      showLinks(links)
      name.value = url.value = ''
      message.textContent = '已更新个人资料链接。'
    } catch { message.textContent = '请检查名称、网址和重复项。若课程已变化，请重新打开。' }
  }
  function showLinks(links) {
    list.replaceChildren(...links.filter(l => l.personal).map(link => button('移除 · ' + link.label, () => save('remove', link))))
  }
  showLinks(unit.links)
  materials.append(node('small', '仅添加链接，不会下载文件。原始课表中的资源保持不变。'), name, url, suggest, add, message, list)
}
