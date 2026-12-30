import { mountWorkspace } from './workspace.js'
import { renderDocument } from './document.js'
import { extractPdf } from './pdf.js'
import { cs336 } from './cs336.js'
import { mountChat, selectedText } from './reader-chat.js'

const defaultSize = 14, minSize = 12, maxSize = 24
let readingSize = defaultSize
try {
  const saved = Number(localStorage.getItem('teacher.reader.font'))
  if (Number.isInteger(saved) && saved >= minSize && saved <= maxSize) readingSize = saved
} catch { /* Storage may be disabled in the host browser. */ }

const limit = 3_000_000
const topicId = /^[a-z0-9][a-z0-9._-]{0,79}$/
const issue = error => error?.code ?? error?.message ?? error

function el(tag, text, className) {
  const node = document.createElement(tag)
  if (text != null) node.textContent = text
  if (className) node.className = className
  return node
}
function field(tag, id) {
  const node = el(tag)
  node.id = 'campus-' + id
  return node
}
function row(...items) {
  const div = el('div', '', 'campus-row')
  div.append(...items)
  return div
}
function label(text, input) {
  const node = el('label', text)
  node.append(input)
  return node
}
function button(id, text, run, style = 'plain') {
  const btn = field('button', id)
  btn.type = 'button'
  btn.className = style
  btn.textContent = text
  btn.onclick = run
  return btn
}
function icon(path) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('class', 'ico')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  const shape = document.createElementNS(svg.namespaceURI, 'path')
  shape.setAttribute('d', path)
  svg.append(shape)
  return svg
}

function safeLink(raw) {
  if (!URL.canParse(raw)) return
  const url = new URL(raw)
  if (/^https?:$/.test(url.protocol) && !url.username && !url.password) return url
}

// Translate generated guidance only. Keep source titles, text and links verbatim.
const guidance = new Map([
  ['建议用自己的话解释本单元的一个核心概念，再举例说明。', 'Explain a key concept in your own words and give an example.'],
  ['建议选取本单元的一种方法，换个情境试用，并说明每一步的依据。', 'Try a method from this unit in a new context. Explain each step.'],
  ['建议比较两个容易混淆的概念，举一个能区分它们的例子。', 'Compare two similar concepts and give an example that distinguishes them.'],
  ['检测到目录，已尝试略过重复条目，请核对正文起始行。', 'A contents page was detected. Check where the body starts after duplicate entries were skipped.'],
  ['已略过带引导点和页码的疑似目录条目，请核对。', 'Possible contents entries with dot leaders and page numbers were skipped.'],
  ['部分层级按章节标记或编号推断，请核对标题和层级。', 'Check the headings and levels inferred from chapter labels or numbering.'],
  ['代码块没有闭合，其后的文本未参与标题识别。', 'An unclosed code block prevented heading detection in the rest of the text.'],
  ['未能确认目录后的正文，请检查是否只导入了目录。', 'Check that the text includes more than the table of contents.'],
  ['单行超过 4000 字符，已整行保留，请核对分段。', 'Lines over 4,000 characters were kept intact. Check unit boundaries.'],
  ['部分文字没有可识别的标题，已自动分段并生成段名，请核对范围。', 'Sections without headings were split and named automatically. Check their ranges.'],
  ['超长标题已缩短，请核对原始标题。', 'Long headings were shortened. Check the originals.'],
  ['正文超过 300 万字符，已在完整行处截断。', 'The text was cut at the last full line within 3 million characters.'],
  ['已跳过无效、过长、可能含凭据或非 HTTP(S) 的链接。', 'Skipped invalid, long, non-HTTP(S) or potentially sensitive links.'],
  ['已跳过嵌套超过 128 层的页面内容。', 'Skipped page elements more than 128 levels deep.'],
  ['部分表格缺少明确的主题列，已按行推断标题，请核对。', 'Check titles inferred from rows with no clear topic column.'],
  ['课表中缺少主题或标为停课的行仅保留在正文。', 'Cancelled classes and rows without a topic remain in the text only.'],
  ['按页面标题或列表推断单元，请核对顺序和范围。', 'Check the order and ranges inferred from headings or lists.'],
  ['页面地址无效或可能含凭据，无法解析相对链接。', 'Relative links could not be resolved. Check the source URL for errors or credentials.'],
  ['部分标题、目标或链接文字过长，已截短。', 'Some long titles, objectives or link labels were shortened.'],
  ['未识别到课程单元，请检查是否为课表页或需要脚本加载内容。', 'No units found. Use a schedule page with the course content in its HTML.'],
  ['仅提取前 300 个单元，其余内容请查看正文。', 'Only the first 300 units were extracted. Check the original text for the rest.'],
  ['每个单元仅保留前 30 个不同的链接。', 'Only the first 30 distinct links per unit were kept.'],
])

