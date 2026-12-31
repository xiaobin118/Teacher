import { extractPdf } from './pdf.js'
import { readSlides } from './slides.js'

const limit = 3_000_000
const stem = name => name.replace(/\.[^.]+$/, '').replace(/[\r\n]/g, ' ').trim().slice(0, 160).toWellFormed()

export async function readMaterial(file) {
  if (/\.pdf$/i.test(file.name)) return extractPdf(file, true)
  if (/\.pptx$/i.test(file.name)) return readSlides(file)
  if (!/\.(txt|md|markdown|html?)$/i.test(file.name)) throw Error('format')
  if (file.size > 4 * limit + 3) throw Error('capacity')
  return new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
}

export function quickImport({ editor, manual, file, kind, title, url, content, preview, run, report, call, courseId }) {
  const quick = document.createElement('div')
  quick.className = 'quick-import'
  quick.innerHTML = `
    <div class="qi-session">
      <div><strong>资料已在 Codex 会话里？</strong>
      <p>直接说「把这份资料导入 Teacher，做成带自测的讲义」。</p></div>
      <button type="button" class="plain" id="qi-copy">复制指令</button>
    </div>
    <button type="button" id="qi-drop">
      <svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15V3m-5 5 5-5 5 5M4 14v6h16v-6"/></svg>
      <strong>拖入资料，或点击选择文件</strong>
      <small>PDF、PPTX、Markdown、TXT · 可多选，自动按顺序整理</small>
    </button>
    <div class="qi-row"><input id="qi-address" type="url" maxlength="2048" aria-label="公开课程或 GitHub 仓库地址" placeholder="粘贴 GitHub 仓库或课程网页链接">
      <button type="button" class="cta" id="qi-read">读取目录 →</button></div>
    <small>仅读取公开 HTTPS 网页或仓库 README。本机文件不会发送给外部模型。</small>
    <p role="status"></p>`
  editor.append(quick, manual)
  file.multiple = true
  file.accept += ',.pptx'
  const drop = quick.querySelector('#qi-drop')
  const status = quick.querySelector('p[role=status]')
  const address = quick.querySelector('#qi-address')
  const copy = quick.querySelector('#qi-copy')
  copy.onclick = async () => {
    const prompt = '请用 teacher_import 将本会话中我指定的资料整理成带章节和 checkpoint 自测的中文讲义，标注来源。' +
      (courseId ? '导入已有课程 courseId=' + courseId + '。' : '新建课程导入。') +
      '如果不确定是哪份资料，请先问我。导入后打开 Teacher。'
    try {
      await navigator.clipboard.writeText(prompt)
      status.textContent = '已复制。回到有资料的 Codex 会话，粘贴并发送。'
    } catch { status.textContent = prompt }
  }
  async function prepare(task) {
    if (content.value && !confirm('替换当前草稿？')) return
    let ready = false
    await run('正在整理资料…', async () => {
      try {
        const source = await task()
        if (!editor.isConnected) return
        if (!source.text.trim() || source.text.includes('\0')) throw Error('empty')
        if (source.text.length > limit) throw Error('capacity')
        title.value = source.title
        content.value = source.text
        kind.value = source.html ? 'website' : 'textbook'
        url.value = source.url ?? ''
        kind.onchange()
        content.oninput()
        manual.open = true
        ready = !source.html || !!source.url
        if (!ready) url.focus()
      } catch (error) {
        const messages = { format: '请选择 PDF、PPTX、Markdown 或 TXT。旧版 PPT 请先另存为 PPTX。',
          mixed: 'HTML 网页请单独导入。', capacity: '资料过大，请分批导入。每批最多 20 份、300 万字符。',
          empty: '没有可读文字。扫描件请先做文字识别。', timeout: '读取超时，请拆分文件重试。',
          remote: '无法读取。请核对公开地址，或让 Codex 从本地仓库整理后导入。' }
        report(messages[error.message] ?? '读取失败，请确认文件完整且未加密，文本使用 UTF-8 编码。')
      }
    })
    if (ready && editor.isConnected) preview.click()
  }
  function files(batch) {
    if (!batch.length) return
    prepare(async () => {
      if (batch.length > 20) throw Error('capacity')
      const html = batch.some(f => /\.html?$/i.test(f.name))
      if (html && batch.length > 1) throw Error('mixed')
      const parts = []
      let length = 0
      for (const f of batch) {
        const text = await readMaterial(f)
        if (!text.trim() || text.includes('\0')) throw Error('empty')
        length += text.length
        if (length > limit) throw Error('capacity')
        parts.push(batch.length === 1 ? text : '# ' + stem(f.name) + '\n\n' + text)
      }
      return { title: stem(batch[0].name).slice(0, 135).toWellFormed() +
        (batch.length > 1 ? ' 等 ' + batch.length + ' 份资料' : ''), text: parts.join('\n\n'), html }
    })
  }
  file.onchange = () => { const batch = Array.from(file.files); file.value = ''; files(batch) }
  drop.onclick = () => file.click()
  drop.ondragover = event => { event.preventDefault(); drop.classList.add('over') }
  drop.ondragleave = () => drop.classList.remove('over')
  drop.ondrop = event => {
    event.preventDefault()
    drop.classList.remove('over')
    files(Array.from(event.dataTransfer.files))
  }
  const fetch = quick.querySelector('#qi-read')
  fetch.onclick = () => {
    const raw = address.value.trim()
    if (!URL.canParse(raw) || new URL(raw).protocol !== 'https:') return report('请输入公开 HTTPS 链接。')
    prepare(async () => {
      const result = await call('site_fetch', { url: raw }).catch(() => { throw Error('remote') })
      return { title: result.repo || new URL(raw).hostname, html: !result.repo,
        text: result.content, url: result.repo ? undefined : raw }
    })
  }
  address.onkeydown = event => { if (event.key === 'Enter' && !event.isComposing) fetch.click() }
}
