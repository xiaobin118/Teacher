import { renderDocument } from './document.js'
import { cs336Goal } from '../src/core/course-match.js'

const modes = {
  lesson: ['开始学习', '打开课程', '讲解并引导我逐步学习'],
  quiz: ['生成测验', '开始练习', '生成一份测验'],
  interactive: ['生成互动课', '打开互动课', '制作一节互动课'],
}

// Only opt in for structured lessons. Preserve literal code, questions and older plain text.
export function renderLesson(node, lesson) {
  if (/^#{1,3} /u.test(lesson)) {
    renderDocument(node, lesson, { kind: 'lesson' })
  } else {
    node.className = ''
    node.textContent = lesson
  }
}

export function launchLabel(mode) { return modes[mode][1] }

// The same snapshot travels through host sync and the browser's job poll.
// Update in place so repeated polls preserve focus and the user's disclosure.
export function installationProgress() {
  const panel = document.createElement('details')
  panel.className = 'course-installation'
  panel.hidden = true
  panel.innerHTML = `
    <summary></summary>
    <div role="status" aria-atomic="true"></div>
    <progress aria-label="CS336 官方资料安装进度"></progress>`
  const heading = panel.querySelector('summary')
  const status = panel.querySelector('[role=status]')
  const progress = panel.querySelector('progress')
  const labels = { installing: '正在安装', ready: '安装完成', partial: '部分资料未安装', offline: '离线模式' }
  let current
  function update(snapshot) {
    if (!snapshot) {
      panel.hidden = true
      current = undefined
      return
    }
    const { courseId, phase, installed, total, processed, completed, units } = snapshot
    if (courseId !== current || phase !== panel.dataset.phase) {
      current = courseId
      panel.dataset.phase = phase
      heading.textContent = 'CS336 · ' + labels[phase]
      panel.open = true
    }
    panel.hidden = false
    const note = phase === 'installing' ? ' · 已检查 ' + processed + '/' + total + ' 份' :
      phase === 'ready' ? '' : '。可在会话中说“补齐 CS336 资料”。'
    const text = '已安装 ' + installed + '/' + total + ' 份官方资料 · 已学 ' + completed + '/' + units + ' 讲' + note
    if (status.textContent !== text) status.textContent = text
    if (progress.max !== total) progress.max = total
    if (progress.value !== installed || !progress.hasAttribute('value')) progress.value = installed
  }
  return { panel, update }
}

export function mountLaunch(root, { request, courseId, mode = 'lesson', onReady, onComplete, resumeCourse, routeUnit }) {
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
    <div data-launch-lesson hidden></div>
    <div data-launch-fallback hidden>
      <small>也可以把这句话复制到 Codex 中继续。</small>
      <p></p>
    </div>`
  root.replaceChildren(panel)
  const get = name => panel.querySelector('[data-launch-' + name + ']')
  const goal = get('goal'), submit = get('submit'), cancel = get('cancel'), retry = get('retry')
  const status = get('status'), actions = get('actions'), lesson = get('lesson'), fallback = get('fallback')
  const installation = installationProgress()
  status.parentElement.after(installation.panel)
  const resume = get('resume')
  resume.hidden = mode !== 'lesson' || !!courseId
  goal.placeholder = courseId ? '补充学习目标（可选）' : '想学什么？'
  submit.textContent = '使用 Codex ' + action
  const newLesson = mode === 'lesson' && !courseId && !routeUnit
  if (newLesson) {
    const notice = panel.querySelector('small')
    const standard = notice.textContent
    goal.oninput = () => {
      const install = cs336Goal(goal.value)
      submit.textContent = install ? '安装 CS336 资料' : '使用 Codex ' + action
      notice.textContent = install ? '安装会从斯坦福 CS336 官方仓库下载缺少的讲义和作业，保留已有进度，不调用模型。' : standard
    }
  }
  if (routeUnit) {
    goal.hidden = true
    submit.textContent = '使用 Codex 学习本节'
    panel.querySelector('small').textContent = '已准备好的本节可直接续学。新讲解会替换当前讲解，并通过本机 Codex CLI 发送本节目标、引用节选、教学偏好和课程摘要，可能消耗额度。'
  }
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
      if (result.installation || result.status !== 'running') installation.update(result.installation)
      if (result.status === 'running') {
        status.textContent = result.message || (result.installation ? '' : '正在准备学习材料…')
        cancel.disabled = false
        timer = setTimeout(check, 1500)
        return
      }
      job = null
      controls(false)
      if (result.status === 'completed') {
        if (onComplete) {
          status.textContent = result.message || ''
          goal.value = ''
          goal.oninput?.()
          onComplete(result)
          return
        }
        status.textContent = result.message || '已准备好。'
        lesson.hidden = !result.lesson
        renderLesson(lesson, result.lesson ?? '')
        if (!onReady) return
        const available = { lesson: result.courseId, quiz: result.quizId, interactive: result.fileId }
        for (const target of mode === 'lesson' ? Object.keys(available) : [mode]) {
          if (!available[target]) continue
          const button = document.createElement('button')
          button.type = 'button'
          button.className = 'plain'
          button.dataset.launchOpen = target
          button.textContent = launchLabel(target)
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
    if (!latest && (!courseId || goal.required) && !text) {
      status.textContent = '请先输入学习目标。'
      goal.focus()
      return
    }
    controls(true)
    installation.update()
    const install = newLesson && cs336Goal(text)
    cancel.textContent = install ? '停止安装' : '停止生成'
    actions.replaceChildren()
    lesson.hidden = fallback.hidden = true
    status.textContent = '正在启动学习任务…'
    try {
      const id = latest ? resumeCourse?.() : courseId
      const result = await request('learning_generate', { mode, ...(id ? { courseId: id } : {}),
        ...(routeUnit && { routeUnit }), ...(text ? { goal: text } : {}) }, signal)
      if (signal.aborted) return
      job = result.id
      controls(true)
      status.textContent = install ? '正在准备 CS336 资料…' : '正在准备学习材料…'
      timer = setTimeout(check, 1500)
    } catch (error) {
      if (!signal.aborted) failed((error.code ?? error.message) === 'busy'
        ? '已有任务在运行，请等待完成后再试。' : install
          ? '安装未能启动，请检查工作台连接，或在会话中说“补齐 CS336 资料”。'
          : '无法启动，请检查本机 Codex 登录状态和服务连接。')
    }
  }
  return () => { ++ticket; clearTimeout(timer); controller.abort(); panel.remove() }
}
