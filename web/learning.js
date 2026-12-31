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
    <summary>教学风格 <small>讲解方式、练习和个人 Skill</small></summary>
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
        <label>练习题数<input id="style-questions" type="number" min="0" max="8" required></label>
        <label>提示层数<input id="style-hints" type="number" min="1" max="3" required></label>
      </div>
      <label class="style-auto"><input id="style-auto" type="checkbox">学习时自动准备互动课和练习</label>
      <div class="style-row">
        <label for="style-instructions">个人教学偏好</label>
        <button type="button" class="plain" id="style-import">导入 SKILL.md</button>
        <input hidden type="file" id="style-file" accept=".md,.markdown,text/markdown">
      </div>
      <textarea id="style-instructions" maxlength="6000" rows="5" spellcheck="false"
        placeholder="直接写下希望老师怎样讲，或粘贴 SKILL.md 中的教学要求。"></textarea>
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

const modes = {
  lesson: ['开始学习', '打开课程', '讲解并引导我逐步学习'],
  quiz: ['生成测验', '开始练习', '生成一份测验'],
  interactive: ['生成互动课', '打开互动课', '制作一节互动课'],
}

export function mountLaunch(root, { request, courseId, mode = 'lesson', onReady, onComplete }) {
  const controller = new AbortController()
  const { signal } = controller
  const [action, , brief] = modes[mode]
  const panel = document.createElement('section')
  panel.className = 'learning-launch'
  panel.innerHTML = `
    <div class="launch-row">
      <input data-launch-goal aria-label="学习目标" maxlength="240" autocomplete="off">
      <button data-launch-submit type="button" class="cta"></button>
      <button data-launch-resume type="button" class="plain">使用 Codex 续学最近课程</button>
      <button data-launch-cancel type="button" class="plain" hidden>停止生成</button>
    </div>
    <small>点击后通过本机 Codex CLI 默认服务（忽略个人 CLI 配置）发送主题、教学偏好和课程摘要，可能消耗额度。</small>
    <div class="launch-row">
      <span role="status" data-launch-status></span>
      <button data-launch-retry type="button" class="plain" hidden>重新查询</button>
      <span data-launch-actions></span>
    </div>
    <p data-launch-lesson hidden></p>
    <div data-launch-fallback hidden>
      <small>也可以把这句话复制到 Codex 中继续。</small>
      <p></p>
    </div>`
  root.replaceChildren(panel)
  const get = name => panel.querySelector('[data-launch-' + name + ']')
  const goal = get('goal'), submit = get('submit'), cancel = get('cancel'), retry = get('retry')
  const status = get('status'), actions = get('actions'), lesson = get('lesson'), fallback = get('fallback')
  const resume = get('resume')
  resume.hidden = mode !== 'lesson' || !!courseId
  goal.placeholder = courseId ? '补充学习目标（可选）' : '想学什么？'
  submit.textContent = '使用 Codex ' + action
  let timer, job, text, ticket = 0
  function controls(running) {
    goal.disabled = submit.disabled = resume.disabled = running
    cancel.hidden = !running || !job
    cancel.disabled = retry.disabled = false
    retry.hidden = true
  }
  function failed(reason) {
    controls(false)
    status.textContent = reason
    fallback.hidden = false
    fallback.querySelector('p').textContent = '请用 Teacher ' + brief +
      (courseId ? '，课程 ID 为 ' + courseId : text ? '' : '最近的课程') + (text ? '。学习目标是' + text : '') + '。'
  }
  // A read failure must never resubmit the paid generation request. A
  // cancellation invalidates any pending status response for the same job.
  async function check(stop = false) {
    clearTimeout(timer)
    const seq = ++ticket
    cancel.disabled = stop
    retry.hidden = true
    if (stop) status.textContent = '正在停止…'
    try {
      const result = await request(stop ? 'learning_cancel' : 'learning_status', { id: job }, signal)
      if (signal.aborted || seq !== ticket) return
      if (result.status === 'running') {
        status.textContent = result.message || 'Codex 正在准备学习材料…'
        cancel.disabled = false
        timer = setTimeout(check, 1500)
        return
      }
      job = null
      controls(false)
      if (result.status === 'completed') {
        status.textContent = result.message || '已准备好。'
        lesson.hidden = !result.lesson
        lesson.textContent = result.lesson ?? ''
        onComplete?.()
        if (!onReady) return
        const available = { lesson: result.courseId, quiz: result.quizId, interactive: result.fileId }
        for (const target of mode === 'lesson' ? Object.keys(available) : [mode]) {
          if (!available[target]) continue
          const button = document.createElement('button')
          button.type = 'button'
          button.className = 'plain'
          button.dataset.launchOpen = target
          button.textContent = modes[target][1]
          button.onclick = () => onReady({ ...result, open: target })
          actions.append(button)
        }
      } else if (stop && /^已停止。?$/.test(result.message)) status.textContent = '已停止。'
      else failed(result.message || '生成失败，请检查本机 Codex 配置。')
    } catch {
      if (signal.aborted || seq !== ticket) return
      status.textContent = stop ? '未能确认停止，任务可能仍在运行。' : '暂时无法查询进度，任务可能仍在运行。'
      retry.hidden = cancel.disabled = false
    }
  }
  retry.onclick = () => check()
  cancel.onclick = () => check(true)
  submit.onclick = () => start(false)
  resume.onclick = () => start(true)
  async function start(latest) {
    text = latest ? '' : goal.value.trim()
    if (!latest && !courseId && !text) {
      status.textContent = '请先输入学习目标。'
      goal.focus()
      return
    }
    controls(true)
    actions.replaceChildren()
    lesson.hidden = fallback.hidden = true
    status.textContent = '正在启动 Codex…'
    try {
      const result = await request('learning_generate', { mode, ...(courseId ? { courseId } : {}),
        ...(text ? { goal: text } : {}) }, signal)
      if (signal.aborted) return
      job = result.id
      controls(true)
      status.textContent = 'Codex 正在准备学习材料…'
      timer = setTimeout(check, 1500)
    } catch (error) {
      if (!signal.aborted) failed((error.code ?? error.message) === 'busy'
        ? '已有任务在运行，请等待完成后再试。' : '无法启动，请检查本机 Codex 登录状态和服务连接。')
    }
  }
  return () => { ++ticket; clearTimeout(timer); controller.abort(); panel.remove() }
}
