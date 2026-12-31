import { sourceRange } from '/src/core/source-range.js'
import { readMaterial } from './quick-import.js'
import { renderDocument } from './document.js'
import { mountResearch } from './research.js'
import { mountRoute } from './route.js'
import { mountComparison } from './library-compare.js'

const kinds = { text: '文稿', paper: '论文', book: '教材', slides: '课件', code: '代码', note: '笔记' }
const date = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' })
const errors = {
  conflict: '资料已更新。请先复制草稿，再刷新并核对最新版本。',
  invalid: '请检查标题、正文和来源，正文最多 300 万字符。',
  busy: '正在保存其他内容，请稍后重试。', capacity: '超过容量上限，请拆分资料。',
  empty: '没有可读文字。扫描件请先做文字识别。', format: '请选择单个 PDF、PPTX、Markdown 或 TXT 文件。',
  not_found: '未找到资料或课程。请刷新列表。', timeout: '读取超时，请拆分文件重试。',
}
function node(tag, text, cls) {
  const el = document.createElement(tag)
  if (text) el.textContent = text
  if (cls) el.className = cls
  return el
}
function version(item, digest) {
  return '版本 ' + (item.versions.length - item.versions.findIndex(v => v.digest === digest))
}

export function mountLibrary(root, { request, course, initial, onReady }) {
  const controller = new AbortController()
  const call = (name, data) => request(name, data, controller.signal)
  root.innerHTML = `
    <fieldset class="lib">
      <div class="lib-bar">
        <button class="cta" id="lib-new">＋ 收录资料</button>
        <select id="lib-filter" aria-label="按课程筛选"></select>
        <button class="plain" id="lib-refresh">刷新</button>
        <form id="lib-search">
          <input type="search" required maxlength="160" aria-label="在指定资料中搜索" placeholder="搜索正文，定位到原文">
          <button class="plain">搜索</button>
        </form>
      </div>
      <div id="lib-status" role="status"></div>
      <div class="lib-layout">
        <aside>
          <label class="lib-notes"><input id="lib-notes" type="checkbox">包含已保存笔记</label>
          <div class="lib-row"><strong id="lib-count"></strong><button id="lib-clear">清空勾选</button></div>
          <small id="lib-scope"></small>
          <div id="lib-list"></div>
        </aside>
        <div class="lib-main">
          <details id="lib-route"></details>
          <details id="lib-research"></details>
          <div id="lib-hits"></div>
          <div id="lib-detail"></div>
        </div>
      </div>
    </fieldset>`
  const get = id => root.querySelector('#lib-' + id)
  const panel = root.querySelector('.lib'), status = get('status'), filter = get('filter')
  const list = get('list'), detail = get('detail'), hits = get('hits')
  const selected = new Map()
  let courses = [], items = [], active, dirty = false
  const route = mountRoute(get('route'), { request, onReady, selectCourse() {
    filter.focus()
    filter.scrollIntoView({ block: 'nearest' })
  }, openSource(ref, button, compare = false) {
    if (!discard()) return
    run(async () => {
      const result = await call('library_open', { id: ref.id, digest: ref.digest })
      const range = sourceRange(result.content, ref)
      if (!range) throw Error('not_found')
      read(result, range, { expanded: compare })
      const back = node('button', '返回学习路线', 'plain')
      back.onclick = () => {
        const target = button.isConnected ? button : get('route').querySelector('summary')
        target.focus()
        target.scrollIntoView({ block: 'center' })
      }
      get('location').append(back)
      if (compare) get('compare')?.scrollIntoView({ block: 'start' })
    })
  } })
  function practiceButton({ paperId }) {
    const courseId = filter.value
    if (!courseId) return
    const button = node('button', '用本题练习', 'plain')
    button.type = 'button'
    button.onclick = () => {
      if (filter.value !== courseId || !discard()) return
      run(async () => {
        const { sessionId, revision } = await call('open', { courseId })
        try {
          await call('exam_practice', { courseId, sessionId, revision, paperId })
        } catch (error) {
          if (error.message === 'conflict') return '请先完成当前题组，或刷新后确认课程状态。'
          throw error
        }
        if (!controller.signal.aborted) onReady({ courseId, open: 'lesson' })
      })
    }
    return button
  }
  const research = mountResearch(get('research'), { request, excerpt, practiceButton, onCollected() {
    run(async () => {
      await load()
      return filter.value ? '摘要已保存到全部资料，未自动关联课程。' : '摘要已保存到资料库。'
    })
  } })
  const discard = () => !dirty || confirm('放弃未保存的草稿？')
  async function run(task, message = '正在读取…') {
    if (panel.disabled || controller.signal.aborted) return
    panel.disabled = true
    status.textContent = message
    try {
      const feedback = await task()
      status.textContent = feedback || ''
    } catch (e) {
      if (!controller.signal.aborted) status.textContent = errors[e.code ?? e.message] || '操作失败。请检查本机服务或文件格式后重试。'
    } finally { panel.disabled = false }
  }

  function digestOf(item) {
    return item.links.find(link => link.courseId === filter.value)?.digest ?? selected.get(item.id) ??
      (active?.item.id === item.id ? active.digest : item.versions[0].digest)
  }
  function sources() {
    return items.filter(item => selected.has(item.id))
      .map(item => ({ id: item.id, digest: digestOf(item) }))
  }
  function scope() {
    hits.replaceChildren()
    get('clear').hidden = !selected.size
    const refs = sources()
    const hasNote = items.some(item => item.kind === 'note' && selected.has(item.id))
    research.setScope(refs, hasNote, filter.value)
    route.setScope({ courseId: filter.value, sources: refs, items, hasNote, courses })
    const count = refs.length
    get('scope').textContent = count > 20 ? '请勾选最多 20 份资料再搜索。' : !count ? '勾选要搜索的资料，最多 20 份。' :
      '只搜已选 ' + count + ' 份' + (filter.value ? ' · 课程关联版' : ' · 列表所示版本')
  }
  function renderList() {
    get('count').textContent = '共 ' + items.length + ' 份'
    list.replaceChildren()
    for (const item of items) {
      const row = node('div', '', 'lib-entry')
      const checkbox = node('input')
      checkbox.type = 'checkbox'
      checkbox.setAttribute('aria-label', '选择资料 · ' + item.title)
      checkbox.checked = selected.has(item.id)
      checkbox.onchange = () => {
        if (checkbox.checked) selected.set(item.id, digestOf(item))
        else selected.delete(item.id)
        describe()
        scope()
      }
      const button = node('button')
      button.dataset.libraryId = item.id
      if (active?.item.id === item.id) button.setAttribute('aria-current', 'true')
      function describe() {
        const info = item.legacy ? '课程资料 · 只读' : version(item, digestOf(item)) + ' · ' + item.links.length + ' 门课'
        button.replaceChildren(node('strong', item.title), node('small', (kinds[item.kind] || '文稿') + ' · ' + info))
      }
      describe()
      button.onclick = () => open(item.id, digestOf(item))
      row.append(checkbox, button)
      list.append(row)
    }
    if (!items.length) list.append(node('p', filter.value ? '这门课还没有关联资料。' : '先收录资料，之后可以关联多门课程。'))
    scope()
  }
  async function load() {
    const args = filter.value ? { courseId: filter.value } : {}
    if (get('notes').checked) args.includeNotes = true
    const { items: data } = await call('library_list', args)
    items = data
    for (const [id, digest] of selected) {
      const item = items.find(item => item.id === id)
      if (!item?.versions.some(v => v.digest === digest)) selected.delete(id)
    }
    renderList()
  }
  function refresh() {
    run(async () => {
      courses = await call('dashboard', {})
      const id = initial?.routeCourseId ?? initial?.courseId ?? filter.value
      filter.replaceChildren(new Option('全部资料', ''), ...courses.map(c => new Option(c.goal, c.courseId)))
      if (courses.some(c => c.courseId === id)) filter.value = id
      await load()
      if (initial?.examTopic !== undefined) {
        const { examTopic } = initial
        initial = null
        await research.findExam(examTopic, filter.value)
        get('research').scrollIntoView({ block: 'nearest' })
        return
      }
      if (initial?.routeCourseId) {
        initial = null
        get('route').open = true
      }
      if (dirty) return '已刷新列表，草稿保留。'
      if (initial?.create) {
        initial = null
        edit()
      } else if (initial?.id) {
        const target = initial
        initial = null
        const result = await call('library_open', { id: target.id, digest: target.digest })
        read(result, sourceRange(result.content, target))
      } else if (active && items.some(item => item.id === active.item.id)) {
        read(await call('library_open', { id: active.item.id, digest: active.digest }))
      } else if (items.length) read(await call('library_open', { id: items[0].id, digest: digestOf(items[0]) }))
      else edit()
    })
  }
  get('refresh').onclick = refresh
  get('clear').onclick = () => { selected.clear(); renderList() }
  get('new').onclick = () => { if (discard()) edit() }
  get('notes').onchange = filter.onchange = () => {
    selected.clear()
    active = null
    items = []
    renderList()
    if (!dirty) detail.replaceChildren()
    refresh()
  }

  function edit(previous) {
    const preferredCourse = previous && get('course')?.value
    active = previous
    dirty = false
    renderList()
    const item = previous?.item
    detail.innerHTML = `
      <form id="lib-editor">
        <h2></h2>
        <small></small>
        <button id="lib-drop" type="button">拖入资料或点击选择文件<span>PDF、PPTX、Markdown、TXT · 本机提取文字</span></button>
        <input type="file" hidden id="lib-file" accept=".pdf,.pptx,.md,.markdown,.txt">
        <div class="lib-row">
          <input id="lib-title" required maxlength="160" aria-label="资料标题" placeholder="资料标题">
          <select id="lib-kind" aria-label="资料类型"></select>
        </div>
        <div class="lib-row">
          <input id="lib-origin" maxlength="2048" aria-label="来源" placeholder="来源或网址（可选）">
          <input id="lib-author" maxlength="160" aria-label="作者" placeholder="作者（可选）">
        </div>
        <textarea id="lib-content" aria-label="资料正文" required maxlength="3000000" placeholder="也可以直接粘贴正文或 Markdown…"></textarea>
        <div class="lib-row"><button class="cta" id="lib-save"></button>
          <button class="plain" id="lib-cancel" type="button">取消</button></div>
      </form>`
    const form = get('editor'), drop = get('drop'), picker = get('file'), content = get('content')
    form.querySelector('h2').textContent = item ? '添加新版本' : '收录到资料库'
    form.querySelector('small').textContent = item ? '保留历史版本。已关联课程仍使用原版本，可单独切换。' :
      '只保存提取的文字和来源。无需创建课程。'
    get('save').textContent = item ? '保存新版本' : '保存资料'
    for (const [key, label] of Object.entries(kinds)) if (key !== 'note') get('kind').add(new Option(label, key))
    if (item) {
      for (const key of ['title', 'origin', 'author', 'kind']) get(key).value = item[key] || ''
      content.value = previous.content
    }
    get('cancel').hidden = !item && !items.length
    get('cancel').onclick = () => {
      if (!discard()) return
      dirty = false
      if (previous) read(previous, null, { preferredCourse })
      else refresh()
    }
    form.oninput = () => { dirty = true }
    function pick(files) {
      if (!files.length || (content.value && dirty && !confirm('替换草稿正文？'))) return
      run(async () => {
        const file = files[0]
        if (files.length !== 1 || !/\.(pdf|pptx|md|markdown|txt)$/i.test(file.name)) throw Error('format')
        const text = await readMaterial(file)
        if (!text.trim() || text.includes('\0')) throw Error('empty')
        if (text.length > 3000000) throw Error('capacity')
        if (!form.isConnected) return
        content.value = text
        dirty = true
        if (!item) {
          get('title').value = file.name.replace(/\.[^.]+$/, '').slice(0, 160).toWellFormed()
          get('kind').value = /\.pptx$/i.test(file.name) ? 'slides' : /\.pdf$/i.test(file.name) ? 'paper' : 'text'
        }
        return '请核对正文后保存。'
      }, '正在提取文字…')
    }
    picker.onchange = () => { pick([...picker.files]); picker.value = '' }
    drop.onclick = () => picker.click()
    drop.ondragover = event => { event.preventDefault(); drop.classList.add('over') }
    drop.ondragleave = () => drop.classList.remove('over')
    drop.ondrop = event => { event.preventDefault(); drop.classList.remove('over'); pick([...event.dataTransfer.files]) }
    form.onsubmit = event => {
      event.preventDefault()
      const args = { content: content.value, title: get('title').value.trim(), kind: get('kind').value }
      for (const key of ['author', 'origin']) if (get(key).value.trim()) args[key] = get(key).value.trim()
      if (item) Object.assign(args, { id: item.id, baseDigest: previous.digest })
      run(async () => {
        const { item: saved, added } = await call('library_save', args)
        dirty = false
        filter.value = ''
        selected.clear()
        const result = await call('library_open', { id: saved.id })
        active = result
        await load()
        read(result, null, { preferredCourse, expanded: Boolean(item && added) })
        return added ? '已保存到本机资料库。' : '已收录相同内容，未重复保存。'
      }, '正在保存…')
    }
  }

  function open(id, digest, hit, options) {
    if (!discard()) return
    run(async () => {
      read(await call('library_open', { id, digest }), hit, options)
      if (!hit && matchMedia('(max-width: 760px)').matches) detail.scrollIntoView({ block: 'start' })
    })
  }

  function read(result, hit, { preferredCourse, expanded } = {}) {
    const { item, digest, content } = result
    active = result
    if (!filter.value && selected.has(item.id)) selected.set(item.id, digest)
    dirty = false
    const previousHits = hit ? [...hits.children] : []
    renderList()
    hits.append(...previousHits)
    detail.innerHTML = `
      <div class="lib-row"><h2></h2>
        <select id="lib-version" aria-label="查看版本"></select>
        <button class="plain" id="lib-update">添加新版本</button>
      </div>
      <small id="lib-meta"></small>
      <div class="lib-row" id="lib-links">
        <select id="lib-course" aria-label="选择关联课程"></select>
        <button class="plain" id="lib-link"></button>
        <button class="plain" id="lib-unlink">解除关联</button>
        <small id="lib-pinned"></small>
      </div>
      <div class="lib-row" id="lib-location" hidden>
        <strong></strong><button class="plain">返回阅读视图</button>
      </div>
      <article id="lib-reader"></article>`
    detail.querySelector('h2').textContent = item.title
    get('meta').textContent = [kinds[item.kind], item.author, item.origin, item.legacy && '课程原件 · 只读'].filter(Boolean).join(' · ')
    const versions = get('version')
    for (const entry of item.versions) {
      const time = entry.savedAt == null ? '' : ' · ' + date.format(entry.savedAt)
      versions.add(new Option(version(item, entry.digest) + time, entry.digest))
    }
    versions.value = digest
    versions.onchange = () => {
      const value = versions.value
      versions.value = digest
      open(item.id, value, null, { preferredCourse: picker.value })
    }
    get('update').hidden = item.legacy || digest !== item.versions[0].digest
    get('update').onclick = () => edit(result)
    get('links').hidden = item.legacy || !courses.length
    const picker = get('course'), link = get('link'), unlink = get('unlink')
    for (const c of courses) picker.add(new Option((item.links.some(l => l.courseId === c.courseId) ? '已关联 · ' : '') + c.goal, c.courseId))
    const preferred = filter.value || preferredCourse || course?.courseId || item.links[0]?.courseId
    if (courses.some(c => c.courseId === preferred)) picker.value = preferred
    const compare = mountComparison(get('links'), { item, digest, expanded, call, node, version })
    function sync() {
      const pinned = item.links.find(l => l.courseId === picker.value)
      compare?.(pinned)
      get('pinned').textContent = pinned ? '课程使用' + version(item, pinned.digest) : ''
      link.hidden = pinned?.digest === digest
      unlink.hidden = !pinned
      link.textContent = pinned ? '切换到此版本' : '关联课程'
      function change(linked) {
        const courseId = picker.value
        run(async () => {
          const { sessionId } = await call('open', { courseId })
          const { item: updated } = await call('library_link', { courseId, sessionId, id: item.id,
            digest: linked ? digest : pinned.digest, linked })
          if (!linked && filter.value === courseId) filter.value = ''
          await load()
          read({ ...result, item: updated })
          get('course').value = courseId
          get('course').onchange()
          return linked ? '课程已关联当前版本。' : '已解除关联，资料仍保留在资料库。'
        }, '正在更新关联…')
      }
      link.onclick = () => change(true)
      unlink.onclick = () => change(false)
    }
    picker.onchange = sync
    sync()
    const reader = get('reader')
    function formatted() {
      get('location').hidden = true
      renderDocument(reader, content, { kind: item.kind })
      reader.scrollTop = 0
    }
    if (!hit) return formatted()
    // Offsets refer to UTF-16 source, not Markdown's rendered text.
    const location = get('location')
    location.hidden = false
    const line = hit.endLine && hit.endLine !== hit.line ? hit.line + '–' + hit.endLine : hit.line
    location.querySelector('strong').textContent = '原文 · 第 ' + line + ' 行'
    location.querySelector('button').onclick = formatted
    const mark = node('mark', content.slice(hit.start, hit.end))
    const source = node('pre')
    source.append(content.slice(0, hit.start), mark, content.slice(hit.end))
    reader.append(source)
    mark.scrollIntoView({ block: 'center' })
  }

  function excerpt(hit) {
    const entry = node('button', '', 'lib-hit')
    const item = items.find(v => v.id === hit.id)
    entry.append(node('strong', hit.title + ' · ' + version(item, hit.digest) + ' · 第 ' + hit.line + ' 行'),
      node('span', hit.text))
    entry.onclick = () => open(hit.id, hit.digest, hit)
    return entry
  }
  get('search').onsubmit = event => {
    event.preventDefault()
    const query = get('search').querySelector('input').value.trim()
    const scope = sources()
    hits.replaceChildren()
    if (!scope.length || scope.length > 20 || !query) {
      status.textContent = '请输入关键词并选择 1 至 20 份资料。'
      return
    }
    run(async () => {
      const data = await call('library_search', { query, sources: scope })
      const close = node('button', '关闭搜索结果', 'plain')
      close.onclick = () => hits.replaceChildren()
      hits.append(close)
      for (const hit of data.hits) hits.append(excerpt(hit))
      if (!data.hits.length) hits.append(node('p', '在当前范围内未找到相关内容。'))
    }, '正在搜索…')
  }
  refresh()
  return () => { route.dispose(); research.dispose(); controller.abort(); panel.remove() }
}
