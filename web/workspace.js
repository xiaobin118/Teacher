import { readSlides } from './slides.js'
import { extractPdf } from './pdf.js'

const kinds = { lecture: '讲义', homework: '作业', code: '代码', paper: '论文' }
const errors = {
  clipboard: '请手动复制已选中的提示。',
  conflict: '资料已变化，请核对后重试。', capacity: '资料过大或工作区已满。',
  invalid: '请核对填写内容。', corrupt: '工作区记录无法读取，请检查备份。',
}
const message = error => errors[error.message] ?? '操作失败，请检查连接后重试。'

function el(tag, text = '', cls = '') {
  const node = document.createElement(tag)
  node.textContent = text
  node.className = cls
  return node
}

function button(label, action, id) {
  const node = el('button', label)
  node.type = 'button'
  if (id) node.id = 'ws-' + id
  node.onclick = action
  return node
}

function field(parent, name, label, tag = 'input') {
  const wrapper = el('label', label)
  const input = el(tag)
  input.id = 'ws-' + name
  input.autocomplete = 'off'
  wrapper.append(input)
  parent.append(wrapper)
  return input
}

function threadLink({ id, title }) {
  const link = el('a', title + ' ↗')
  link.href = 'codex://threads/' + id
  link.title = '在 Codex 中打开 · ' + id
  return link
}

