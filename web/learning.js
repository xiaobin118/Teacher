import { showDiagnosis, showWorksheet } from './worksheet.js'
import { launchLabel, mountLaunch, renderLesson } from './learning-launch.js'

export { mountLaunch }
export { mountStyle } from './learning-style.js'

const selectionReasons = {
  failure: '上次独立作答有误，换一道题再试',
  overdue: '已超过复习时间', due: '今天适合复习',
  diagnostic: '还需要一次独立作答', new: '尝试新知识点', upcoming: '提前巩固已学内容',
}

const steps = {
  start: '输入想学的主题', clarify: '选择一门课程或说明学习目标', resume: '回到课程，恢复学习',
  lesson: '继续学习', practice: '独立完成练习', interactive: '动手试一试',
  review: '回顾关键步骤，再独立练习', discuss: '用自己的话解释思路，在 Codex 中接着讨论',
}

function resumeDetails(panel, { questions = [], sources = [] }, open) {
  if (questions.length) {
    const pending = document.createElement('div')
    pending.className = 'flow-questions'
    pending.innerHTML = '<strong>待解答</strong><ul></ul>'
    for (const question of questions) {
      const li = document.createElement('li')
      li.textContent = question
      pending.lastChild.append(li)
    }
    panel.append(pending)
  }
  if (sources.length) {
    const links = document.createElement('div')
    links.className = 'flow-sources'
    links.innerHTML = '<span>参考资料</span>'
    for (const source of sources) {
      const { title, startLine, endLine, available } = source
      const button = document.createElement('button')
      const range = endLine && endLine !== startLine ? startLine + '–' + endLine : startLine
      button.type = 'button'
      button.textContent = (title || '资料') + (range ? ' · 第 ' + range + ' 行' : '') + (available ? '' : ' · 已失效')
      button.disabled = !available
      if (available) button.onclick = () => open(source)
      links.append(button)
    }
    panel.append(links)
  }
}

