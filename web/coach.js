const intents = { hint: '给我提示', example: '换个例子', quiz: '出一组题', experiment: '设计实验', transfer: '换个情境' }
// Only these choices carry a topic into an explicit learner request.
const focused = {
  contrast: {
    request: 'quiz', label: '请求辨析题', diagnosis: 'contrast', role: 'practice',
    title: '用一道题区分两种解释',
    guidance: '把 diagnosis 中该知识点的 contrast 假设视为待证伪。设计能区分两种解释的新情境，先让学生预测。',
  },
  counterexample: {
    request: 'example', label: '请求对比例子', diagnosis: 'explain',
    title: '用反例检查判断依据',
    guidance: '把 diagnosis 中该知识点的 explain 假设视为待证伪。对照一个正例与一个反例，最后换情境提问，勿断言错因。',
  },
  branches: {
    request: 'quiz', label: '请求分支辨析题', role: 'practice',
    title: '逐条检查先修知识', why: '这道错题涉及多条先修。分别试一题，才能分清卡在哪一步。',
    guidance: '调用 teacher_graph_focus 核对目标的直接先修。按分支分别出辨析题，每题用实际考查的先修 ID 标记 knowledgeId，勿预判错因。',
  },
  independent: {
    request: 'quiz', label: '请求独立练习', role: 'near',
    title: '不看提示，独立做一道新题', why: '现有记录还不足以判断你能否独立解出新题。换个情境试试。',
    guidance: '换一个情境，安排一次无提示的独立首答。',
  },
  retention: {
    request: 'quiz', label: '请求延迟复测', role: 'retention',
    title: '隔一周，再试一道新题', why: '距上次提交已满 7 天。先不翻笔记，看看还能记起哪些关键步骤。',
    guidance: '用全新情境做七天延迟复测。先测后讲，不提供提示。',
  },
  apply: {
    request: 'experiment', label: '请求对比实验',
    title: '改变一个条件，预测结果', why: '最近独立做不同类型的题时，先答对、后答错。对照两种情况，看看哪个条件影响了判断。',
    guidance: '设计一个只改动一个关键条件的对比实验，先预测再观察。用 teacher_experiment_save 关联本课并保存。',
  },
  recheck: {
    request: 'quiz', label: '请求新题验证', role: 'near',
    title: '换一道题，验证刚才的思路', why: '这个知识点有过错题。换个情境，检查能否自己走通关键步骤。',
    guidance: '围绕之前出错的关键步骤换情境复测。用新题独立验证，不重复原题，不给提示。',
  },
}

const local = {
  recall: { action: 'selfExplain', title: '合上笔记，用自己的话解释', why: '你独立答对了一道新题。试着讲清关键一步为什么成立。' },
  evidence: { action: 'prerequisite', title: '回顾这条先修', why: '近 30 天的记录里，这条先修有过独立首答出错的情况。' },
  transfer: { action: 'verify', title: '换个场景试试', why: '刚完成了一轮练习或实验。看看换个条件后，能否独立运用。' },
  unfinished: { action: 'experiment', page: 'lab', label: '继续实验', title: '接着观察上次的实验', why: '还有步骤没观察完。先预测下一步，再核对变化。' },
  untried: { action: 'quiz', page: 'quiz', label: '去练习', title: '先做新题集', why: '本课还有未作答的题集。先试一遍，再根据结果决定复习内容。' },
}

const missed = {
  prerequisite: { title: '回顾这条先修', why: '有一道错题用到了这条先修。先回想解题时在哪一步需要它。' },
  example: { title: '对照一个例子', why: '还有没答对的题。对照例子，找出推理从哪一步开始不同。' },
  quiz: { title: '用新题检查思路', why: '之前有题没答对。试着独立解决一个相似的问题。', label: '请求新题' },
}

function handoffText({ courseId, request, focus, study }) {
  const topic = focus?.goalId
  const plan = focused[focus?.reason]
  let guidance = ''
  if (topic && plan?.request === request) {
    guidance = '目标知识点为「' + topic + '」。' + plan.guidance
    if (plan.role) {
      if (focus.reason !== 'branches') guidance += '使用 knowledgeId=' + topic + '。'
      guidance += '标记 role=' + plan.role + ' 和稳定的 familyId，用不同题族出新题。'
    }
  }
  if (request === 'quiz') guidance += '调用 teacher_quiz_save 保存新题集，不提前透露答案。'
  if (request === 'experiment' && !guidance) guidance = '请用 teacher_experiment_save 保存本课实验。'
  return '请调用 teacher_context 读取课程 ' + courseId + '，核对当前请求（' + intents[request] +
      (topic ? '，focus.reason=' + focus.reason : study ? '，单元 ' + study.unitId + '，知识点 ' + study.topic : '，未指定知识点') + '），如有变化请先确认。' +
      (study && !topic ? '先用 teacher_learner_profile 核对下一步。按需读取本单元摘录，引用行号。' : '') +
    guidance + '完成后用 brief=true 刷新 teacher_context。若会话或课程版本变更，重读完整上下文。用新版本调用 teacher_teach 把简短指导和一个问题发回课程。'
}

