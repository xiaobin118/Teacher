import { mountLaunch } from './learning.js'
import { mountInteractive } from './interactive.js'

// Only the selected lesson's source reaches the worker. The host keeps the
// private link, workspace API, course records and clipboard out of the VM.
export function mountStudio(root, { request, target, course, demo }) {
  const controller = new AbortController()
  const call = (name, args) => request(name, args, controller.signal)
  let releaseLaunch, release, ticket = 0, courses = []
  root.innerHTML = `
    <div class="studio-bar">
      <select aria-label="选择课程" id="ui-course"><option value="">新课程</option></select>
      <select aria-label="选择互动课" id="ui-file"><option value="">设计新互动课</option></select>
      <button class="plain" id="ui-refresh">刷新</button>
      <button class="cta" id="ui-new">＋ 设计互动课</button>
    </div>
    <div class="studio-create">
      <h2>想让哪段知识动起来？</h2>
      <div class="studio-launch"></div>
      <div class="studio-bar">
        <label class="plain">预览本机 .teacher.js<input hidden type="file" id="ui-upload" accept=".js"></label></div>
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
    releaseLaunch?.()
    if (!demo && !controller.signal.aborted) {
      releaseLaunch = mountLaunch(find('.studio-launch'), { request, mode: 'interactive', courseId: picker.value || undefined,
        onReady: result => refresh(result.courseId, result.fileId) })
    }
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
  find('#ui-new').onclick = () => { clear(); history.replaceState(null, '', location.hash.split('/')[0]); files.value = ''; find('[data-launch-goal]')?.focus() }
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
  refresh(target?.courseId ?? course?.courseId, target?.fileId)
  return () => { controller.abort(); clear(); root.replaceChildren() }
}
