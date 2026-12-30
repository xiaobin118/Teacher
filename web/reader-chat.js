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
  return range.toString().trim()
}

// One question per panel. Closing it disposes even an in-flight lookup.
export function mountChat(root, { call, icon, courseId, sessionId, unit, units, body, excerpt, close }) {
  const header = el('div', '', 'chat-head')
  const heading = el('strong', '顺便问')
  const dismiss = button('关闭', close)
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
  question.rows = 3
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
  const status = el('small')
  status.setAttribute('role', 'status')
  let ready = false, host, pending, disposed = false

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
    question.value = quote.hidden ? '请用例子解释「' + unit.title + '」的核心概念。' : '请用例子解释这段话。'
    update()
    question.focus()
  })
  const send = button('', () => pending ? pending.abort() : submit())
  send.className = 'chat-send'
  function update() {
    const busy = !!pending
    question.readOnly = busy
    for (const control of [scope, pin, unpin, explain]) control.disabled = busy
    const label = busy ? '停止生成' : host ? '发送给 AI' : scope.value === 'course' ? '在本课查读' : '在本页查读'
    send.setAttribute('aria-label', label)
    send.title = label
    send.replaceChildren(icon(busy ? 'M6 6h12v12H6z' : 'M12 20V4m-7 7 7-7 7 7'))
    send.disabled = !busy && (!ready || !question.value.trim())
  }
  async function submit() {
    const ask = question.value.trim()
    if (!ready || !ask || pending || disposed || box.hidden) return
    if (body.dataset.offset === undefined) return status.textContent = '讲义未加载完成，请稍后再试。'
    const controller = new AbortController()
    pending = controller
    status.textContent = host ? '正在思考…' : '正在查找讲义…'
    update()
    try {
      const { answer, sources } = await call('reader_chat', {
        courseId, sessionId, unitId: unit.id, offset: Number(body.dataset.offset), mode: host ? 'model' : 'local',
        scope: scope.value, question: ask, quote: quote.textContent || undefined, history: [],
      }, controller.signal)
      if (disposed || controller.signal.aborted) throw new Error()
      const message = el('div', ask, 'chat-user')
      if (!quote.hidden) message.prepend(el('blockquote', quote.textContent))
      const response = el('div', answer, 'chat-reply')
      response.prepend(el('strong', host ? 'Teacher AI' : '本机查读'))
      if (sources?.length) response.append(references(sources, units))
      thread.append(message, response)
      question.value = ''
      attach('')
      box.hidden = true
      again.hidden = false
      again.focus({ preventScroll: true })
    } catch (error) {
      if (disposed) return
      status.textContent = controller.signal.aborted ? '已停止，问题已保留。' : error.message === 'busy'
        ? '正在处理另一条提问，请稍后重试。' : '未能获取回答，请检查连接后重试。问题已保留。'
    } finally {
      pending = null
      if (!disposed) update()
    }
  }
  const again = button('另问一个问题', () => {
    thread.replaceChildren()
    again.hidden = true
    box.hidden = false
    scope.value = 'page'
    update()
    question.focus()
  })
  again.hidden = true
  scope.onchange = question.oninput = update
  question.onkeydown = e => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
      e.preventDefault()
      submit()
    }
  }
  actions.append(scope, pin, explain, send)
  box.append(quote, unpin, question, actions, status)
  root.append(header, el('p', '每次只问一个问题，不带入主会话或上次问答。关闭即丢弃，不记录进度。', 'chat-notice'),
    help, thread, box, again)
  update()
  question.focus({ preventScroll: true })
  const connection = new AbortController()
  call('reader_chat_status', {}, connection.signal).then(info => {
    if (disposed) return
    host = info.host
    ready = true
    mode.textContent = host ? 'AI · ' + host : '本机查读 · 未连接 AI'
    note.textContent = host ? '会发送本次问题、选段、单元标题和相关原文。选择本课时可附加最多两段本课资料。服务商可能收费。'
      : (info.invalid ? '模型配置无效。' : '') + '当前仅查找讲义原文。如需 AI 解释，请按课程指南配置独立模型。'
    update()
  }).catch(() => { if (!disposed) mode.textContent = '连接失败，暂时无法侧问。' })
  return () => {
    disposed = true
    connection.abort()
    pending?.abort()
    root.replaceChildren()
  }
}