function el(tag, text, cls) {
  const node = document.createElement(tag)
  if (cls) node.className = cls
  node.textContent = text ?? ''
  return node
}

function action(label, fn) {
  const node = el('button', label, 'plain')
  node.type = 'button'
  node.onclick = fn
  return node
}

export function mountCoach(root, { request, course, navigate, onLearn, onMap, labels }) {
  const { courseId, revision, sessionId } = course
  const box = el('section', '', 'coach')
  box.setAttribute('aria-label', '学习反馈')
  const head = el('div', '', 'coach-row')
  head.append(el('strong', '学习反馈'), action('Quiz 练习', () => navigate('quiz')),
    action('实验室', () => navigate('lab')))
  const primary = el('div')
  const summary = el('div', '', 'coach-summary')
  const status = el('small')
  status.setAttribute('role', 'status')
  const controls = el('div', '', 'coach-row coach-options')
  controls.setAttribute('role', 'group')
  controls.setAttribute('aria-label', '选择学习方式')
  controls.hidden = true
  const caption = el('small')
  const handoff = el('div', '', 'coach-handoff')
  const studyNote = el('small')
  handoff.hidden = true
  box.append(head, studyNote, primary, handoff, status, controls, summary)
  studyNote.hidden = true
  root.append(box)
  let alive = true, writing = false, expired = false, current, watchUntil = 0, sequence = 0

  function recommendation({ suggestion, diagnosis, actions }) {
    const { reason, goalId, knowledgeId, action: next } = suggestion
    const plan = focused[reason]
    const method = plan ?? (reason === 'missed' ? missed[next] : local[reason])
    if (!method?.title) return
    let { label, why } = method
    let run
    if (plan) {
      if (!goalId || next !== plan.request) return
      if (plan.diagnosis) {
        const match = diagnosis?.find(row => row.topic === goalId && row.action === plan.diagnosis)
        if (!match) return
        why = '近 30 天有 ' + match.count + ' 个题族的独立首答出错。「' +
          match.misconceptionId + '」只是一个待验证的可能原因。'
      }
      run = () => sync(next, { reason, goalId })
    } else if (method.action && method.action !== next) return
    else if (method.page) run = () => navigate(method.page)
    else if (next === 'quiz') run = () => sync('quiz')
    else {
      if (!actions?.includes(next) || !labels[next]) return
      const control = root.parentElement.querySelector('[data-action="' + next + '"]')
      if (!control || control.disabled) return
      label = labels[next]
      run = () => {
        if (knowledgeId) control.dataset.suggested = knowledgeId
        control.click()
        delete control.dataset.suggested
      }
    }
    const row = el('section', '', 'advice' + (plan?.diagnosis ? ' coach-diagnosis' : ''))
    row.dataset.advice = reason
    const copy = el('div')
    const topic = goalId ?? knowledgeId
    copy.append(el('small', topic ? '建议下一步 · ' + topic : '建议下一步'), el('strong', method.title), el('div', why))
    const go = action(label, run)
    go.className = 'cta'
    go.dataset.adviceGo = ''
    row.append(copy, go)
    primary.append(row)
  }

  function render(data) {
    if (data.request && data.request !== current?.request) watchUntil = Date.now() + 120000
    if (data.card && !data.cardPrior) watchUntil = 0
    if (data.previousQuestion) {
      const original = root.querySelector('blockquote')
      if (original) original.textContent = '上一步 AI 提问 · ' + data.previousQuestion
    }
    current = data
    const { suggestion, experiment, quiz, card, cardPrior } = data
    const expanded = primary.querySelector('details')?.open
    primary.replaceChildren()
    if (course.status === 'active' && !data.request && (!card || cardPrior) && suggestion && suggestion.reason !== 'requested') {
      recommendation(data)
    }
    if (card) {
      const note = cardPrior ? el('details', '', 'coach-prior') : el('section', '', 'coach-note')
      if (cardPrior && expanded) note.open = true
      note.append(cardPrior ? el('summary', '上次讲解') : el('strong', 'AI 讲解'),
        el('div', card.message), el('b', card.question))
      primary.append(note)
    }
    summary.replaceChildren()
    const results = []
    if (quiz?.latest) {
      results.push((quiz.latest.retry ? '错题重练' : '最近练习') + '  ' + quiz.latest.correct + '/' + quiz.latest.total)
      if (quiz.weakTopics.length) results.push('错题记录  ' + quiz.weakTopics.join('、'))
    }
    if (experiment?.latest) {
      const { observed, steps, predicted } = experiment.latest
      results.push('已观察 ' + observed + '/' + steps + ' 步，预测 ' + predicted + ' 次')
    }
    if (results.length) summary.append(el('div', results.join('  ·  '), 'coach-stats'))
    const links = el('div', '', 'coach-row')
    if (quiz?.latest) links.append(action('复习计划', () => navigate('review')))
    const target = data.related.find(row => row.id === suggestion?.goalId)
      ?? data.related.find(row => quiz?.weakTopics.includes(row.id)) ?? data.related[0]
    if (target) links.append(action('查看先修 · ' + target.id, () => onMap(target.id)))
    if (links.childElementCount) summary.append(links)
    if (course.status !== 'active') return
    if (controls.hidden) {
      controls.hidden = false
      controls.append(caption)
      for (const [key, text] of Object.entries(intents)) {
        const button = action(text, () => sync(key))
        button.dataset.signal = key
        controls.append(button)
      }
    }
    caption.textContent = (data.request ? '更改请求' : primary.childElementCount ? '也可以换一种方式' : '选择学习方式') +
      ' · 只在本机记录，需手动发给助手'
    for (const btn of controls.querySelectorAll('button')) btn.setAttribute('aria-pressed', String(btn.dataset.signal === data.request && !data.focus))
    studyNote.hidden = !data.study
    studyNote.textContent = data.study ? '课堂聚焦 · ' + data.study.unitId + ' · ' + data.study.topic : ''
    handoff.hidden = !data.request
    handoff.replaceChildren()
    if (data.request) {
      const prompt = handoffText(data)
      handoff.append(el('strong', '已选择 · ' + intents[data.request] + (data.focus ? ' · ' + data.focus.goalId : '')),
        el('small', '把下面这段话发给已连接 Teacher 的 AI 助手，回复会显示在这里。'),
        el('div', prompt), action('复制给助手', async () => {
          try {
            await navigator.clipboard.writeText(prompt)
            status.textContent = '已复制'
          } catch { status.textContent = '请手动复制上方文字。' }
        }))
    }
  }

  async function sync(intent, focus) {
    if (!alive || expired || writing) return
    // A manual choice supersedes an in-flight background refresh.
    const ticket = ++sequence
    try {
      if (intent) {
        writing = true
        const args = { courseId, revision, sessionId, evidence: current.evidence, request: intent }
        if (focus) args.focus = focus
        await request('signal', args)
        watchUntil = Date.now() + 120000
      }
      const result = await request('context', { courseId })
      if (!alive || ticket !== sequence) return
      if (result.sessionId !== sessionId || result.revision !== revision) {
        expired = true
        controls.hidden = handoff.hidden = true
        summary.replaceChildren()
        primary.replaceChildren(action('课程已更新，重新打开', () => onLearn(courseId)))
        status.textContent = ''
        return
      }
      // Seven-day and thirty-day windows can change without a new write.
      if (JSON.stringify(current) === JSON.stringify(result)) return
      const wasChoosing = primary.contains(document.activeElement)
      const received = result.card && !result.cardPrior && current && (!current.card || current.cardPrior)
      render(result)
      status.textContent = ''
      if (received) status.textContent = '已收到 AI 讲解。'
      if (intent && result.request) {
        if (wasChoosing) handoff.querySelector('button').focus()
        else status.textContent = '请求已保存在本机。请复制上方文字发给助手。'
      }
    } catch (error) {
      if (alive && ticket === sequence) status.textContent = error.message === 'conflict'
        ? '学习记录或建议已更新。请刷新课程后重新选择。' : '反馈暂时不可用，请刷新课程。'
    } finally { if (intent) writing = false }
  }
  const refresh = () => { if (!document.hidden && !root.closest('[hidden]')) sync() }
  // A resource and the follow-up card can arrive in two separate commits.
  // Poll only the local service, never the model, for a bounded interval.
  const timer = setInterval(() => { if (Date.now() < watchUntil) refresh() }, 3200)
  window.addEventListener('focus', refresh)
  document.addEventListener('visibilitychange', refresh)
  sync()
  return () => {
    alive = false
    clearInterval(timer)
    window.removeEventListener('focus', refresh)
    document.removeEventListener('visibilitychange', refresh)
  }
}
