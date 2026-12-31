import { quickImport } from './quick-import.js'
import { issue } from './campus-api.js'
import { safeLink } from './campus-model.js'
import { el, field, row, label, button } from './campus-ui.js'

const limit = 3_000_000

export async function showImporter({ api, call, sample, showExample, labels, notices, box, panel, alert,
  run, report, errors, mounted, load, workspace }) {
  const { t, lines, localize } = labels
  const { warnings, links } = notices
  async function previewExample(editor) {
    const input = { kind: 'textbook', title: sample.title, content: sample.content }
    const data = await api.preview(input)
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
          const result = await api.fetchSite(url.value.trim())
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
    const preview = button('preview', t('预览课程目录 →', 'Preview outline →'), () => {
      const input = { kind: kind.value, title: title.value.trim(), content: content.value }
      if (input.kind === 'website') input.url = url.value.trim()
      if (!input.title || !input.content.trim()) return report(t('请填写名称和正文。', 'Enter a title and source text.'))
      if (input.kind === 'website' && !safeLink(input.url)) return report(t('请填写不含凭据的 HTTP(S) 地址。', 'Enter an HTTP(S) URL without credentials.'))
      if (input.content.length > limit) return report(errors.capacity)
      run(t('正在识别单元…', 'Identifying units…'), async () => {
        try {
          const data = await api.draft(input)
          if (mounted()) review(data, input, editor)
        } catch (error) {
          if (input.kind !== 'website' || issue(error) !== 'invalid') throw error
          if (mounted()) report(t('请核对网页地址和源码。应包含可识别的课表、标题或列表，且地址不能含访问凭据。',
            'Check the URL and source. Use a URL without credentials and HTML with a schedule, headings or a list of units.'))
        }
      })
    }, 'cta')
    editor.append(el('h2', t('导入资料', 'Import materials')))
    if (sample) {
      const example = button('cs336', t('预览 CS336 示例', 'Preview CS336'), () => {
        run(t('正在整理示例…', 'Preparing example…'), () => previewExample(editor))
      })
      const previewRow = row(el('strong', 'Stanford CS336'), example)
      previewRow.classList.add('campus-sample')
      previewRow.append(el('small', t('按 2026 年春季课表编排的 19 节中文导读，由 Teacher 编写。确认导入后才会保存。', '19 Chinese study notes by Teacher following the Spring 2026 schedule. Saved only after confirmation.')))
      editor.append(previewRow)
    }
    const manual = el('details', '', 'qi-manual')
    manual.append(el('summary', t('粘贴正文或手动编辑', 'Paste or edit source')), help,
      row(label(t('资料类型', 'Source type'), kind), label(t('本地文件（可选）', 'Local file (optional)'), file)),
      label(t('资料名称', 'Title'), title), source, label(t('正文或 HTML 源码', 'Text or HTML source'), content),
      row(size, preview), el('small', t('资料在本机处理。导入前请移除隐私信息和访问凭据。', 'Processed locally. Remove private information and credentials before importing.')))
    quickImport({ editor, manual, file, kind, title, url, content, preview, run, report, call, courseId: api.courseId })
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
    const example = sample && input.content === sample.content
    const back = button('preview-back', example ? t('← 返回导入', '← Back') : t('← 修改资料', '← Edit source'), () => {
      alert.replaceChildren()
      panel.replaceChildren(editor)
      editor.scrollIntoView({ block: 'nearest' })
    })
    const reviewed = field('input', 'reviewed')
    reviewed.type = 'checkbox'
    const check = label(t(api.courseId ? '我已核对目录和来源。导入后如需更换资料，须新建课程。' : '我已核对目录和来源。确认后将以资料名称新建课程。',
      'I checked the outline and source. Changing the source later requires a new course.'), reviewed)
    check.prepend(reviewed)
    const apply = button('apply', t('确认导入', 'Confirm import'), () => {
      if (!reviewed.checked || !data.units.length) return
      run(t('正在导入…', 'Importing…'), async () => {
        const saved = await api.apply(input, data.token)
        if (!mounted()) return
        const result = saved?.track ? saved : await api.open()
        if (mounted()) workspace(result)
      }, load)
    }, 'cta')
    reviewed.disabled = !data.units.length || Boolean(api.courseId && !data.token)
    apply.disabled = true
    reviewed.onchange = () => { apply.disabled = !reviewed.checked }
    card.append(row(el('h2', data.title), back), el('p', [input.url, t('共 ' + data.units.length + ' 个单元', data.units.length + ' units')].filter(Boolean).join(' · ')),
      ...(example ? [el('p', sample.content.split('\n').slice(1, 5).join('\n')), links([sample.source])] : []),
      warnings(data.warnings, true), list, row(check, apply))
    panel.replaceChildren(card)
    card.scrollIntoView({ block: 'nearest' })
  }

  const editor = importer()
  if (sample && showExample) await previewExample(editor)
}