export function mountWorkspace({ layout, outline, call, courseId, sessionId, units, onNavigate, onSwitch, choose, showFile }) {
  const owner = { courseId, sessionId }
  const abort = new AbortController()
  const request = (name, args) => call(name, args, abort.signal)
  let state = { revision: 0, files: [], notes: [], threads: [] }
  let current = {}, notesOpen = false, navigation = 0
  const picker = el('div', '', 'ws-switch')
  const courses = el('select')
  courses.id = 'ws-course'
  courses.setAttribute('aria-label', '切换工作区')
  courses.add(new Option(courseId, courseId))
  courses.onchange = () => {
    const target = courses.value
    courses.value = courseId
    if (target !== courseId) onSwitch(target)
  }
  picker.append(courses)
  outline.prepend(picker)
  const error = el('small')
  error.setAttribute('role', 'alert')
  const groups = el('div', '', 'ws-groups')
  const add = button('添加资料', () => importFile('lecture'), 'add')
  const tools = el('div', '', 'ws-tools')
  tools.append(el('strong', '学习工具'))
  for (const [key, label] of Object.entries({ map: '知识图谱', lab: '实验室', quiz: '测验练习', review: '复习计划', notes: '笔记' })) {
    const tool = button(label, () => {
      if (key !== 'notes') return onNavigate(key)
      switchTab(true)
      setRail(true)
    })
    tool.dataset.tool = key
    tools.append(tool)
  }
  outline.querySelector('#campus-navigator').append(add, groups, tools, error)
  const search = outline.querySelector('#campus-search')
  search.placeholder = '搜索工作区'
  search.addEventListener('input', drawFiles, { signal: abort.signal })

  const rail = el('aside', '', 'ws-rail')
  rail.setAttribute('aria-label', '资料目录与笔记')
  const tabs = el('div', '', 'ws-tabs')
  const toc = button('目录', () => switchTab(false), 'outline')
  const notes = button('笔记', () => switchTab(true), 'notes')
  const hide = button('×', () => setRail(false), 'close')
  const narrow = matchMedia('(max-width: 1099px)')
  hide.hidden = !narrow.matches
  narrow.addEventListener('change', () => { hide.hidden = !narrow.matches }, { signal: abort.signal })
  hide.setAttribute('aria-label', '收起目录与笔记')
  tabs.append(toc, notes, hide)
  const body = el('div', '', 'ws-body')
  const threads = el('section', '', 'ws-threads')
  const due = el('section', '', 'ws-due')
  due.append(el('strong', '待复习'))
  rail.append(tabs, body, threads, due)
  layout.append(rail)
  const toggle = button('目录与笔记', () => setRail(!layout.classList.contains('rail-open')), 'toggle')
  layout.querySelector('.reading-toolbar').append(toggle)
  function setRail(open) {
    if (open) layout.classList.add('guide-folded')
    layout.classList.toggle('rail-open', open)
    toggle.setAttribute('aria-expanded', String(open))
  }
  setRail(false)
  layout.addEventListener('keydown', event => {
    if (event.key === 'Escape' && narrow.matches && layout.classList.contains('rail-open') &&
      !layout.querySelector('dialog[open]')) {
      setRail(false)
      toggle.focus({ preventScroll: true })
    }
  }, { signal: abort.signal })

  function dialog(title, label, id, action) {
    const modal = el('dialog', '', 'ws-dialog')
    modal.setAttribute('aria-label', title)
    const status = el('small')
    status.setAttribute('role', 'status')
    const footer = el('footer')
    const submit = button(label, async () => {
      status.textContent = ''
      submit.disabled = true
      try {
        await action()
        modal.close()
      } catch (e) {
        status.textContent = message(e)
      } finally { submit.disabled = false }
    }, id)
    footer.append(button('关闭', () => modal.close()), submit)
    modal.append(el('h3', title))
    modal.onclose = () => modal.remove()
    layout.append(modal)
    return { modal, status, submit, open() { modal.append(status, footer); modal.showModal() } }
  }

  function importFile(kind) {
    const { modal, status, submit, open } = dialog('添加资料', '确认导入', 'import', async () => {
      await write('workspace_add', { kind: type.value, title: title.value.trim(), content: content.value })
      if (search.value) {
        search.value = ''
        search.dispatchEvent(new Event('input'))
      }
      groups.querySelector('[data-kind="' + type.value + '"]').open = true
    })
    const type = field(modal, 'kind', '资料分类', 'select')
    for (const [key, name] of Object.entries(kinds)) type.add(new Option(name, key))
    type.value = kind
    const file = field(modal, 'file', '本机文件 · UTF-8 文本、代码、PPTX 或 PDF')
    file.type = 'file'
    const title = field(modal, 'title', '资料名称')
    title.maxLength = 160
    const content = field(modal, 'content', '核对正文或直接粘贴', 'textarea')
    content.rows = 8
    content.spellcheck = false
    modal.append(el('small', '仅保存在本机，不会执行代码。请先移除不需要的私人信息。'))
    file.onchange = async () => {
      const [source] = file.files
      if (!source) return
      submit.disabled = file.disabled = content.readOnly = true
      content.value = ''
      title.value = source.name
      status.textContent = '正在读取…'
      try {
        const pdf = /\.pdf$/i.test(source.name) || source.type === 'application/pdf'
        const slides = /\.pptx$/i.test(source.name)
        if (!pdf && !slides && source.size > 12000000) throw new Error('capacity')
        const text = slides ? await readSlides(source) : pdf ? await extractPdf(source, true) : new TextDecoder('utf-8', { fatal: true }).decode(await source.arrayBuffer())
        if (text.length > 3000000) throw new Error('capacity')
        if (!text.trim() || text.includes('\0')) throw new Error('invalid')
        content.value = text
        status.textContent = ''
      } catch (e) {
        status.textContent = e.message === 'capacity' ? errors.capacity : '文件无法读取，请使用 UTF-8 文本或可提取文字的 PDF。'
      } finally { submit.disabled = file.disabled = content.readOnly = false }
    }
    open()
  }

  function linkThread() {
    const { modal, open } = dialog('关联会话', '确认关联', 'bind', async () => {
      const id = ref.value.trim().replace(/^codex:\/\/threads\//i, '')
      await write('workspace_thread', { id, title: title.value.trim() })
    })
    const title = field(modal, 'thread-title', '会话名称')
    title.maxLength = 160
    const ref = field(modal, 'thread-id', 'Codex 会话 ID 或链接')
    ref.placeholder = 'codex://threads/…'
    modal.append(el('small', '仅保存本机快捷方式，不会读取对话内容或发送消息。'))
    open()
  }

  function remove(type, row) {
    const { modal, open } = dialog(type === 'note' ? '删除笔记' : '解除关联', '确认移除', 'remove',
      () => write('workspace_remove', { type, id: row.id }))
    modal.append(el('p', row.title ?? row.question))
    open()
  }

  function handoff() {
    const { unit, file } = current
    const { modal, open } = dialog('在 Codex 继续学习', '复制提示', 'copy', async () => {
      prompt.select()
      try { await navigator.clipboard.writeText(prompt.value) }
      catch { throw new Error('clipboard') }
    })
    modal.classList.add('ws-handoff')
    modal.append(el('p', '复制以下提示，回到主会话后自行发送。不会附带笔记或侧问内容。'))
    const prompt = field(modal, 'prompt', '接续提示', 'textarea')
    prompt.rows = 5
    prompt.readOnly = true
    const offset = Number(layout.querySelector('#campus-text')?.dataset.offset ?? 0)
    prompt.value = '请先用 teacher_learning_plan 读取课程计划，再用 teacher_context 查看课程 courseId=' + courseId + '，核对 sessionId=' + sessionId + '。若不匹配，请停止。' +
      (file ? '我在读附加资料，稍后会提供相关选段。' : unit
        ? '请调用 teacher_curriculum_unit 读取本单元，unitId=' + unit.id + '，offset=' + offset + '。' : '') +
      '请按我的教学偏好继续，默认分章深入讲解，配图和完整例子。保留待答题，等我作答。'
    for (const row of state.threads) modal.append(threadLink(row))
    open()
    prompt.select()
  }

  async function openFile(fileId) {
    const ticket = ++navigation
    try {
      const file = await request('workspace_file', { ...owner, fileId })
      if (ticket !== navigation || abort.signal.aborted) return
      setRail(false)
      outline.querySelector('#campus-browse').setAttribute('aria-expanded', 'false')
      showFile(file)
    } catch (e) { if (ticket === navigation) error.textContent = message(e) }
  }

  function drawFiles() {
    const query = search.value.trim().toLowerCase()
    const expanded = new Set([...groups.querySelectorAll('details[open]')].map(node => node.dataset.kind))
    groups.replaceChildren()
    for (const [kind, name] of Object.entries({ ...kinds, interactive: '互动课' })) {
      const files = state.files.filter(f => f.kind === kind && f.title.toLowerCase().includes(query))
      if (query && !files.length) continue
      const folder = el('details')
      folder.dataset.kind = kind
      folder.open = !!query || expanded.has(kind) || files.some(f => f.id === current.file?.id)
      folder.append(el('summary', name))
      for (const file of files) {
        const item = button(file.title, () => openFile(file.id))
        item.dataset.fileId = file.id
        item.className = 'ws-file'
        if (file.id === current.file?.id) item.setAttribute('aria-current', 'page')
        folder.append(item)
      }
      if (kind === 'interactive') folder.append(button('设计互动课', () => onNavigate('studio')))
      else folder.append(button('添加' + name, () => importFile(kind)))
      groups.append(folder)
    }
  }

  function switchTab(showNotes) {
    notesOpen = showNotes
    toc.setAttribute('aria-pressed', String(!showNotes))
    notes.setAttribute('aria-pressed', String(showNotes))
    body.replaceChildren()
    const { headings, unit, file } = current
    if (showNotes) {
      if (!state.notes.length) body.append(el('small', '在「顺便问」中保存回答后，可在这里查看。'))
      for (const note of state.notes) {
        const row = el('details', '', 'ws-note')
        row.append(el('summary', note.question))
        if (note.quote) row.append(el('blockquote', note.quote))
        row.append(el('p', note.answer))
        const source = note.fileId ? state.files.find(f => f.id === note.fileId) : units.find(u => u.id === note.unitId)
        if (source) row.append(button('查看原文 · ' + source.title, () => {
          setRail(false)
          if (note.fileId) openFile(note.fileId)
          else choose(source, note.offset)
        }))
        row.append(button('删除笔记', () => remove('note', note)))
        body.append(row)
      }
    } else if (headings?.length) {
      for (const { title, element } of headings) {
        const link = button(title, () => { setRail(false); element.scrollIntoView({ block: 'start' }) })
        link.className = 'ws-heading'
        body.append(link)
      }
    } else if (file) {
      const link = button(file.title, () => {
        setRail(false)
        layout.querySelector('#campus-text')?.scrollIntoView({ block: 'start' })
      })
      link.className = 'ws-heading'
      body.append(link)
    } else {
      for (const item of units) {
        const link = button(item.title, () => { setRail(false); choose(item, 0) })
        link.className = 'ws-heading'
        if (!file && item.id === unit?.id) link.setAttribute('aria-current', 'page')
        body.append(link)
      }
    }
  }

  function render(data) {
    if (abort.signal.aborted || data.revision < state.revision) return
    state = data
    error.textContent = ''
    drawFiles()
    switchTab(notesOpen)
    threads.replaceChildren(el('strong', '关联会话'), button('添加关联', linkThread, 'link'))
    for (const row of state.threads) {
      const entry = el('div', '', 'ws-thread')
      entry.append(threadLink(row), button('解除关联', () => remove('thread', row)))
      threads.append(entry)
    }
  }
  const load = () => request('workspace_get', owner).then(render)
  const ready = load().catch(e => { error.textContent = message(e) })
  async function write(name, detail) {
    await ready
    try {
      render(await request(name, { ...owner, revision: state.revision, ...detail }))
    } catch (e) {
      if (e.message === 'conflict') await load()
      throw e
    }
  }
  request('dashboard', {}).then(rows => {
    const seen = new Set(), duplicates = new Set()
    for (const { goal } of rows) {
      if (seen.has(goal)) duplicates.add(goal)
      seen.add(goal)
    }
    courses.replaceChildren(...rows.map(row => new Option(
      duplicates.has(row.goal) ? row.goal + ' · ' + row.courseId : row.goal, row.courseId)))
    courses.value = courseId
  }).catch(() => { courses.disabled = true })
  request('review_queue', { dailyLimit: 1 }).then(({ items, labels }) => {
    const rows = items.filter(item => item.courseId === courseId && ['due', 'refresh'].includes(item.status))
    for (const { topic } of rows.slice(0, 5)) {
      due.append(button(Object.hasOwn(labels, topic) ? labels[topic] : topic, () => onNavigate('review')))
    }
    if (!rows.length) due.append(el('small', '暂无到期知识点'))
  }).catch(() => due.append(el('small', '暂时无法读取复习计划')))
  return {
    openFile,
    setDocument(doc) {
      navigation++
      current = doc
      drawFiles()
      switchTab(false)
    },
    async save({ quote, question, answer, offset }) {
      const origin = current
      const source = current.file ? { fileId: current.file.id, offset: 0 } : { unitId: current.unit.id, offset }
      await write('workspace_note', { ...source, quote, question, answer })
      if (!abort.signal.aborted && current === origin) switchTab(true)
    },
    continue: handoff,
    dispose() { abort.abort() },
  }
}
