const messages = {
  invalid: '请检查名称、ID、先修和摘录。摘录必须能在正文的同一行找到。',
  conflict: '个人图谱或预览已变化。草稿还在，请重新核对最新版本。',
  illegal: '暂时无法导入。请重新核对勾选项和先修关系。',
  capacity: '图谱或资料过大，请分段整理或减少勾选项。',
  busy: '本机图谱正在更新，请稍后再核对。',
  corrupt: '本机图谱未通过校验。请先检查备份。',
}
const idPattern = /^[a-z0-9][a-z0-9._-]{0,79}$/
const limit = 250000
class FieldError extends Error {}

function conceptCard(concept, number) {
  const card = document.createElement('section')
  card.dataset.concept = number
  // All information from the file, server and learner goes into text or value.
  card.innerHTML = `
    <label class="mat-include"><input type="checkbox" name="include" checked>导入第 ${number} 项</label>
    <small></small>
    <label>名称<input name="label" maxlength="100"></label>
    <label>知识点 ID<input name="id" maxlength="80" spellcheck="false"></label>
    <label class="mat-wide">直接先修 ID（可选）<input name="prerequisites" spellcheck="false" placeholder="多个 ID 用逗号分隔"></label>
    <label class="mat-wide">原文摘录<input name="quote" maxlength="180" placeholder="复制同一行中的原文，最多 180 字"></label>`
  for (const input of card.querySelectorAll('input:not([type=checkbox])')) {
    input.spellcheck = false
    input.autocomplete = 'off'
    const value = concept[input.name]
    input.value = Array.isArray(value) ? value.join(', ') : value ?? ''
  }
  return card
}

function readConcept(card, content) {
  const field = name => card.querySelector('[name=' + name + ']')
  const invalid = (name, text) => {
    const input = field(name)
    input.setAttribute('aria-invalid', 'true')
    input.focus()
    throw new FieldError('第 ' + card.dataset.concept + ' 项 · ' + text)
  }
  const id = field('id').value.trim(), label = field('label').value.trim(), quote = field('quote').value.trim()
  const prerequisites = [...new Set(field('prerequisites').value.split(/[,，\s]+/).filter(Boolean))]
  if (!label) invalid('label', '请填写名称。')
  if (!idPattern.test(id)) invalid('id', '请检查知识点 ID 的长度和字符。')
  if (prerequisites.length > 20 || !prerequisites.every(x => idPattern.test(x))) {
    invalid('prerequisites', '请检查先修 ID，每个知识点最多填 20 个。')
  }
  if (!quote || !content.includes(quote)) invalid('quote', '请从正文同一行复制一段原文作为摘录。')
  return { id, label, quote, prerequisites }
}

function describe(result) {
  const issues = []
  for (const [key, text] of [['conflicts', 'ID 重复或已存在'], ['missing', '缺少先修'], ['cycles', '循环依赖']]) {
    if (result[key].length) issues.push(text + ' · ' + result[key].join('、'))
  }
  if (result.overCapacity) issues.push('合并后将超过个人图谱的 200 个节点上限。')
  if (!result.concepts.length) issues.push('未识别出知识点。可以手动添加，或调整正文后重新提取。')
  return ['个人图谱版本 ' + result.revision + ' · 已核对 ' + result.concepts.length + ' 项', ...issues].join('\n')
}