export function mountCampus({ root, call, courseId, sessionId, language, initialUnit, location = {}, newCourseId, onCreated, showExample, demo, onSwitch, onNavigate, onStudy, onSelect }) {
  const en = language === 'en'
  const t = (zh, english) => en ? english : zh
  const localize = text => en ? guidance.get(text) ?? text.replace(/^已将 (\d+) 个单元合并为 300 个，保留每组首个标题和完整行范围。$/,
    '$1 units were grouped into 300, keeping the first title and full line range of each group.') : text
  const lines = ({ line, endLine }) => t('原文行 ', 'Source lines ') + line + (line === endLine ? '' : '–' + endLine)
  const request = (name, data) => call('curriculum_' + name, { courseId, sessionId, ...data })
  const box = el('div', '', 'campus')
  box.lang = t('zh-CN', 'en')
  const alert = el('div', '', 'campus-error'), status = el('div', '', 'campus-status'), panel = el('fieldset', '', 'campus-panel')
  alert.setAttribute('role', 'alert')
  status.setAttribute('role', 'status')
  box.append(alert, status, panel)
  root.replaceChildren(box)
  let releaseChat, releaseProgress
  const mounted = () => root.contains(box)
  const errors = {
    invalid: t('请检查资料名称、原文和地址。', 'Check the title, source text and URL.'),
    capacity: t('资料超出容量，请缩短后重试。', 'Source too large. Try a shorter selection.'),
    conflict: t('课程已有变化，请重新载入。', 'The course has changed. Reload to see the latest version.'),
    corrupt: t('资料未通过校验，请检查备份。', 'Source validation failed. Check the local backup.'),
    busy: t('本机正在保存其他修改，请稍后重试。', 'Another change is being saved. Try again shortly.'),
    empty: t('没有提取到文字。扫描件请先识别文字。', 'No text found. Use OCR for scanned documents.'),
    timeout: t('读取超时，请选择较少的页面。', 'Reading timed out. Try fewer pages.'),
  }
  function report(text, retry) {
    alert.textContent = text
    if (retry) alert.append(button('reload', t('重新载入', 'Reload'), retry))
    alert.scrollIntoView({ block: 'nearest' })
  }
  async function run(message, task, retry) {
    if (panel.disabled || !mounted()) return
    alert.replaceChildren()
    status.textContent = message
    panel.disabled = true
    try { await task() } catch (error) {
      if (!mounted()) return
      const code = issue(error)
      report(errors[code] ?? t('操作失败，请检查本机服务。', 'Request failed. Check the local service.'),
        retry ?? (code === 'conflict' ? load : null))
    } finally {
      panel.disabled = false
      status.textContent = ''
    }
  }
  function load() {
    return run(t('正在读取课程…', 'Opening course…'), async () => {
      let data
      try { if (courseId) data = await request('open') } catch (error) {
        if (issue(error) !== 'not_found') throw error
      }
      if (!mounted()) return
      if (data) workspace(data)
      else {
        const editor = importer()
        if (showExample) await previewExample(editor)
      }
    }, load)
  }
  function warnings(items, expanded) {
    const notes = el('details', '', 'campus-notes')
    notes.hidden = !items?.length
    notes.open = expanded
    if (!notes.hidden) notes.append(el('summary', t('识别提示', 'Import notes') + ' · ' + items.length),
      ...items.map(item => el('p', localize(item))))
    return notes
  }
  function links(items) {
    const list = el('div', '', 'campus-links')
    for (const link of items ?? []) {
      const url = safeLink(link.url)
      if (!url) continue
      const a = el('a', link.label || url.hostname)
      a.href = url.href
      a.title = url.href
      a.target = '_blank'
      a.rel = 'noopener noreferrer'
      a.append(el('small', [link.kind, url.hostname, '↗'].filter(Boolean).join(' · ')))
      list.append(a)
    }
    return list
  }

  async function previewExample(editor) {
    const input = { kind: 'textbook', title: cs336.title, content: cs336.content }
    const data = await request('preview', input)
    if (mounted()) review(data, input, editor)
  }
  function importer() {
    const editor = el('div', '', 'campus-card campus-editor')
    const file = field('input', 'file'), kind = field('select', 'kind')
    const title = field('input', 'title'), url = field('input', 'url'), content = field('textarea', 'content')
    kind.add(new Option(t('教材或讲义', 'Textbook or notes'), 'textbook'))
    kind.add(new Option(t('课程网页', 'Course website'), 'website'))
    file.type = 'file'
    file.accept = '.txt,.md,.markdown,.pdf,.html,.htm'
    title.maxLength = 160
    title.placeholder = t('讲义或教材的名称', 'Source title')
    url.type = 'url'
    url.placeholder = t('粘贴公开课程网页的 HTTPS 地址', 'Public HTTPS course URL')
    url.maxLength = 2048
    content.rows = 8
    for (const input of [title, url, content]) {
      input.autocomplete = 'off'
      input.spellcheck = false
    }
    const fetchSite = button('fetch', t('联网读取网页', 'Fetch online'), () => {
      const address = safeLink(url.value.trim())
      if (address?.protocol !== 'https:') return report(t('联网读取仅支持公开的 HTTPS 网址。', 'Online import requires a public HTTPS URL.'))
      if (content.value && !confirm(t('用网页源码替换当前正文？', 'Replace the current text with the page source?'))) return
      run(t('正在联网读取网页…', 'Fetching page…'), async () => {
        try {
          const result = await call('site_fetch', { url: url.value.trim() })
          if (!mounted()) return
          content.value = result.content
          content.oninput()
          if (!title.value.trim()) title.value = address.hostname.slice(0, 160)
        } catch {
          if (mounted()) report(t('无法读取此页，请核对地址，或手动粘贴 HTML 源码。', 'Could not fetch this page. Check the address or paste the HTML manually.'))
        }
      })
    })
    const source = row(label(t('原网页地址', 'Source page URL'), url), fetchSite,
      el('small', t('仅在点击后访问公开 HTTPS 地址。不携带 Cookie，不跟随重定向。',
        'Only the button requests a public HTTPS page. No cookies or redirects.')))
    source.classList.add('campus-source')
    const help = el('p'), size = el('small')
    kind.onchange = () => {
      source.hidden = kind.value !== 'website'
      help.textContent = source.hidden
        ? t('选取 PDF、UTF-8 文本或 Markdown，也可以直接粘贴正文。', 'Choose a PDF, UTF-8 text or Markdown file, or paste the text below.')
        : t('选取已保存的 HTML、粘贴网页源码，或从公开网址读取。', 'Choose a saved HTML file, paste its source or fetch a public page.')
      content.placeholder = source.hidden ? t('粘贴讲义正文，保留章节标题', 'Paste the text with its headings') : t('粘贴网页 HTML', 'Paste HTML')
    }
    kind.onchange()
    content.oninput = () => {
      size.textContent = content.value.length.toLocaleString(box.lang) + ' / 3,000,000'
      size.classList.toggle('campus-over', content.value.length > limit)
    }
    content.oninput()
    file.onchange = () => {
      const picked = file.files[0]
      file.value = ''
      if (!picked || (content.value && !confirm(t('替换当前草稿？', 'Replace this draft?')))) return
      run(t('正在本机读取文件…', 'Reading locally…'), async () => {
        const pdf = /\.pdf$/i.test(picked.name)
        if (!/\.(txt|md|markdown|html?|pdf)$/i.test(picked.name)) return report(t('文件格式不支持。', 'Unsupported file type.'))
        if (!pdf && picked.size > limit * 4 + 3) throw new Error('capacity')
        let text
        try {
          text = pdf ? await extractPdf(picked, true) : new TextDecoder('utf-8', { fatal: true }).decode(await picked.arrayBuffer())
        } catch (error) {
          if (!mounted()) return
          if (!pdf) return report(t('请使用 UTF-8 编码。', 'Use a UTF-8 text file.'))
          if (error.message === 'capacity') return report(t('PDF 上限为 64 MiB、1200 页、300 万字符。', 'PDF limit is 64 MiB, 1,200 pages and 3 million characters.'))
          return report(errors[error.message] ?? t('无法提取 PDF，请粘贴正文。', 'Cannot read this PDF. Paste the text instead.'))
        }
        if (!mounted()) return
        if (text.length > limit) throw new Error('capacity')
        if (!text.trim() || text.includes('\0')) throw new Error('empty')
        kind.value = /\.html?$/i.test(picked.name) ? 'website' : 'textbook'
        kind.onchange()
        title.value = picked.name.replace(/\.[^.]+$/, '').slice(0, 160)
        content.value = text
        content.oninput()
      })
    }
    const preview = button('preview', t('预览课程目录 →', 'Preview outline →'), () => {
      const input = { kind: kind.value, title: title.value.trim(), content: content.value }
      if (input.kind === 'website') input.url = url.value.trim()
      if (!input.title || !input.content.trim()) return report(t('请填写名称和正文。', 'Enter a title and source text.'))
      if (input.kind === 'website' && !safeLink(input.url)) return report(t('请填写不含凭据的 HTTP(S) 地址。', 'Enter an HTTP(S) URL without credentials.'))
      if (input.content.length > limit) return report(errors.capacity)
      run(t('正在识别单元…', 'Identifying units…'), async () => {
        try {
          const data = courseId ? await request('preview', input) : await call('curriculum_draft', input)
          if (mounted()) review(data, input, editor)
        } catch (error) {
          if (input.kind !== 'website' || issue(error) !== 'invalid') throw error
          if (mounted()) report(t('请核对网页地址和源码。应包含可识别的课表、标题或列表，且地址不能含访问凭据。',
            'Check the URL and source. Use a URL without credentials and HTML with a schedule, headings or a list of units.'))
        }
      })
    }, 'cta')
    const example = button('cs336', t('预览 CS336 示例', 'Preview CS336'), () => {
      run(t('正在整理示例…', 'Preparing example…'), () => previewExample(editor))
    })
    const sample = row(el('strong', 'Stanford CS336'), example)
    sample.classList.add('campus-sample')
    sample.append(el('small', t('按 2026 年春季课表编排的 19 节中文导读，由 Teacher 编写。确认导入后才会保存。', '19 Chinese study notes by Teacher following the Spring 2026 schedule. Saved only after confirmation.')))
    editor.append(el('h2', t('导入课程资料', 'Import course material')), ...(demo ? [sample] : []), help,
      row(label(t('资料类型', 'Source type'), kind), label(t('本地文件（可选）', 'Local file (optional)'), file)),
      label(t('资料名称', 'Title'), title), source, label(t('正文或 HTML 源码', 'Text or HTML source'), content),
      row(size, preview), el('small', t('资料在本机处理。导入前请移除隐私信息和访问凭据。', 'Processed locally. Remove private information and credentials before importing.')))
    panel.replaceChildren(editor)
    return editor
  }

  function review(data, input, editor) {
    const card = el('div', '', 'campus-card campus-editor')
    const list = el('ol', '', 'campus-preview')
    for (const unit of data.units) {
      const li = el('li')
      li.append(el('strong', unit.title), el('small', t('层级 ', 'Level ') + unit.level + ' · ' + lines(unit)),
        el('p', localize(unit.objective)), links(unit.links))
      list.append(li)
    }
    const example = input.content === cs336.content
    const back = button('preview-back', example ? t('← 返回导入', '← Back') : t('← 修改资料', '← Edit source'), () => {
      alert.replaceChildren()
      panel.replaceChildren(editor)
      editor.scrollIntoView({ block: 'nearest' })
    })
    const reviewed = field('input', 'reviewed')
    reviewed.type = 'checkbox'
    const check = label(t(courseId ? '我已核对目录和来源。导入后如需更换资料，须新建课程。' : '我已核对目录和来源。确认后将以资料名称新建课程。',
      'I checked the outline and source. Changing the source later requires a new course.'), reviewed)
    check.prepend(reviewed)
    const apply = button('apply', t('确认导入', 'Confirm import'), () => {
      if (!reviewed.checked || !data.units.length) return
      run(t('正在导入…', 'Importing…'), async () => {
        if (!courseId) {
          const created = await call('start', { goal: input.title, courseId: newCourseId() })
          courseId = created.courseId
          sessionId = created.sessionId
          if (mounted()) onCreated(created)
        }
        // The persisted edition must use the token scoped to its real owner.
        const token = data.token ?? (await request('preview', input)).token
        const saved = await request('apply', { ...input, token, reviewed: true })
        if (!mounted()) return
        const result = saved?.track ? saved : await request('open')
        if (mounted()) workspace(result)
      }, load)
    }, 'cta')
    reviewed.disabled = !data.units.length || Boolean(courseId && !data.token)
    apply.disabled = true
    reviewed.onchange = () => { apply.disabled = !reviewed.checked }
    card.append(row(el('h2', data.title), back), el('p', [input.url, t('共 ' + data.units.length + ' 个单元', data.units.length + ' units')].filter(Boolean).join(' · ')),
      ...(example ? [el('p', cs336.content.split('\n').slice(1, 5).join('\n')), links([cs336.source])] : []),
      warnings(data.warnings, true), list, row(check, apply))
    panel.replaceChildren(card)
    card.scrollIntoView({ block: 'nearest' })
  }

  function workspace(data) {
    if (!data.units.length) return report(t('没有可读单元。', 'No units to read.'), load)
    const reasons = {
      starred: t('已收藏', 'Starred'), review: t('待复习', 'Due for review'),
      prerequisite: t('先修单元', 'Prerequisite'), next: t('建议下一步', 'Next up'),
      completed: t('已完成', 'Completed'),
    }
    let selected = data.units.find(unit => unit.id === (initialUnit ?? data.focus)) ??
      data.units.find(unit => unit.reason === 'review' || !unit.completed) ?? data.units[0]
    const head = el('header', '', 'campus-head')
    const meter = el('progress'), count = el('small')
    meter.setAttribute('aria-label', t('共享进度', 'Shared progress'))
    const toggle = el('div', '', 'campus-toggle')
    for (const track of ['official', 'personal']) {
      const name = track === 'official' ? t('原始顺序', 'Official order') : t('个性化顺序', 'Personal order')
      const option = button(track, name, () => {
        if (track !== data.track) update({ track }, option)
      }, '')
      option.dataset.track = track
      toggle.append(option)
    }
    const progress = row(count, meter)
    if (data.url) progress.append(links([{ label: t('课程原网页', 'Source page'), url: data.url }]))
    const banner = el('div', '', 'campus-cover')
    const example = data.title === cs336.title && data.units.length === cs336.lessons.length &&
      data.units.every(u => cs336.lessons[Number(u.id.slice(1)) - 1]?.[0] === u.title)
    const eyebrow = el('span', example ? 'Stanford CS336 · 2026 春' : t('课程路线', 'Course roadmap'), 'campus-eyebrow')
    eyebrow.prepend(icon('M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14'))
    const intro = el('div', '', 'campus-intro')
    intro.append(eyebrow, el('h2', example ? data.title.split(' · ').at(-1) : data.title))
    if (example) intro.append(links([cs336.source]))
    banner.append(intro)
    head.append(banner, warnings(data.warnings, false))
    const layout = el('div', '', 'campus-layout guide-folded')
    const outline = el('nav', '', 'campus-card campus-outline')
    const search = field('input', 'search'), list = el('div', '', 'campus-list')
    outline.setAttribute('aria-label', t('课程目录', 'Course outline'))
    search.type = 'search'
    search.placeholder = t('搜索单元或知识点', 'Find a unit or topic')
    search.setAttribute('aria-label', search.placeholder)
    search.oninput = drawList
    const browse = button('browse', t('课程目录', 'Course outline'), () => {
      const opened = browse.getAttribute('aria-expanded') === 'true'
      browse.setAttribute('aria-expanded', String(!opened))
    }, '')
    browse.setAttribute('aria-expanded', 'false')
    browse.setAttribute('aria-controls', 'campus-navigator')
    browse.prepend(icon('M9 6h12M9 12h12M9 18h12M3 6h1m-1 6h1m-1 6h1'))
    browse.append(icon('m6 9 6 6 6-6'))
    const navigator = field('div', 'navigator')
    const find = el('div', '', 'campus-find')
    find.append(icon('M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0zM16 16l5 5'), search)
    const navHead = row(el('strong', t('主教材', 'Textbook')), el('small', data.units.length + t(' 个单元', ' units')))
    toggle.setAttribute('aria-label', t('学习顺序，共享进度', 'Study order, shared progress'))
    navigator.append(navHead, toggle, find, list)
    outline.append(browse, head, progress, navigator)
    const detail = el('div', '', 'campus-detail')
    const reader = el('article', '', 'campus-card campus-reader')
    const tools = el('div', '', 'campus-tools')
    const companion = field('aside', 'companion')
    companion.setAttribute('aria-label', t('学习助手', 'Study companion'))
    const drawer = el('dialog', '', 'companion-drawer')
    drawer.setAttribute('aria-label', companion.getAttribute('aria-label'))
    const narrow = matchMedia('(max-width: 1099px)')
    const close = button('close-guide', '', () => {
      if (drawer.open) drawer.close()
      else {
        layout.classList.add('guide-folded')
        launch.focus()
      }
    }, '')
    close.setAttribute('aria-label', t('收起学习助手', 'Hide companion'))
    close.append(icon('M4 4h16v16H4zM14 4v16M8 9l3 3-3 3'))
    const name = el('strong', t('学习助手', 'Study companion'))
    name.prepend(icon('m10 4 2.3 6.7L19 13l-6.7 2.3L10 22l-2.3-6.7L1 13l6.7-2.3zM19 2v6m-3-3h6'))
    const bar = row(name, close)
    bar.classList.add('companion-header')
    companion.append(bar)
    const launch = button('guide', t('学习助手', 'Companion'), () => {
      releaseChat?.()
      layout.classList.remove('guide-folded')
      if (narrow.matches) {
        drawer.append(companion)
        drawer.showModal()
      }
      close.focus({ preventScroll: true })
    }, '')
    launch.prepend(icon('M4 4h16v16H4zM14 4v16M10 9l-3 3 3 3'))
    launch.setAttribute('aria-controls', companion.id)
    drawer.onclose = () => {
      layout.classList.add('guide-folded')
      layout.append(companion)
      if (mounted() && narrow.matches) launch.focus()
    }
    drawer.onclick = event => { if (event.target === drawer) drawer.close() }
    const decrease = button('smaller', 'A−', () => resize(readingSize - 1), '')
    const increase = button('larger', 'A+', () => resize(readingSize + 1), '')
    const reset = button('font', '', () => resize(defaultSize), '')
    for (const [btn, tooltip] of [[decrease, t('缩小字号', 'Smaller text')], [increase, t('放大字号', 'Larger text')],
      [reset, t('恢复默认字号', 'Reset font size')]]) {
      btn.title = tooltip
      btn.setAttribute('aria-label', tooltip)
    }
    function resize(size, remember = true) {
      readingSize = Math.min(maxSize, Math.max(minSize, size))
      box.style.setProperty('--reader-size', readingSize + 'px')
      reset.textContent = readingSize + ' px'
      decrease.disabled = readingSize <= minSize
      increase.disabled = readingSize >= maxSize
      if (remember) {
        try { localStorage.setItem('teacher.reader.font', String(readingSize)) } catch { /* Use this tab only. */ }
      }
    }
    resize(readingSize, false)
    const ask = button('btw', t('顺便问', 'Ask aside'), () => {
      if (releaseChat) return dismiss()
      const body = reader.querySelector('#campus-text')
      const excerpt = selectedText(body)
      const chat = el('dialog', '', 'reader-chat')
      chat.setAttribute('aria-label', ask.textContent)
      bubble.hidden = true
      const anchor = excerpt ? getSelection().getRangeAt(0).getBoundingClientRect() : null
      panel.append(chat)
      ask.setAttribute('aria-expanded', 'true')
      if (narrow.matches || box.classList.contains('is-reading')) chat.showModal()
      else chat.show()
      chat.oncancel = event => { event.preventDefault(); dismiss() }
      const dispose = mountChat(chat, { call, icon, courseId, sessionId, unit: selected, units: data.units,
        body, excerpt, anchor, file: activeFile, onSave: note => ws.save(note),
        onCodex: () => ws.continue(), close: dismiss })
      releaseChat = () => {
        releaseChat = null
        dispose()
        chat.close()
        chat.remove()
        ask.setAttribute('aria-expanded', 'false')
      }
    }, '')
    function dismiss() {
      releaseChat?.()
      ask.focus({ preventScroll: true })
    }
    ask.onmousedown = event => event.preventDefault()
    ask.setAttribute('aria-expanded', 'false')
    const toolbar = row(row(decrease, reset, increase), ask, launch)
    toolbar.classList.add('reading-toolbar')
    detail.append(toolbar, reader)
    layout.append(outline, detail, companion)
    panel.replaceChildren(layout, drawer)

    let activeFile = null
    const ws = mountWorkspace({ layout, outline, call, courseId, sessionId, units: data.units,
      onNavigate, onSwitch, choose, showFile })
    const codex = button('codex', '在 Codex 继续学习 ↗', () => ws.continue(), 'cta')
    document.querySelector('.mast').append(codex)
    const bubble = button('ask-selection', '顺便问', () => ask.click(), 'cta')
    bubble.hidden = true
    bubble.onmousedown = event => event.preventDefault()
    panel.append(bubble)
    const listeners = new AbortController()
    const hideBubble = () => { bubble.hidden = true }
    document.addEventListener('selectionchange', () => {
      const body = reader.querySelector('#campus-text')
      if (releaseChat || !body || !selectedText(body)) return hideBubble()
      const rect = getSelection().getRangeAt(0).getBoundingClientRect()
      bubble.style.left = Math.max(8, Math.min(innerWidth - 88, rect.left + rect.width / 2 - 36)) + 'px'
      bubble.style.top = (rect.top > 54 ? rect.top - 40 : rect.bottom + 5) + 'px'
      bubble.hidden = false
    }, { signal: listeners.signal })
    document.addEventListener('scroll', hideBubble, { signal: listeners.signal, capture: true })

    function showFile(file) {
      if (!mounted()) return
      releaseChat?.()
      activeFile = file
      browse.setAttribute('aria-expanded', 'false')
      layout.classList.add('guide-folded')
      launch.hidden = star.hidden = true
      kicker.textContent = file.title
      const text = field('div', 'text')
      text.dataset.offset = '0'
      text.tabIndex = 0
      text.className = 'doc-reader'
      const headings = renderDocument(text, file.content, { kind: file.kind })
      reader.replaceChildren(...(headings.length ? [] : [el('h3', file.title)]), text)
      ws.setDocument({ file, headings })
      drawList()
      detail.scrollTop = 0
      reader.focus({ preventScroll: true })
      reader.scrollIntoView({ block: 'nearest' })
    }

    function drawList() {
      const query = search.value.trim().toLowerCase()
      const items = []
      let current
      for (const [i, unit] of data.units.entries()) {
        if (!(unit.title + ' ' + unit.topic).toLowerCase().includes(query)) continue
        const item = el('button', '', 'campus-unit')
        item.type = 'button'
        item.dataset.unitId = unit.id
        if (data.track === 'official') item.dataset.level = unit.level
        item.onclick = () => choose(unit)
        if (!activeFile && unit.id === selected.id) {
          item.setAttribute('aria-current', 'step')
          current = item
        }
        const number = el('span', unit.completed ? '✓' : String(i + 1).padStart(2, '0'), 'campus-number')
        if (unit.completed) {
          number.classList.add('campus-done')
          number.setAttribute('aria-label', t('已完成', 'Completed'))
        }
        const title = el('span', unit.title)
        const why = reasons[unit.reason] ?? unit.reason
        if (why && data.track === 'personal' && ['review', 'prerequisite'].includes(unit.reason)) title.append(el('small', why))
        item.append(number, title)
        if (unit.starred) item.append(el('span', '★', 'campus-bookmark'))
        items.push(item)
      }
      list.replaceChildren(...(items.length ? items : [el('p', t('没有匹配的单元。', 'No matching units.'))]))
      if (current && !query) {
        const top = current.offsetTop
        if (top < list.scrollTop || top + current.offsetHeight > list.scrollTop + list.clientHeight) {
          list.scrollTop = top - list.clientHeight / 3
        }
      }
    }
    function choose(unit, offset = 0) {
      unit = data.units.find(row => row.id === unit?.id)
      if (!unit) return
      alert.replaceChildren()
      browse.setAttribute('aria-expanded', 'false')
      selected = unit
      showUnit(offset)
      detail.scrollTop = 0
      reader.focus({ preventScroll: true })
      const top = reader.getBoundingClientRect().top
      if (top < toolbar.offsetHeight || top > window.innerHeight / 2) reader.scrollIntoView({ block: 'start' })
    }
    const kicker = el('small', '', 'campus-kicker'), heading = el('h3'), objective = el('p', '', 'campus-goal')
    const star = button('star', '', () => update({ unitId: selected.id, starred: !selected.starred }, star))
    const complete = field('small', 'complete')
    const study = button('study', t('学习本单元 →', 'Study unit →'), () => {
      run(t('正在切换课堂…', 'Opening lesson…'), async () => {
        const unitId = selected.id
        const result = await request('update', { revision: data.revision, focus: unitId })
        if (!mounted()) return
        data = result
        selected = data.units.find(unit => unit.id === unitId)
        refresh()
        onStudy(selected)
      })
    }, 'cta')
    const clear = button('clear', t('取消课堂聚焦', 'Clear focus'), () => update({ focus: null }, study))
    const topic = field('input', 'topic')
    topic.maxLength = 80
    topic.spellcheck = false
    topic.autocomplete = 'off'
    topic.placeholder = '填写知识点 ID'
    const save = button('save', t('保存关联', 'Save topic'), () => {
      if (!topicId.test(topic.value.trim())) {
        report(t('知识点 ID 须以小写字母或数字开头，可包含点、下划线和连字符。',
          'Start the topic ID with a lowercase letter or digit. Use lowercase letters, digits, dots, underscores or hyphens.'))
        topic.focus()
        return
      }
      update({ unitId: selected.id, topic: topic.value.trim() }, topic)
    })
    const drafts = new Map()
    topic.oninput = () => {
      save.disabled = topic.value.trim() === selected.topic
      study.disabled = settings.open && !save.disabled
      if (save.disabled) drafts.delete(selected.id)
      else drafts.set(selected.id, topic.value)
    }
    topic.onkeydown = event => {
      if (!event.isComposing && event.key === 'Enter') save.click()
    }
    const settings = field('details', 'settings')
    const settingsTitle = el('summary', t('知识点关联', 'Topic mapping'))
    settingsTitle.prepend(icon('M10 14a5 5 0 0 0 7 0l4-4a5 5 0 0 0-7-7l-2 2M14 10a5 5 0 0 0-7 0l-4 4a5 5 0 0 0 7 7l2-2'))
    settings.append(settingsTitle,
      row(label(t('知识点 ID', 'Knowledge topic ID'), topic), save),
      el('small', t('更改关联后，历史记录和已授权的回答仍保留在原知识点。', 'Changing the topic keeps history and sharing permissions under the old ID.')))
    const focus = button('reading', '', () => {
      setReading(!box.classList.contains('is-reading'))
      reader.scrollIntoView({ block: 'start' })
    }, 'plain')
    function setReading(enabled) {
      releaseChat?.()
      box.classList.toggle('is-reading', enabled)
      focus.setAttribute('aria-pressed', String(enabled))
      focus.title = enabled ? t('退出专注阅读', 'Exit reading mode') : t('专注阅读', 'Reading mode')
      focus.setAttribute('aria-label', focus.title)
      focus.replaceChildren(icon(enabled
        ? 'M9 3v6H3m12-6v6h6M3 15h6v6m6 0v-6h6'
        : 'M9 4H4v5m11-5h5v5M4 15v5h5m6 0h5v-5'))
      if (enabled) focus.append(t('退出专注', 'Exit'))
    }
    setReading(false)
    panel.onkeydown = event => {
      if (event.key === 'Escape' && releaseChat) {
        event.preventDefault()
        dismiss()
        return
      }
      if (event.key === 'Escape' && box.classList.contains('is-reading')) {
        setReading(false)
        focus.focus()
      }
    }
    const meta = row(kicker, row(star, focus))
    toolbar.prepend(meta)
    settings.ontoggle = () => { study.disabled = settings.open && drafts.has(selected.id) }
    const actions = row(study, complete, clear)
    actions.classList.add('campus-actions')
    const privacy = el('small', t('课堂助手将获取单元与知识点 ID，原文按需读取。', 'Your tutor receives IDs. Text is retrieved on request.'), 'campus-privacy')
    study.setAttribute('aria-describedby', 'campus-privacy')
    privacy.id = 'campus-privacy'
    tools.append(heading)
    const nav = el('div', '', 'unit-switch')
    const index = () => data.units.indexOf(selected)
    const before = button('before', t('上一节', 'Previous'), () => choose(data.units[index() - 1]), '')
    const after = button('after', t('下一节', 'Next'), () => choose(data.units[index() + 1]), '')
    before.prepend(icon('m15 6-6 6 6 6'))
    after.append(icon('m9 6 6 6-6 6'))
    nav.append(before, settings, after)
    const resources = el('div')
    reader.tabIndex = -1
    function refresh() {
      for (const btn of toggle.children) btn.setAttribute('aria-pressed', String(btn.dataset.track === data.track))
      meter.max = data.units.length
      meter.value = data.units.filter(unit => unit.completed).length
      count.textContent = t('已完成 ', 'Completed ') + meter.value + ' / ' + meter.max + t(' 单元', ' units')
      before.disabled = index() === 0
      after.disabled = index() === data.units.length - 1
      before.title = data.units[index() - 1]?.title ?? ''
      after.title = data.units[index() + 1]?.title ?? ''
      before.hidden = after.hidden = data.units.length === 1
      drawList()
      if (!activeFile) kicker.replaceChildren(el('b', t('单元 ', 'Unit ') + String(index() + 1).padStart(2, '0')), el('span', lines(selected)))
      heading.textContent = selected.title
      clear.hidden = selected.id !== data.focus
      objective.textContent = localize(selected.objective)
      star.replaceChildren(icon('M6 4q0-1 1-1h10q1 0 1 1v17l-6-4-6 4z'), selected.starred ? t('已收藏', 'Saved') : t('收藏', 'Save'))
      complete.textContent = selected.completed ? t('✓ 主会话已标记完成', '✓ Completed in main session')
        : t('完成进度由主会话更新', 'Progress updates in the main session')
      star.setAttribute('aria-pressed', String(selected.starred))
      star.setAttribute('aria-label', selected.starred ? t('取消收藏', 'Remove bookmark') : t('收藏', 'Bookmark'))
      topic.value = drafts.get(selected.id) ?? selected.topic
      topic.oninput()
    }
    function extras() {
      const container = field('div', 'extras')
      companion.replaceChildren(bar, container)
      companion.scrollTop = 0
      onSelect?.(selected, container, async change => {
        const unitId = selected.id
        const result = await request('link', { ...change, revision: data.revision, unitId })
        if (!mounted() || data.revision >= result.revision) return
        data = result
        selected = data.units.find(unit => unit.id === selected.id)
        refresh()
        if (selected.id === unitId) {
          resources.replaceChildren(links(selected.links))
          return selected.links
        }
      })
    }
    async function update(change, focus) {
      await run(t('正在保存…', 'Saving…'), async () => {
        const result = await request('update', { revision: data.revision, ...change })
        if (!mounted()) return
        data = result
        selected = data.units.find(unit => unit.id === selected.id)
        if (change.topic) drafts.delete(selected.id)
        refresh()
        if (change.topic) extras()
      })
      if (mounted()) focus.focus({ preventScroll: true })
    }
    function showUnit(offset = 0) {
      activeFile = null
      launch.hidden = star.hidden = false
      releaseChat?.()
      const excerpt = el('section', '', 'campus-excerpt')
      settings.open = drafts.has(selected.id)
      resources.replaceChildren(links(selected.links))
      reader.replaceChildren(tools, excerpt, resources, objective, actions, privacy, nav)
      refresh()
      ws.setDocument({ unit: selected, headings: [] })
      read(selected, excerpt, example, offset, headings => ws.setDocument({ unit: selected, headings }))
      extras()
    }
    if (location.fileId) {
      refresh()
      ws.openFile(location.fileId).then(() => { if (mounted() && !activeFile) showUnit() })
    } else showUnit(location.offset)
    // A host may mark a unit while the learner is in another window. Keep
    // the current page, draft and open BTW intact when refreshing bookmarks.
    releaseProgress?.()
    let listening = true
    async function syncProgress() {
      if (document.hidden || panel.disabled || !mounted()) return
      try {
        const next = await request('open')
        if (!listening || !mounted() || panel.disabled || next.revision <= data.revision) return
        const unit = next.units.find(u => u.id === selected.id)
        if (!unit) return
        // Never acknowledge a concurrent metadata edit behind an open editor.
        const metadata = view => JSON.stringify([view.track, view.focus, view.units.map(
          ({ id, topic, starred, links }) => [id, topic, starred, links])])
        if (metadata(data) !== metadata(next)) return
        data = next
        selected = unit
        refresh()
      } catch { /* A failed read leaves the visible revision intact. */ }
    }
    window.addEventListener('focus', syncProgress)
    releaseProgress = () => {
      listeners.abort()
      codex.remove()
      ws.dispose()
      listening = false
      window.removeEventListener('focus', syncProgress)
    }
  }

  function read({ id: unitId, title }, excerpt, example, start, onHeadings) {
    const text = field('div', 'text')
    text.tabIndex = 0
    const info = el('small')
    info.setAttribute('role', 'status')
    let previousOffset, nextOffset
    const prev = button('prev', t('← 上一页', '← Previous'), () => page(previousOffset, -1))
    const next = button('next', t('下一页 →', 'Next →'), () => page(nextOffset, 1))
    const retry = button('retry', t('重试', 'Retry'))
    const pager = row(prev, info, retry, next)
    excerpt.append(text, pager)
    async function page(offset, step) {
      prev.disabled = next.disabled = retry.hidden = true
      info.textContent = t('正在读取原文…', 'Loading text…')
      try {
        const result = await request('unit', { unitId, offset })
        if (!mounted() || !panel.contains(excerpt)) return
        if (step) releaseChat?.()
        previousOffset = result.previousOffset
        nextOffset = result.nextOffset
        // Hide only a repeated Markdown heading. Preserve code, whitespace
        // and literal source characters without interpreting arbitrary HTML.
        const first = !offset && /^ {0,3}#{1,6}[ \t]+([^\n]+)\n+/.exec(result.text)
        const body = first && first[1].replace(/\s+#+\s*$/, '').trim() === title &&
          result.text.slice(first[0].length).trim() ? result.text.slice(first[0].length) : result.text
        if (example && !offset && body.trim() === cs336.lessons[Number(unitId.slice(1)) - 1].slice(1).join('\n\n')) {
          text.replaceChildren(...cs336.render(unitId, body.trim()))
          onHeadings([])
        } else {
          text.className = 'doc-reader'
          onHeadings(renderDocument(text, body))
        }
        text.dataset.offset = offset
        pager.hidden = !offset && result.nextOffset == null
        text.scrollTop = 0
        info.textContent = t('第 ' + result.pageNumber + ' 页', 'Page ' + result.pageNumber)
        if (step) {
          text.focus({ preventScroll: true })
          text.scrollIntoView({ block: box.classList.contains('is-reading') ? 'start' : 'nearest' })
        }
      } catch {
        if (!mounted() || !panel.contains(excerpt)) return
        info.textContent = t('读取失败', 'Could not load text')
        retry.hidden = false
        retry.onclick = () => page(offset, step)
      } finally {
        prev.disabled = previousOffset == null
        next.disabled = nextOffset == null
      }
    }
    page(start, 0)
  }
  load()
  return () => {
    releaseProgress?.()
    releaseChat?.()
    box.querySelector('dialog[open]')?.close()
    box.remove()
  }
}
