import { mountWorkspace } from './workspace.js'
import { renderDocument } from './document.js'
import { cs336 } from './cs336.js'
import { mountChat, selectedText } from './reader-chat.js'
import { campusApi, issue } from './campus-api.js'
import { campusLabels, initialSelection, progressSelection, topicId } from './campus-model.js'
import { el, field, row, label, button, icon, campusNotices } from './campus-ui.js'
import { showImporter } from './campus-import.js'
import { readUnit } from './campus-reader.js'

const defaultSize = 14, minSize = 12, maxSize = 24
let readingSize = defaultSize
try {
  const saved = Number(localStorage.getItem('teacher.reader.font'))
  if (Number.isInteger(saved) && saved >= minSize && saved <= maxSize) readingSize = saved
} catch { /* Storage may be disabled in the host browser. */ }

export function mountCampus({ root, call, courseId, sessionId, language, initialUnit, location = {}, newCourseId, onCreated, showExample, demo, onSwitch, onNavigate, onStudy, onSelect }) {
  const labels = campusLabels(language)
  const notices = campusNotices(labels)
  const { t, localize, lines } = labels
  const { warnings, links } = notices
  const box = el('div', '', 'campus')
  box.lang = t('zh-CN', 'en')
  const alert = el('div', '', 'campus-error'), status = el('div', '', 'campus-status'), panel = el('fieldset', '', 'campus-panel')
  alert.setAttribute('role', 'alert')
  status.setAttribute('role', 'status')
  box.append(alert, status, panel)
  root.replaceChildren(box)
  let releaseChat, releaseProgress
  const mounted = () => root.contains(box)
  const api = campusApi({ call, courseId, sessionId, newCourseId, onCreated: created => {
    if (mounted()) onCreated(created)
  } })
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
      try { if (api.courseId) data = await api.open() } catch (error) {
        if (issue(error) !== 'not_found') throw error
      }
      if (!mounted()) return
      if (data) workspace(data)
      else await showImporter({ api, call, demo, showExample, labels, notices, box, panel, alert,
        run, report, errors, mounted, load, workspace })
    }, load)
  }

  function workspace(data) {
    const { courseId, sessionId } = api
    if (!data.units.length) return report(t('没有可读单元。', 'No units to read.'), load)
    const reasons = {
      starred: t('已收藏', 'Starred'), review: t('待复习', 'Due for review'),
      prerequisite: t('先修单元', 'Prerequisite'), next: t('建议下一步', 'Next up'),
      completed: t('已完成', 'Completed'),
    }
    let selected = initialSelection(data, initialUnit)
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
    const example = [cs336.title, cs336.guideTitle].includes(data.title) && data.units.length === cs336.lessons.length &&
      data.units.every(u => cs336.lessons[Number(u.id.slice(1)) - 1]?.[0] === u.title)
    const eyebrow = el('span', example ? 'Stanford CS336 · 2026 春' : t('课程路线', 'Course roadmap'), 'campus-eyebrow')
    eyebrow.prepend(icon('M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14'))
    const intro = el('div', '', 'campus-intro')
    intro.append(eyebrow, el('h2', example ? data.title.slice('CS336 · '.length) : data.title))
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
      if (file.kind === 'interactive') return onNavigate('studio', { courseId, fileId: file.id })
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
        const result = await api.update(data.revision, { focus: unitId })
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
        const result = await api.link(data.revision, unitId, change)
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
        const result = await api.update(data.revision, change)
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
      readUnit({ api, t, box, panel, mounted, dismiss: () => releaseChat?.() },
        selected, excerpt, example, offset, headings => ws.setDocument({ unit: selected, headings }))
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
        const next = await api.open()
        if (!listening || !mounted() || panel.disabled) return
        const unit = progressSelection(data, next, selected.id)
        if (!unit) return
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

  load()
  return () => {
    releaseProgress?.()
    releaseChat?.()
    box.querySelector('dialog[open]')?.close()
    box.remove()
  }
}
