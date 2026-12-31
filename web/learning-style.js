const defaults = {
  instructions: '', method: 'guided', pace: 'normal', interactive: 'auto',
  questions: 3, hints: 2, auto: true,
}

export function mountStyle(root, { request }) {
  const controller = new AbortController()
  const { signal } = controller
  const panel = document.createElement('details')
  panel.className = 'learning-style'
  panel.innerHTML = `
    <summary>教学风格 <small>默认长篇分章图解，可调整讲法和练习</small></summary>
    <fieldset disabled>
      <div class="style-controls">
        <label>讲解方式<select id="style-method">
          <option value="guided">逐步引导</option><option value="example">先看例子</option><option value="socratic">提问启发</option>
        </select></label>
        <label>节奏<select id="style-pace">
          <option value="slow">放慢</option><option value="normal">适中</option><option value="fast">加快</option>
        </select></label>
        <label>互动课<select id="style-interactive">
          <option value="auto">按需安排</option><option value="always">每次安排</option><option value="never">不安排</option>
        </select></label>
        <label>选择题数（0 关闭自动练习）<input id="style-questions" type="number" min="0" max="8" required></label>
        <label>提示层数<input id="style-hints" type="number" min="1" max="3" required></label>
      </div>
      <label class="style-auto"><input id="style-auto" type="checkbox">学习时自动准备互动课和练习</label>
      <div class="style-row">
        <label for="style-instructions">个人教学偏好</label>
        <button type="button" class="plain" id="style-import">导入 SKILL.md</button>
        <input hidden type="file" id="style-file" accept=".md,.markdown,text/markdown">
      </div>
      <textarea id="style-instructions" maxlength="6000" rows="5" spellcheck="false"
        placeholder="默认分章讲透原理、推导、例子与易错点，配图解。可写下其他偏好或导入 SKILL.md。"></textarea>
      <div class="style-row">
        <small>仅按文字读取，不安装或运行脚本。请删除密钥和私人信息。</small>
        <small id="style-count"></small>
      </div>
      <div class="style-row style-actions">
        <button type="button" class="cta" id="style-save">保存教学风格</button>
        <button type="button" class="plain" id="style-reset">恢复默认</button>
        <small>保存在本机，供后续教学使用。保存不会发起生成。</small>
      </div>
    </fieldset>
    <div class="style-row">
      <span class="style-status" role="status"></span>
      <button type="button" class="plain" id="style-reload" hidden>重新读取</button>
    </div>`
  root.replaceChildren(panel)
  const get = key => panel.querySelector('#style-' + key)
  const form = panel.querySelector('fieldset'), status = panel.querySelector('.style-status')
  const instructions = get('instructions'), reload = get('reload'), file = get('file')
  let revision, busy = false, dirty = false
  function fill(style) {
    for (const key of Object.keys(defaults)) {
      if (key === 'auto') get(key).checked = style.auto
      else get(key).value = style[key]
    }
    count()
  }
  function count() { get('count').textContent = instructions.value.length + ' / 6000' }
  function changed() {
    dirty = true
    count()
    if (reload.hidden) status.textContent = '修改尚未保存。'
  }
  function lock(value) {
    busy = value
    form.disabled = busy || revision === undefined
    reload.disabled = busy
  }
  async function sync(style) {
    if (busy || signal.aborted) return
    lock(true)
    status.textContent = style ? '正在保存…' : '正在读取…'
    try {
      const result = style ? await request('learning_style_save', { revision, style }, signal)
        : await request('learning_style', {}, signal)
      if (signal.aborted) return
      revision = result.revision
      fill(result.style)
      dirty = false
      reload.hidden = true
      get('save').disabled = false
      status.textContent = style ? '教学风格已保存。' : ''
    } catch (error) {
      if (signal.aborted) return
      const conflict = (error.code ?? error.message) === 'conflict'
      if (conflict) get('save').disabled = true
      reload.hidden = false
      status.textContent = conflict ? '其他窗口已更新设置。当前草稿已保留，请先复制需要的文字，再重新读取。'
        : style ? '未能保存，请检查设置后重试。' : '未能读取教学风格，请重试。'
    } finally { lock(false) }
  }
  panel.ontoggle = () => { if (panel.open && revision === undefined) sync() }
  form.oninput = event => { if (event.target !== file) changed() }
  reload.onclick = () => {
    if (!dirty || confirm('重新读取会替换当前草稿。继续吗？')) sync()
  }
  get('reset').onclick = () => { fill(defaults); changed() }
  get('import').onclick = () => file.click()
  file.onchange = async () => {
    const [source] = file.files
    file.value = ''
    if (!source || busy) return
    lock(true)
    try {
      if (source.size > 24003) throw new Error()
      const text = new TextDecoder('utf-8', { fatal: true }).decode(await source.arrayBuffer()).replace(/\r\n?/g, '\n')
      if (!text.trim() || text.includes('\0') || text.length > 6000) throw new Error()
      if (signal.aborted || (instructions.value.trim() && !confirm('用所选文件替换当前偏好文字？'))) return
      instructions.value = text
      changed()
    } catch {
      status.textContent = '请使用非空的 UTF-8 Markdown 文件，最多 6000 个字符。原文已保留。'
    } finally { lock(false) }
  }
  get('save').onclick = () => {
    const style = {}
    for (const key of Object.keys(defaults)) {
      const node = get(key)
      if (!node.reportValidity()) return
      style[key] = node.type === 'checkbox' ? node.checked : node.type === 'number' ? node.valueAsNumber : node.value
    }
    sync(style)
  }
  return () => { controller.abort(); panel.remove() }
}
