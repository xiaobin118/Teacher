import { mountLaunch } from './learning.js'

const messages = {
  invalid: '请核对单元、先修和原文行号。每个单元需引用 1 至 6 处有效原文。',
  conflict: '课程或路线已更新。修改还在，请核对后重新读取。',
  busy: '已有任务正在运行，请稍后再试。', capacity: '资料过多，请缩小范围。',
  not_found: '课程或原文已变化，请刷新资料库并核对关联版本。',
}
function el(tag, text, cls) {
  const node = document.createElement(tag)
  node.textContent = text ?? ''
  if (cls) node.className = cls
  return node
}
function button(text, click, cls = 'plain') {
  const node = el('button', text, cls)
  node.type = 'button'
  node.onclick = click
  return node
}
function payload({ id, title, objective, check, prerequisites, sources }) {
  return { id, title: title.trim(), objective: objective.trim(), check: check.trim(), prerequisites,
    sources: sources.map(({ id, digest, startLine, endLine }) => ({ id, digest, startLine, endLine })) }
}
const same = (a, b) => a.id === b.id && a.digest === b.digest

export function mountRoute(root, { request, selectCourse, openSource, onReady }) {
  root.innerHTML = `
    <summary>学习路线 <small id="route-brief">按课程整理多份资料</small></summary>
    <div class="lib-row"><strong id="route-heading"></strong>
      <button id="route-choose" class="plain">选择课程 ↑</button>
      <button id="route-reload" class="plain">重新读取</button>
    </div>
    <div id="route-generate">
      <small id="route-scope"></small>
      <div class="lib-row">
        <button class="cta" id="route-start">使用 Codex 生成学习路线</button>
        <button class="plain" id="route-stop" hidden>停止生成</button>
        <button class="plain" id="route-retry" hidden>重新查询进度</button>
      </div>
      <small>点击生成后，本机 Codex CLI 会向默认服务发送课程目标、所选资料的标题与摘录、汇总学习记录，可能消耗额度。不会发送个人笔记。</small>
    </div>
    <div role="status" id="route-status"></div>
    <div id="route-units"></div>
    <div class="lib-row" id="route-actions" hidden>
      <button class="cta" id="route-save">保存路线</button><small></small>
    </div>`
  const get = id => root.querySelector('#route-' + id)
  const status = get('status'), list = get('units'), start = get('start'), save = get('save')
  const stop = get('stop'), retry = get('retry')
  const drafts = new Map()
  let scope, route, dirty = false, editing, busy = false, ticket = 0, job, disposed = false
  let releaseLesson
  get('choose').onclick = selectCourse
  function controls() {
    const { courseId, sources, hasNote, courses } = scope
    const selected = courses.find(c => c.courseId === courseId)
    const units = route?.units ?? []
    const n = units.length
    get('brief').textContent = n ? n + ' 个单元' + (dirty ? ' · 未保存' : '') :
      courseId ? '勾选课程资料，用 Codex 规划' : '先选课程，再勾选资料'
    get('heading').textContent = selected?.goal ?? (courses.length ?
      '在上方课程筛选中选择一门课，再勾选关联资料。' : '先新建课程，再将资料关联到这门课。')
    get('choose').hidden = !!selected || !courses.length
    get('reload').hidden = !selected
    get('reload').disabled = busy
    get('generate').hidden = !route || !!n
    get('scope').textContent = hasNote ? '请先取消勾选笔记。' : sources.length > 20 ? '最多选择 20 份资料。' :
      sources.length ? '已选 ' + sources.length + ' 份课程关联版本。' : '请在列表中勾选 1 至 20 份资料。没有资料时，先在「全部资料」中打开资料并关联课程。'
    start.disabled = busy || !sources.length || sources.length > 20 || hasNote
    stop.hidden = !job
    get('actions').hidden = !n
    get('actions').querySelector('small').textContent = dirty ? '更改尚未保存，离开资料库前请保存。' : '已保存到本机 · 版本 ' + (route?.revision ?? 0)
    save.disabled = !dirty || busy
    list.inert = busy
  }
  function mark() {
    dirty = true
    drafts.set(route.courseId, route)
    status.textContent = ''
    controls()
    for (const button of list.querySelectorAll('[data-study-unit]')) button.disabled = true
  }
  function clearJob() {
    ticket++
    if (job) {
      clearTimeout(job.timer)
      request('route_cancel', { id: job.id }).catch(() => {})
      job = null
    }
    retry.hidden = true
    busy = false
  }
  function show(data, message = '') {
    const draft = drafts.get(data.courseId)
    dirty = draft?.sessionId === data.sessionId
    route = dirty ? draft : data
    if (dirty) {
      // Preserve manual fields while rechecking availability on a refreshed
      // course. A stale edition must not silently follow a changed pin.
      const current = data.units.flatMap(unit => unit.sources)
      for (const unit of route.units) {
        for (const ref of unit.sources) {
          const saved = current.find(source => same(source, ref))
          if (saved) Object.assign(ref, { available: saved.available, title: saved.title, newer: saved.newer })
        }
        unit.affected = unit.sources.some(ref => !ref.available || ref.newer)
      }
    }
    status.textContent = dirty && draft.revision !== data.revision ? messages.conflict : message
    editing = null
    render()
  }
  async function load(discard = false) {
    const { courseId } = scope
    if (!courseId || busy || disposed) return
    if (discard && dirty && !confirm('重新读取会放弃这门课尚未保存的路线修改。继续吗？')) return
    const seq = ++ticket
    busy = true
    controls()
    status.textContent = '正在读取学习路线…'
    try {
      const data = await request('route_open', { courseId })
      if (seq !== ticket) return
      if (discard) drafts.delete(courseId)
      show(data)
    } catch (error) {
      if (seq === ticket) status.textContent = messages[error.message] || '暂时无法读取学习路线。'
    } finally {
      if (seq === ticket) { busy = false; controls() }
    }
  }
  function setScope(next) {
    const old = scope
    scope = next
    const changed = next.courseId !== old?.courseId
    const selection = JSON.stringify(next.sources) !== JSON.stringify(old?.sources)
    if (changed) {
      clearJob()
      releaseLesson?.()
      route = null
      dirty = false
      status.textContent = ''
      list.replaceChildren()
    } else if (selection && busy && !route?.units.length && route) {
      clearJob()
      status.textContent = '选择已变化，请核对后再生成。'
    }
    controls()
    if (root.open && (changed || old?.items !== next.items)) load()
  }
  root.ontoggle = () => { if (root.open && scope && !releaseLesson) load() }
  get('reload').onclick = () => load(true)

  function finish(message) {
    job = null
    busy = false
    retry.hidden = true
    status.textContent = message
    controls()
  }
  async function poll(cancel = false) {
    if (!job) return
    const task = job, seq = ++task.read
    clearTimeout(task.timer)
    retry.hidden = true
    stop.disabled = cancel
    try {
      const result = await request(cancel ? 'route_cancel' : 'route_status', { id: task.id })
      if (task !== job || seq !== task.read) return
      if (result.status === 'running') {
        stop.disabled = false
        task.timer = setTimeout(poll, 1500)
      } else if (result.status === 'completed') {
        finish('')
        show(result.route, '已保存。请核对每个单元的先修与原文。')
      } else finish(result.message || '未能生成，请稍后重试。')
    } catch {
      if (task !== job || seq !== task.read) return
      retry.hidden = stop.disabled = false
      status.textContent = '无法确认进度，任务可能仍在运行。'
    }
  }
  stop.onclick = () => poll(true)
  retry.onclick = () => poll()
  start.onclick = async () => {
    if (busy || !route || route.units.length || start.disabled) return
    const seq = ++ticket
    busy = true
    controls()
    status.textContent = '正在分析勾选的资料…'
    try {
      const { courseId, sessionId } = route
      const { id } = await request('route_start', { courseId, sessionId, sources: scope.sources, consent: true })
      if (seq !== ticket) {
        request('route_cancel', { id }).catch(() => {})
        return
      }
      job = { id, read: 0 }
      controls()
      poll()
    } catch (error) {
      if (seq === ticket) finish(messages[error.message] || '未能启动，请检查本机 Codex 服务。')
    }
  }

  save.onclick = async () => {
    if (busy || !dirty) return
    const { courseId, sessionId, revision, units } = route
    if (!units.every(u => u.title.trim() && u.objective.trim() && u.check.trim() && u.sources.length)) {
      status.textContent = '每个单元都需要标题、目标、验证方式和原文。'
      return
    }
    const seq = ++ticket
    busy = true
    controls()
    status.textContent = '正在保存…'
    try {
      const result = await request('route_save', { courseId, sessionId, revision, units: units.map(payload) })
      if (seq !== ticket) return
      drafts.delete(courseId)
      show(result, '已保存学习路线。')
    } catch (error) {
      if (seq === ticket) status.textContent = messages[error.message] || '保存失败，修改仍在本页。'
    } finally { if (seq === ticket) { busy = false; controls() } }
  }

  function render() {
    releaseLesson?.()
    releaseLesson = null
    controls()
    list.replaceChildren()
    const { units } = route
    for (const [i, unit] of units.entries()) {
      const card = el('section', '', 'route-unit')
      card.dataset.unit = unit.id
      const top = el('div', '', 'lib-row')
      const edit = button(editing === unit ? '完成编辑' : '编辑', () => {
        editing = editing === unit ? null : unit
        render()
      })
      edit.dataset.editUnit = ''
      top.append(el('strong', (i + 1) + ' · ' + unit.title))
      if (unit.affected) {
        card.dataset.affected = ''
        top.append(el('small', '来源待核对'))
      }
      const study = button('学习本节', () => {
        if (study.getAttribute('aria-expanded') === 'true') {
          releaseLesson?.()
          return
        }
        releaseLesson?.()
        const container = el('div', '', 'route-lesson')
        card.append(container)
        study.setAttribute('aria-expanded', 'true')
        const { courseId, sessionId, revision } = route
        const dispose = mountLaunch(container, { request, courseId, routeUnit: { id: unit.id, revision, sessionId }, onReady })
        releaseLesson = () => {
          dispose()
          container.remove()
          study.setAttribute('aria-expanded', 'false')
          releaseLesson = null
        }
        container.scrollIntoView({ block: 'nearest' })
      })
      study.dataset.studyUnit = ''
      study.setAttribute('aria-expanded', 'false')
      study.disabled = dirty || unit.sources.some(ref => !ref.available)
      top.append(edit, study)
      card.append(top)
      if (editing === unit) editor(card, unit, i)
      else {
        const parents = unit.prerequisites.map(id => units.find(u => u.id === id)?.title)
        card.append(el('small', parents.length ? '先修 · ' + parents.join('、') : '无需先修'),
          el('p', unit.objective), el('p', '独立验证 · ' + unit.check))
      }
      const refs = el('div', '', 'route-refs')
      for (const ref of unit.sources) {
        const range = ref.startLine + (ref.endLine !== ref.startLine ? '–' + ref.endLine : '')
        const text = (ref.title || '资料') + ' · 第 ' + range + ' 行' +
          (!ref.available ? ' · 已失效' : ref.newer ? ' · 有新版' : '')
        const link = button(text, () => openSource(ref, link), 'route-cite')
        link.disabled = !ref.available
        refs.append(link)
        if (ref.available && ref.newer) {
          const compare = button('对比新版', () => openSource(ref, compare, true))
          compare.dataset.compareEdition = ''
          compare.setAttribute('aria-label', '对比新版 · ' + text)
          refs.append(compare)
        }
      }
      card.append(refs)
      list.append(card)
    }
  }

  function editor(card, unit, index) {
    const { units } = route
    const fields = el('div', '', 'route-editor')
    for (const [key, label] of [['title', '名称'], ['objective', '目标'], ['check', '独立验证']]) {
      const field = el('label', label)
      const input = el('input')
      input.name = key
      input.maxLength = key === 'title' ? 100 : 300
      input.value = unit[key]
      input.oninput = () => {
        unit[key] = input.value
        if (key === 'title') card.querySelector('strong').textContent = (index + 1) + ' · ' + unit.title
        mark()
      }
      field.append(input)
      fields.append(field)
    }
    const parents = el('div', '', 'lib-row')
    if (index) parents.append(el('span', '先修'))
    for (const candidate of units.slice(0, index)) {
      const label = el('label')
      const input = el('input')
      input.type = 'checkbox'
      input.checked = unit.prerequisites.includes(candidate.id)
      input.onchange = () => {
        if (input.checked && unit.prerequisites.length >= 20) {
          input.checked = false
          status.textContent = '每个单元最多选 20 个先修。'
          return
        }
        if (input.checked) unit.prerequisites.push(candidate.id)
        else unit.prerequisites = unit.prerequisites.filter(id => id !== candidate.id)
        mark()
        render()
      }
      label.append(input, candidate.title)
      parents.append(label)
    }
    if (index) fields.append(parents)
    const move = delta => {
      const next = index + delta
      const buttonNode = button(delta < 0 ? '上移' : '下移', () => {
        units.splice(index, 1)
        units.splice(next, 0, unit)
        mark()
        render()
      })
      buttonNode.disabled = !units[next] || (delta < 0 ? unit.prerequisites.includes(units[next].id) :
        units[next].prerequisites.includes(unit.id))
      return buttonNode
    }
    const tools = el('div', '', 'lib-row')
    tools.append(move(-1), move(1), el('small', '先修单元必须排在前面。'))
    fields.append(tools)
    const pins = scope.items.filter(item => item.kind !== 'note').map(item => ({
      id: item.id, title: item.title, digest: item.links.find(link => link.courseId === scope.courseId)?.digest,
    })).filter(item => item.digest)
    fields.append(el('strong', '资料依据 · 原文起止行'))
    for (const [i, ref] of unit.sources.entries()) {
      const row = el('div', '', 'lib-row route-reference')
      const select = el('select')
      select.setAttribute('aria-label', '关联资料')
      if (!pins.some(pin => same(pin, ref))) select.add(new Option('已失效 · 请选择关联资料', ''))
      for (const pin of pins) select.add(new Option(pin.title, pin.id, false, same(pin, ref)))
      select.onchange = () => {
        const pin = pins.find(item => item.id === select.value)
        if (!pin) return
        Object.assign(ref, pin, { available: true, newer: false })
        mark()
        render()
      }
      row.append(select)
      for (const key of ['startLine', 'endLine']) {
        const input = el('input')
        input.type = 'number'
        input.min = 1
        input.name = key
        input.value = ref[key]
        input.setAttribute('aria-label', key === 'startLine' ? '起始行' : '结束行')
        input.oninput = () => {
          ref[key] = input.valueAsNumber
          const cite = card.querySelectorAll('.route-cite')[i]
          cite.disabled = !ref.available || !(ref.startLine >= 1 && ref.endLine >= ref.startLine)
          cite.textContent = cite.disabled ? '请核对原文行号与关联版本' :
            ref.title + ' · 第 ' + ref.startLine + '–' + ref.endLine + ' 行'
          mark()
        }
        row.append(input)
      }
      const remove = button('移除', () => { unit.sources.splice(i, 1); mark(); render() })
      remove.disabled = unit.sources.length === 1
      row.append(remove)
      fields.append(row)
    }
    const add = button('＋ 添加依据', () => {
      const pin = pins.find(p => !unit.sources.some(s => same(p, s))) || pins[0]
      unit.sources.push({ ...pin, startLine: 1, endLine: 1, available: true })
      mark()
      render()
    })
    add.disabled = !pins.length || unit.sources.length >= 6
    fields.append(add)
    card.append(fields)
  }
  return { setScope, dispose() { disposed = true; clearJob(); releaseLesson?.() } }
}