export function openMaterials({ request, onSaved, extractPdf }) {
  const dialog = document.createElement('dialog')
  dialog.id = 'materials'
  dialog.setAttribute('aria-labelledby', 'material-heading')
  dialog.innerHTML = `
    <header><h2 id="material-heading">从资料整理知识点</h2>
      <button class="plain" id="material-close">关闭</button></header>
    <fieldset>
      <details id="material-source" open>
        <summary>来源与正文</summary>
        <p>请先移除私人信息。正文仅在本机处理，确认导入后会在个人图谱中保留来源、行号和摘录。</p>
        <label id="material-format">选择本地文件<input type="file" id="material-file"></label>
        <div class="mat-grid">
          <label>资料名称<input id="material-title" maxlength="100" spellcheck="false" autocomplete="off" placeholder="例如，操作系统笔记" autofocus></label>
          <label>章节或页码（可选）<input id="material-locator" maxlength="160" spellcheck="false" autocomplete="off" placeholder="例如，第 3 章，第 12 页"></label>
        </div>
        <label>正文<textarea rows="7" id="material-content" spellcheck="false" autocomplete="off"
          placeholder="粘贴正文或 Markdown，最多 25 万字符。优先提取标题和列表，未找到时尝试短行。"></textarea></label>
        <div class="mat-tools">
          <small>最多提取 100 项，先修关系由你填写。</small>
          <button class="cta" id="material-preview">提取并预览</button>
        </div>
      </details>
      <section id="material-review" hidden>
        <div class="mat-tools"><h3>核对知识点</h3>
          <button id="material-toggle" class="plain">取消全选</button>
          <button id="material-add" class="plain">添加一项</button></div>
        <p>只导入勾选项。ID 最多 80 位，以小写字母或数字开头，可含点、下划线和连字符。每项最多 20 个先修。</p>
        <p>助手通过 MCP 读取整张图谱时可以看到知识点名称。名称可能直接来自原文，请在导入前改掉敏感内容。</p>
        <p id="material-origin"></p>
        <div id="material-summary" tabindex="-1" role="status"></div>
        <div id="material-cards"></div>
      </section>
    </fieldset>
    <footer>
      <p id="material-error" role="alert" hidden></p>
      <p id="material-progress" role="status" hidden></p>
      <div class="mat-tools" id="material-actions" hidden>
        <label><input id="material-reviewed" type="checkbox" disabled>我已核对勾选项、来源和图谱版本</label>
        <button id="material-check" class="plain">重新核对</button>
        <button id="material-apply" class="cta" disabled>确认导入</button>
      </div>
    </footer>`
  const find = id => dialog.querySelector('#material-' + id)
  const title = find('title'), content = find('content'), locator = find('locator'), file = find('file')
  const cards = find('cards'), summary = find('summary'), reviewed = find('reviewed')
  const apply = find('apply'), check = find('check'), error = find('error'), progress = find('progress')
  const fields = dialog.querySelector('fieldset')
  file.accept = '.txt,.md,.markdown' + (extractPdf ? ',.pdf' : '')
  find('format').prepend('支持 UTF-8 文本、Markdown' + (extractPdf ? ' 和 PDF' : '') + ' · ')

  let verified = null, saving = false, dirty = false
  const included = () => [...cards.children].filter(card => card.querySelector('[name=include]').checked)
  function invalidate() {
    verified = null
    reviewed.checked = false
    reviewed.disabled = apply.disabled = true
    error.hidden = true
    const count = included().length
    find('toggle').textContent = count === cards.childElementCount ? '取消全选' : '全选'
    find('toggle').disabled = !cards.childElementCount
    find('add').disabled = cards.childElementCount >= 100
    find('origin').textContent = ''
    summary.textContent = '已勾选 ' + count + ' 项 · 请重新核对后再导入。'
    summary.className = ''
    for (const line of cards.querySelectorAll('small')) line.textContent = ''
    for (const input of cards.querySelectorAll('[aria-invalid]')) input.removeAttribute('aria-invalid')
  }
  function edited() {
    dirty = true
    invalidate()
  }
  fields.oninput = event => { if (event.target !== file) edited() }
  reviewed.onchange = () => { apply.disabled = !verified || !reviewed.checked }
  function busy(message = '') {
    progress.hidden = !message
    progress.textContent = message
    fields.disabled = check.disabled = !!message
    find('close').disabled = saving
  }
  function warn(text) {
    error.textContent = text
    error.hidden = false
  }
  function canClose() {
    return !saving && (!dirty || confirm('关闭后会丢失本次未导入的修改。确定放弃草稿吗？'))
  }
  function close() {
    if (!canClose()) return
    dialog.close()
    dialog.remove()
  }
  dialog.oncancel = event => { if (!canClose()) event.preventDefault() }
  dialog.onclose = () => dialog.remove()
  find('close').onclick = close
  function clearCards() {
    cards.replaceChildren()
    find('review').hidden = find('actions').hidden = true
    invalidate()
  }
  file.onchange = async () => {
    const picked = file.files[0]
    file.value = ''
    if (!picked) return
    if ((title.value || locator.value || content.value || cards.childElementCount)
      && !confirm('用所选文件替换当前资料和未导入的草稿？')) return
    const pdf = /\.pdf$/i.test(picked.name)
    if (pdf ? !extractPdf : !/\.(txt|md|markdown)$/i.test(picked.name)) return warn('请选择支持的文件格式。')
    if (!pdf && picked.size > 4 * limit + 3) return warn('文件过大，请截取不超过 25 万字符的片段。')
    invalidate()
    busy('正在本机读取文件…')
    try {
      const text = pdf ? await extractPdf(picked)
        : new TextDecoder('utf-8', { fatal: true }).decode(await picked.arrayBuffer())
      if (!dialog.open) return
      if (!text.trim() || text.includes('\0')) return warn('没有可用的文字，请粘贴可阅读的正文。')
      if (text.length > limit) return warn('正文超过 25 万字符，请分段导入。')
      clearCards()
      title.value = picked.name.replace(/\.[^.]+$/, '').slice(0, 100)
      locator.value = ''
      content.value = text
      dirty = false
    } catch (err) {
      if (!pdf) return warn('文件读取失败，请使用 UTF-8 文本。')
      if (err.message === 'capacity') return warn('PDF 请控制在 16 MiB、200 页和 25 万字符以内。')
      if (err.message === 'timeout') return warn('提取 PDF 超时，请截取部分页面或粘贴原文。')
      if (err.message === 'empty') return warn('没有提取到文字。扫描件请先识别文字，再粘贴原文。')
      warn('无法提取 PDF 正文，请改用可复制文字的文件或粘贴原文。')
    } finally { busy() }
  }

  function sourceInput() {
    const input = { title: title.value.trim(), content: content.value }
    if (locator.value.trim()) input.locator = locator.value.trim()
    return input
  }
  async function preview(auto) {
    if (fields.disabled) return
    if (auto && cards.childElementCount && !confirm('重新提取将替换当前知识点草稿，是否继续？')) return
    invalidate()
    const input = sourceInput()
    if (!input.title || !input.content.trim() || input.content.length > limit) {
      find('source').open = true
      return warn('请填写资料名称和正文，正文不能超过 25 万字符。')
    }
    const selected = included()
    if (!auto && !selected.length) return warn('请先勾选至少一个知识点。')
    try {
      if (!auto) input.concepts = selected.map(card => readConcept(card, input.content))
      busy('正在核对来源和图谱…')
      const result = await request('material_preview', input)
      if (!dialog.open) return
      if (auto) {
        cards.replaceChildren(...result.concepts.map((c, i) => conceptCard(c, i + 1)))
        invalidate()
      }
      find('source').open = false
      find('review').hidden = find('actions').hidden = false
      find('origin').textContent = [input.title, input.locator].filter(Boolean).join(' · ')
      summary.textContent = describe(result)
      summary.className = result.canApply ? 'mat-ready' : 'mat-issue'
      const blocked = new Set([...result.conflicts, ...result.cycles])
      for (const [i, card] of included().entries()) {
        const id = card.querySelector('[name=id]').value.trim()
        const source = result.sources[i]
        if (source) card.querySelector('small').textContent = '原文第 ' + source.line + ' 行'
        if (blocked.has(id)) card.querySelector('[name=id]').setAttribute('aria-invalid', 'true')
        if (result.concepts[i].prerequisites.some(parent => result.missing.includes(parent))) {
          card.querySelector('[name=prerequisites]').setAttribute('aria-invalid', 'true')
        }
      }
      if (result.canApply && result.concepts.length) {
        verified = { ...input, revision: result.revision, token: result.token, reviewed: true }
        reviewed.disabled = false
      }
      fields.scrollTop = 0
      summary.focus({ preventScroll: true })
    } catch (err) {
      warn(err instanceof FieldError ? err.message : messages[err.message] || '预览失败，草稿已保留，请重试。')
    } finally { busy() }
  }
  find('preview').onclick = () => preview(true)
  check.onclick = () => preview(false)
  find('toggle').onclick = () => {
    const select = included().length !== cards.childElementCount
    for (const item of cards.querySelectorAll('[name=include]')) item.checked = select
    edited()
  }
  find('add').onclick = () => {
    const card = conceptCard({}, cards.childElementCount + 1)
    cards.append(card)
    edited()
    card.querySelector('[name=label]').focus()
  }
  apply.onclick = async () => {
    if (!verified || !reviewed.checked || saving) return
    saving = true
    busy('正在写入个人图谱…')
    reviewed.disabled = apply.disabled = true
    let saved
    try {
      saved = await request('material_apply', verified)
    } catch (err) {
      invalidate()
      warn(messages[err.message] || '无法确认保存结果。请先刷新个人图谱，再决定是否继续。')
      return
    } finally {
      saving = false
      busy()
    }
    dirty = false
    close()
    onSaved(saved)
  }
  document.body.append(dialog)
  dialog.showModal()
  return close
}
