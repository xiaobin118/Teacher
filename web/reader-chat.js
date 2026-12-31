import { indexText, retrieve } from '../src/core/retrieval.js'

function el(tag, text, cls) {
  const item = document.createElement(tag)
  if (text) item.textContent = text
  if (cls) item.className = cls
  return item
}

function button(label, action) {
  const node = el('button', label)
  node.type = 'button'
  node.onclick = action
  return node
}

function references(sources, units) {
  const details = el('details', '', 'chat-sources')
  const list = el('div', '', 'chat-evidence')
  const pair = sources.length === 2 && sources.every(s => s.scope === 'course')
  if (pair) list.classList.add('pair')
  details.append(el('summary', (pair ? '对照原文' : '参考原文') + ' · ' + sources.length + ' 段'), list)
  for (const { scope, line, endLine, text, semantic } of sources) {
    const label = scope === 'page' ? '本页' : semantic ? '本课 · 语义关联，需核对' : '本课'
    const range = line === endLine ? line : line + '–' + endLine
    const lesson = units.find(u => u.line <= line && endLine <= u.endLine)
    const item = el('div')
    if (lesson && scope === 'course') {
      const repeated = text.split('\n', 1)[0].replace(/^#{1,6}\s+/, '').trim() === lesson.title
      const number = String(units.indexOf(lesson) + 1).padStart(2, '0')
      item.append(el('b', '单元 ' + number + (repeated ? '' : ' · ' + lesson.title)))
    }
    item.append(el('small', label + ' · 第 ' + range + ' 行'), el('blockquote', text))
    list.append(item)
  }
  return details
}

export function selectedText(body) {
  const range = window.getSelection()
  if (!range || range.isCollapsed || !body.contains(range.anchorNode) || !body.contains(range.focusNode)) return ''
  const common = range.getRangeAt(0).commonAncestorContainer
  const tex = (common.nodeType === 1 ? common : common.parentElement)?.closest('.doc-math')?.dataset.tex
  if (tex) return tex
  return range.toString().trim()
}

// Use the same lexical ranker as course retrieval, entirely in this tab.
function fileLookup(file, text) {
  const [hit] = retrieve(file.content, indexText(file.content), text.slice(0, 160).toWellFormed(),
    { limit: 1, maxChars: 500 })
  return { answer: hit ? file.title + ' · 第 ' + hit.line + ' 行起\n' + hit.text
    : '未在当前文件中匹配到原文。可以试试选中原文，或换用文件里的关键词。' }
}

function position(root, body, anchor) {
  if (root.matches(':modal')) return () => {}
  const original = body.getBoundingClientRect()
  const clamp = (x, min, max) => Math.max(min, Math.min(x, max))
  function place() {
    const { offsetWidth: width, offsetHeight: height } = root
    const rect = body.getBoundingClientRect()
    const center = anchor ? anchor.left + anchor.width / 2 + rect.left - original.left : rect.left + rect.width / 2
    const left = clamp(center - width / 2, 12, innerWidth - width - 12)
    const top = anchor ? anchor.top + rect.top - original.top : Math.max(70, rect.top)
    const below = top + (anchor?.height ?? 0) + 12
    const above = top - height - 12
    const flip = below + height > innerHeight - 12 && above >= 12
    const y = clamp(flip ? above : below, 12, innerHeight - height - 12)
    root.style.left = left + 'px'
    root.style.top = y + 'px'
    root.style.setProperty('--pointer', clamp(center - left, 18, width - 18) + 'px')
    root.dataset.pointer = anchor && (y === below || flip) ? (flip ? 'bottom' : 'top') : ''
  }
  const resize = new ResizeObserver(place)
  resize.observe(root)
  window.addEventListener('resize', place)
  window.addEventListener('scroll', place, true)
  place()
  return () => {
    resize.disconnect()
    window.removeEventListener('resize', place)
    window.removeEventListener('scroll', place, true)
  }
}

// One question per panel. Closing it disposes even an in-flight lookup.
export function mountChat(root, { call, icon, courseId, sessionId, unit, units = [], body, excerpt = '', close,
  anchor, file, onSave, onCodex }) {
  const header = el('div', '', 'chat-head')
  const heading = el('strong', 'BTW  ·  顺便问')
  const dismiss = button('', close)
  dismiss.append(icon('M6 6l12 12M18 6 6 18'))
  dismiss.setAttribute('aria-label', '关闭顺便问')
  header.append(heading, el('small', '仅依据资料'), dismiss)
  const help = el('details', '', 'chat-help')
  const mode = el('summary', '正在检查连接…')
  const note = el('p')
  help.append(mode, note)
  const thread = el('div', '', 'chat-thread')
  thread.setAttribute('aria-live', 'polite')
  const box = el('div', '', 'tutor-composer')
  const question = el('textarea')
  question.rows = 2
  question.maxLength = 1000
  question.autocomplete = 'off'
  question.setAttribute('aria-label', '向 Teacher 提问')
  question.placeholder = '想弄懂哪个细节？'
  const quote = el('blockquote')
  const unpin = button('×', () => attach(''))
  unpin.setAttribute('aria-label', '移除引用')
  const actions = el('div', '', 'chat-actions')
  const scope = el('select', '', 'chat-scope')
  scope.setAttribute('aria-label', '检索范围')
  scope.append(new Option('本页', 'page'), new Option('本课', 'course'))
  scope.hidden = !!file
  const status = el('small')
  status.setAttribute('role', 'status')
  let ready = false, host, pending, disposed = false, waiting = false

  function attach(text) {
    status.textContent = text.length > 600 ? '选段超过 600 字，未引用。请缩短选段。' : ''
    quote.textContent = text.length > 600 ? '' : text
    unpin.hidden = quote.hidden = !quote.textContent
  }
  attach(excerpt)
  const pin = button('引用选段', () => {
    const text = selectedText(body)
    if (!text) {
      status.textContent = '请先在讲义中选一段文字。'
      return
    }
    attach(text)
    question.focus()
  })
  pin.onmousedown = e => e.preventDefault()
  // In the mobile drawer, the text underneath is inert. Select before opening.
  pin.hidden = root.matches(':modal')
  const explain = button('解释概念', () => {
    question.value = quote.hidden ? '请用例子解释「' + (file?.title ?? unit.title) + '」的核心概念。' : '请用例子解释这段话。'
    update()
    question.focus()
  })
  const send = button('', () => pending ? pending.abort() : submit())
  send.className = 'chat-send'
  function update() {
    const busy = !!pending
    question.readOnly = busy
    for (const control of [scope, pin, unpin, explain]) control.disabled = busy
    const label = busy ? '停止生成' : file ? '在文件中查读' : host ? '发送给 AI' : scope.value === 'course' ? '在本课查读' : '在本页查读'
    send.setAttribute('aria-label', label)
    send.title = label
    send.replaceChildren(icon(busy ? 'M6 6h12v12H6z' : 'M12 20V4m-7 7 7-7 7 7'))
    send.disabled = !busy && (!ready || !question.value.trim())
  }
  async function submit() {
    const ask = question.value.trim()
    if (!ask || pending || disposed || box.hidden) return
    if (!ready) {
      waiting = true
      status.textContent = mode.textContent
      return
    }
    if (!file && body.dataset.offset === undefined) return status.textContent = '讲义未加载完成，请稍后再试。'
    const offset = Number(body.dataset.offset ?? 0)
    const selected = quote.textContent
    const controller = new AbortController()
    pending = controller
    status.textContent = host ? '正在思考…' : '正在查找讲义…'
    update()
    try {
      const { answer, sources } = file ? fileLookup(file, selected || ask) : await call('reader_chat', {
        courseId, sessionId, unitId: unit.id, offset, mode: host ? 'model' : 'local',
        scope: scope.value, question: ask, quote: selected || undefined, history: [],
      }, controller.signal)
      if (disposed || controller.signal.aborted) throw new Error()
      const message = el('div', ask, 'chat-user')
      if (selected) message.title = selected
      const response = el('div', answer, 'chat-reply')
      if (sources?.length) response.append(references(sources, units))
      thread.append(message, response)
      result = { quote: selected, question: ask, answer, offset }
      question.value = ''
      attach('')
      box.hidden = true
      footer.hidden = false
      help.open = false
      help.hidden = true
      thread.focus({ preventScroll: true })
    } catch (error) {
      if (disposed) return
      status.textContent = controller.signal.aborted ? '已停止，问题已保留。' : error.message === 'busy'
        ? '正在处理另一条提问，请稍后重试。' : '未能获取回答，请检查连接后重试。问题已保留。'
    } finally {
      pending = null
      if (!disposed) update()
    }
  }
  let result
  const footer = el('div', '', 'btw-footer')
  const feedback = el('small')
  feedback.setAttribute('role', 'status')
  const save = button('保存为笔记', async () => {
    if (!result || disposed || save.disabled) return
    save.disabled = again.disabled = true
    feedback.textContent = ''
    try {
      await onSave(result)
      if (!disposed) save.textContent = '已保存'
    } catch {
      if (!disposed) {
        save.disabled = false
        feedback.textContent = '笔记保存失败，请重试。'
      }
    } finally {
      if (!disposed) again.disabled = false
    }
  })
  const bookmark = icon('M6 4q0-1 1-1h10q1 0 1 1v17l-6-4-6 4z')
  save.prepend(bookmark)
  const codex = button('回到 Codex', () => {
    close()
    onCodex()
  })
  codex.append(icon('M5 19 19 5M6 5h13v13'))
  const again = button('另问一个问题', () => {
    result = null
    thread.replaceChildren()
    feedback.textContent = ''
    save.replaceChildren(bookmark, '保存为笔记')
    save.disabled = false
    footer.hidden = true
    box.hidden = help.hidden = false
    scope.value = 'page'
    update()
    question.focus()
  })
  if (onSave) footer.append(save)
  footer.append(again)
  if (onCodex) footer.append(codex)
  footer.hidden = true
  thread.tabIndex = -1
  scope.onchange = question.oninput = update
  question.onkeydown = e => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
      e.preventDefault()
      submit()
    }
  }
  actions.append(scope, pin, explain, send)
  box.append(quote, unpin, question, actions, status)
  root.append(header, thread, box, help, footer, feedback)
  const stopPositioning = position(root, body, anchor)
  update()
  question.focus({ preventScroll: true })
  const connection = new AbortController()
  if (file) {
    ready = true
    mode.textContent = '本机查读 · 仅当前文件'
    note.textContent = '只在浏览器内检索，不发送给模型。关闭后丢弃未保存的问答。'
    update()
  } else call('reader_chat_status', {}, connection.signal).then(info => {
    if (disposed) return
    host = info.host
    ready = true
    if (waiting) status.textContent = '连接已就绪，请确认发送方式后再按回车。'
    mode.textContent = host ? 'AI · ' + host : '本机查读 · 未连接 AI'
    note.textContent = host ? '会发送本次问题、选段、单元标题和相关原文。选择本课时可附加最多两段本课资料。服务商可能收费。'
      : (info.invalid ? '模型配置无效。' : '') + '当前仅查找讲义原文。如需 AI 解释，请按课程指南配置独立模型。'
    update()
  }).catch(() => {
    if (disposed) return
    mode.textContent = '连接失败，暂时无法侧问。'
    if (waiting) status.textContent = mode.textContent
  })
  return () => {
    disposed = true
    result = null
    stopPositioning()
    connection.abort()
    pending?.abort()
    root.replaceChildren()
  }
}
