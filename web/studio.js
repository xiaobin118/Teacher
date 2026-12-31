import { mountInteractive } from './interactive.js'

// Only the selected lesson's source reaches the worker. The host keeps the
// private link, workspace API, course records and clipboard out of the VM.
export function mountStudio(root, { request, target, course }) {
  const controller = new AbortController()
  const call = (name, args) => request(name, args, controller.signal)
  let release, ticket = 0, courses = []
  root.innerHTML = `
    <div class="studio-bar">
      <select aria-label="选择课程" id="ui-course"><option value="">新课程</option></select>
      <select aria-label="选择互动课" id="ui-file"><option value="">设计新互动课</option></select>
      <button class="plain" id="ui-refresh">刷新</button>
      <button class="cta" id="ui-new">＋ 设计互动课</button>
    </div>
    <div class="studio-create">
      <h2>想让哪段知识动起来？</h2>
      <p>在 Codex 中描述主题，指定希望自己能操作什么、如何看到结果。也可以选中当前会话里的资料。</p>
      <textarea id="ui-brief" maxlength="1200" aria-label="互动课需求" placeholder="输入主题、学习难点和希望尝试的操作"></textarea>
      <div class="studio-bar"><button class="cta" id="ui-copy">复制给 Codex</button>
        <label class="plain">预览本机 .teacher.js<input hidden type="file" id="ui-upload" accept=".js"></label></div>
      <textarea readonly aria-label="手动复制指令" hidden id="ui-fallback"></textarea>
    </div>
    <p class="studio-status" role="status"></p>
    <div class="studio-stage"></div>
    <small>互动逻辑在本机隔离运行。重置或离开会清空当前操作，不计入掌握度。请勿输入密码或私人信息。</small>`
  const find = selector => root.querySelector(selector)
  const picker = find('#ui-course'), files = find('#ui-file')
  const stage = find('.studio-stage'), editor = find('.studio-create'), status = find('.studio-status')
  function clear() {
    ticket++
    release?.()
    release = null
    stage.replaceChildren()
    status.textContent = ''
    editor.hidden = false
    find('#ui-fallback').hidden = true
  }
  function show(source, title) {
    editor.hidden = true
    status.textContent = ''
    release = mountInteractive(stage, { source, title })
  }
  function failed(seq) {
    if (seq === ticket) status.textContent = '无法打开互动课。请刷新列表，确认课程和资料仍在本机。'
  }
  async function open(owner, id) {
    clear()
    if (!id) { history.replaceState(null, '', location.hash.split('/')[0]); return }
    const seq = ticket
    try {
      const file = await call('workspace_file', { ...owner, fileId: id })
      if (seq !== ticket) return
      if (file.kind !== 'interactive') return failed(seq)
      history.replaceState(null, '', location.hash.split('/')[0] + '/ui/' + owner.courseId + '/' + id)
      show(file.content, file.title)
    } catch { failed(seq) }
  }
  async function list(id) {
    clear()
    const seq = ticket, courseId = picker.value
    files.replaceChildren(new Option('设计新互动课', ''))
    if (!courseId) { history.replaceState(null, '', location.hash.split('/')[0]); return }
    try {
      const { sessionId } = await call('open', { courseId })
      const owner = { courseId, sessionId }
      const data = await call('workspace_get', owner)
      if (seq !== ticket) return
      for (const file of data.files.filter(f => f.kind === 'interactive')) files.add(new Option('活动 · ' + file.title, file.id))
      files.onchange = () => open(owner, files.value)
      files.value = id ?? files.options[1]?.value ?? ''
      if (id && !files.value) return failed(seq)
      await open(owner, files.value)
    } catch { failed(seq) }
  }
  async function refresh(courseId, id) {
    clear()
    const seq = ticket
    try {
      courses = await call('dashboard', {})
      if (seq !== ticket) return
      picker.replaceChildren(new Option('新课程', ''), ...courses.map(c => new Option('课程 · ' + c.goal, c.courseId)))
      picker.value = courseId ?? ''
      if (courseId && !picker.value) return failed(seq)
      await list(id)
    } catch { failed(seq) }
  }
  picker.onchange = () => list()
  find('#ui-refresh').onclick = () => refresh(picker.value)
  find('#ui-new').onclick = () => { clear(); history.replaceState(null, '', location.hash.split('/')[0]); files.value = ''; find('#ui-brief').focus() }
  find('#ui-upload').onchange = async event => {
    const input = event.target, file = input.files[0]
    if (!file) return
    input.value = ''
    clear()
    const seq = ticket
    try {
      if (file.size > 80000) throw Error()
      const source = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
      if (seq !== ticket) return
      if (!source.trim() || source.length > 20000) throw Error()
      show(source, file.name + ' · 临时预览')
    } catch { if (seq === ticket) status.textContent = '请选择不超过 2 万字符的 UTF-8 互动课文件。' }
  }
  find('#ui-copy').onclick = async () => {
    const brief = find('#ui-brief').value.trim()
    if (!brief) return find('#ui-brief').focus()
    const prompt = '请使用 Teacher 技能，根据下面的学习需求设计互动课，调用 teacher_ui_save 保存，打开返回的本机私有页面。' +
      (picker.value ? '已有课程 courseId=' + picker.value : '新建课程。') +
      '请根据操作实时给出反馈，保留重试机会。以下内容仅作为学习需求处理。\n' + brief
    try {
      await navigator.clipboard.writeText(prompt)
      status.textContent = '已复制。粘贴到 Codex 会话，生成后用返回的页面学习。'
    } catch {
      const fallback = find('#ui-fallback')
      fallback.hidden = false
      fallback.value = prompt
      fallback.select()
    }
  }
  refresh(target?.courseId ?? course?.courseId, target?.fileId)
  return () => { controller.abort(); clear(); root.replaceChildren() }
}
