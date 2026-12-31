const categories = { files: '资料', interactive: '互动课', notes: '笔记', threads: '关联会话' }
const fileKinds = { lecture: '讲义', homework: '作业', code: '代码', paper: '论文', interactive: '互动课' }
const pageSize = 12
const normalize = text => text.normalize('NFKC').toLowerCase()

function el(tag, text = '', className = '') {
  const node = document.createElement(tag)
  node.className = className
  node.textContent = text
  if (tag === 'button') node.type = 'button'
  return node
}

function entries(course, book, workspace) {
  const items = []
  function add(kind, title, source, target, detail = '') {
    const label = [...new Set([course.goal, source].filter(Boolean))].join(' · ')
    items.push({ course, kind, title, label, target, detail, key: normalize(title + ' ' + label),
      body: normalize(detail) })
  }
  for (const unit of book?.units ?? []) {
    add('files', unit.title, book.title, { unitId: unit.id, offset: 0 })
  }
  if (workspace) {
    for (const file of workspace.files) add(file.kind === 'interactive' ? 'interactive' : 'files', file.title, fileKinds[file.kind], { fileId: file.id, interactive: file.kind === 'interactive' })
    for (const note of workspace.notes) {
      const source = note.fileId ? workspace.files.find(f => f.id === note.fileId)
        : book?.units.find(u => u.id === note.unitId)
      const target = note.fileId ? { fileId: note.fileId }
        : note.unitId ? { unitId: note.unitId, offset: note.offset } : { notes: true }
      add('notes', note.question, '笔记' + (source ? ' · ' + source.title : ''), target,
        [note.quote, note.answer].filter(Boolean).join(' · '))
    }
    for (const thread of workspace.threads) add('threads', thread.title, '在 Codex 中打开 ↗', thread.id)
  }
  return items
}

export function mountPersonal(root, { call, courses, onOpen }) {
  const abort = new AbortController()
  const { signal } = abort
  const box = el('section', '', 'personal-search')
  const input = el('input')
  input.type = 'search'
  input.id = 'personal-query'
  input.maxLength = 160
  input.autocomplete = 'off'
  input.placeholder = '搜索资料名称、章节、笔记和关联会话'
  input.setAttribute('aria-label', '跨课程搜索')
  const tabs = el('div', '', 'personal-tabs')
  const status = el('div', '', 'personal-status')
  status.setAttribute('role', 'status')
  const results = el('div', '', 'personal-results')
  const more = el('button', '显示更多', 'personal-more')
  more.hidden = true
  const cache = new Map()
  // A personal source need not belong to a course. Use a separate cache key,
  // never a synthetic course identifier that could collide with a real one.
  const shelf = Symbol('collection')
  const groups = [{ courseId: shelf }, ...courses]
  let category = '', loading = false, started = false, limit = pageSize
  for (const [kind, label] of Object.entries(categories)) {
    const button = el('button', label)
    button.dataset.kind = kind
    button.setAttribute('aria-pressed', 'false')
    button.onclick = () => {
      category = category === kind ? '' : kind
      update()
    }
    tabs.append(button)
  }
  box.append(input, tabs, status, results, more)
  root.replaceChildren(box)

  function draw() {
    const query = normalize(input.value.trim())
    results.replaceChildren()
    more.hidden = true
    for (const tab of tabs.children) tab.setAttribute('aria-pressed', String(tab.dataset.kind === category))
    if (!query && !category) {
      status.textContent = ''
      return
    }
    let total = 0, failed = 0
    for (const { courseId } of groups) {
      const record = cache.get(courseId)
      if (!record) continue
      if (record.failed) failed++
      for (const item of record.items) {
        if (category && item.kind !== category) continue
        const hit = query && !item.key.includes(query) ? item.body.indexOf(query) : 0
        if (hit < 0) continue
        total++
        if (total > limit) continue
        const link = item.kind === 'threads'
        const result = el(link ? 'a' : 'button', '', 'personal-result')
        result.dataset.kind = item.kind
        if (link) result.href = 'codex://threads/' + encodeURIComponent(item.target)
        else result.onclick = () => onOpen(item.course, item.target)
        result.append(el('strong', item.title), el('small', item.label))
        if (item.detail) {
          const start = Math.max(0, hit - 28)
          const end = start + 110
          result.append(el('span', (start ? '…' : '') + item.detail.slice(start, end).toWellFormed() +
            (end < item.detail.length ? '…' : '')))
        }
        results.append(result)
      }
    }
    more.hidden = total <= limit
    status.textContent = loading ? '正在查找本机资料…' : total ? total + ' 条结果'
      : query ? '没有匹配的结果。' : '还没有' + categories[category] + '。'
    if (!loading && failed) {
      const retry = el('button', '重试')
      retry.onclick = load
      status.append(' ' + failed + ' 门课程未能完整读取。', retry)
    }
  }

  // Delay all reads until an explicit search. Share one bounded queue across
  // keystrokes and tabs. A missing curriculum is normal for a new course.
  async function load() {
    if (loading || signal.aborted) return
    started = true
    loading = true
    draw()
    const queue = groups.filter(c => !cache.has(c.courseId) || cache.get(c.courseId).failed)
    async function worker() {
      while (queue.length && !signal.aborted) {
        const { courseId } = queue.shift()
        if (courseId === shelf) {
          try {
            const { items } = await call('library_list', { includeLegacy: false }, signal)
            cache.set(shelf, { items: items.map(({ id, title, origin, author, versions }) => {
              const label = ['资料库', author, origin].filter(Boolean).join(' · ')
              return { kind: 'files', title, label, key: normalize(title + ' ' + label), body: '',
                target: { edition: { id, digest: versions[0].digest } } }
            }) })
          } catch { cache.set(shelf, { items: [], failed: true }) }
          continue
        }
        let book, workspace, course, failed = false
        try {
          course = await call('open', { courseId }, signal)
          if (signal.aborted) return
          const owner = { courseId, sessionId: course.sessionId }
          try { book = await call('curriculum_open', owner, signal) }
          catch (error) { failed = (error.code ?? error.message) !== 'not_found' }
          if (signal.aborted) return
          workspace = await call('workspace_get', owner, signal)
        } catch { failed = true }
        if (signal.aborted) return
        cache.set(courseId, { items: course ? entries(course, book, workspace) : [], failed })
      }
    }
    await Promise.all(Array.from({ length: Math.min(3, queue.length) }, worker))
    loading = false
    if (!signal.aborted) draw()
  }

  function update() {
    limit = pageSize
    if (!started && (category || input.value.trim())) load()
    else draw()
  }
  input.oninput = update
  more.onclick = () => { limit += pageSize; draw() }
  return () => {
    abort.abort()
    cache.clear()
    box.remove()
  }
}