// Flow is read-only. Only mountLaunch's explicit buttons can start generation.
export function mountFlow(root, { request, courseId, surface, onReady, onComplete }) {
  const panel = document.createElement('section')
  panel.className = 'learning-flow'
  panel.hidden = true
  panel.setAttribute('aria-label', '下一步')
  root.replaceChildren(panel)
  const launch = document.createElement('div')
  let pending, resumeId
  const home = surface === 'home'
  const score = surface === 'score'
  root.append(launch)
  launch.hidden = score
  const release = mountLaunch(launch, { request, courseId, resumeCourse: () => resumeId,
    onComplete(result) {
      refresh(result)
      onComplete?.()
    } })
  const resume = launch.querySelector('[data-launch-resume]')
  const submit = launch.querySelector('[data-launch-submit]')
  launch.querySelector('[data-launch-goal]').hidden = score
  resume.hidden = true
  function render({ courseId: id, goal, workflow, resume: details, routeSize, selectionReason, memory, activity }) {
    const { stage, target, quizId, fileId, lesson } = workflow
    resumeId = id
    const review = stage === 'review' && !!target
    const available = !!(quizId || fileId || lesson)
    resume.hidden = !home || !id || available || !['lesson', 'review', 'practice', 'interactive'].includes(stage)
    resume.textContent = review ? '使用 Codex 生成针对性复习' : '使用 Codex 续学本课'
    launch.hidden = score ? !review : !home && ['resume', 'clarify'].includes(stage)
    if (surface === 'course') {
      const goalInput = launch.querySelector('[data-launch-goal]')
      goalInput.required = available
      goalInput.placeholder = available ? '还想了解哪一步？' : '补充学习目标（可选）'
    }
    if (!home) submit.textContent = review ? resume.textContent : available ? '使用 Codex 补充讲解' : '使用 Codex 开始学习'
    panel.hidden = !id && !goal
    panel.dataset.flowStage = stage
    panel.innerHTML = `<div class="flow-title"><strong></strong><small></small></div>
      <div data-launch-lesson hidden></div>`
    panel.querySelector('strong').textContent = '下一步 · ' + (stage === 'lesson' && lesson ? '阅读讲解，试着回答' : steps[stage])
    panel.querySelector('small').textContent = [home && goal, target, selectionReasons[selectionReason]].filter(Boolean).join(' · ')
    if (!score && (memory?.topics?.length || memory?.current)) {
      const summary = document.createElement('small')
      summary.className = 'flow-memory'
      summary.textContent = [
        memory.topics?.length && '学过 · ' + memory.topics.join('、'),
        memory.current && '上次学到 · ' + memory.current,
      ].filter(Boolean).join('　')
      panel.querySelector('.flow-title').after(summary)
    }
    if (!score && activity) {
      const summary = document.createElement('small')
      summary.className = 'flow-activity'
      summary.textContent = [
        '对话反馈 ' + activity.turns + ' 轮', '本次资料 ' + activity.sources + ' 份',
        '路线 ' + (routeSize || 0) + ' 节',
        activity.quizSets ? '测验已交 ' + activity.submittedSets + ' / ' + activity.quizSets + ' 套' : '尚无测验',
        !activity.submittedSets && '交卷后生成练习统计和复习安排',
      ].filter(Boolean).join(' · ')
      panel.querySelector('.flow-title').after(summary)
    }
    if (!score) showDiagnosis(panel, activity)
    if (lesson) {
      const text = panel.querySelector('[data-launch-lesson]')
      text.hidden = false
      renderLesson(text, lesson)
    }
    if (!score && workflow.worksheet) {
      panel.querySelector('.flow-title strong').textContent = '下一步 · 独立推演，再对照讲评'
      showWorksheet(panel, id, activity, lesson, workflow.worksheet, request, refresh, workflow.papers)
    }
    if (details) resumeDetails(panel, details, source => onReady({ courseId: id, open: 'source', source }))
    const actions = document.createElement('div')
    actions.dataset.launchActions = ''
    panel.append(actions)
    function add(open, label, primary) {
      const button = document.createElement('button')
      button.type = 'button'
      button.className = primary ? 'cta' : 'plain'
      button.dataset.launchOpen = open
      button.textContent = label
      button.onclick = () => onReady({ courseId: id, quizId, fileId, open })
      if (primary) actions.prepend(button)
      else actions.append(button)
    }
    if (!score) {
      const find = document.createElement('button')
      find.type = 'button'
      find.className = 'plain'
      find.textContent = '找考试题'
      find.dataset.findExam = ''
      find.onclick = () => {
        const typed = launch.querySelector('[data-launch-goal]').value.trim()
        const focus = typed || activity?.diagnosis?.retest?.[0] || target || memory?.current || goal || ''
        onReady({ open: 'exam', courseId: id, topic: focus.length <= 100 ? focus : '' })
      }
      actions.append(find)
    }
    if (id && home) add('lesson', '打开课程', !['practice', 'interactive', 'review'].includes(stage))
    if (id && (routeSize || details?.sources?.length > 1)) {
      add('route', routeSize ? '学习路线 · ' + routeSize + ' 节' : '规划学习路线', false)
    }
    if (!score && activity?.graphNodes) add('map', '知识图谱', false)
    if (quizId) add('quiz', launchLabel('quiz'), stage === 'practice')
    if (fileId) add('interactive', launchLabel('interactive'), stage === 'interactive')
    if (stage === 'review') add('review', '查看复习计划', true)
  }
  async function refresh(result) {
    pending?.abort()
    const { signal } = pending = new AbortController()
    const id = result?.courseId ?? courseId
    try {
      const flow = await request('learning_flow', id ? { courseId: id } : {}, signal)
      if (!signal.aborted) render(flow)
    } catch {
      if (signal.aborted) return
      if (result) {
        render({ courseId: id, workflow: { ...result,
          stage: result.quizId ? 'practice' : result.fileId ? 'interactive' : 'lesson' } })
        return
      }
      resume.hidden = true
      launch.hidden = score
      panel.hidden = false
      panel.textContent = '暂时无法读取学习进度。'
      const retry = document.createElement('button')
      retry.className = 'plain'
      retry.textContent = '重试'
      retry.onclick = () => refresh()
      panel.append(retry)
    }
  }
  refresh()
  return { refresh, dispose() { pending?.abort(); release(); panel.remove(); launch.remove() } }
}
