const intents = { hint: '给我提示', example: '换个例子', quiz: '出一组题', experiment: '设计实验', transfer: '换个情境' }
const reasons = {
  evidence: '这条先修在最近 30 天有一次独立首答出错，可以先回顾。',
  branches: '这道题涉及多条先修分支。先分别测试，看看卡在哪里。',
  missed: '根据未通过的题目，建议回到关键环节。',
  transfer: '换个场景，检查能否独立运用。',
  unfinished: '可以接着完成上次实验。',
  untried: '有新题集可以练习。',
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
  const head = el('div', '', 'coach-row')
  head.append(el('strong', '学习反馈'), action('Quiz 练习', () => navigate('quiz')),
    action('实验室', () => navigate('lab')))
  const summary = el('div', '', 'coach-summary')
  const status = el('small')
  status.setAttribute('role', 'status')
  const controls = el('div', '', 'coach-row')
  const handoff = el('div', '', 'coach-handoff')
  handoff.hidden = true
  box.append(head, summary, controls, handoff, status)
  root.append(box)
  let alive = true, loading = false, expired = false, current, watchUntil = 0

  function render(data) {
    if (data.request && data.request !== current?.request) watchUntil = Date.now() + 120000
    if (data.card) watchUntil = 0
    if (data.previousQuestion) {
      const original = root.querySelector('blockquote')
      if (original) original.textContent = '上一步 AI 提问 · ' + data.previousQuestion
    }
    current = data
    const { suggestion, experiment, quiz, card } = data
    summary.replaceChildren()
    const results = []
    if (quiz?.latest) {
      results.push((quiz.latest.retry ? '错题重练' : '最近练习') + '  ' + quiz.latest.correct + '/' + quiz.latest.total)
      if (quiz.weakTopics.length) results.push('待复习  ' + quiz.weakTopics.join('、'))
    }
    if (experiment?.latest) {
      const { observed, steps, predicted } = experiment.latest
      results.push('已观察 ' + observed + '/' + steps + ' 步，预测 ' + predicted + ' 次')
    }
    if (results.length) summary.append(el('div', results.join('  ·  '), 'coach-stats'))
    const links = el('div', '', 'coach-row')
    if (quiz?.latest) links.append(action('复习计划', () => navigate('review')))
    const target = data.related.find(row => quiz?.weakTopics.includes(row.id)) ?? data.related[0]
    if (target) links.append(action('查看先修 · ' + target.id, () => onMap(target.id)))
    if (links.childElementCount) summary.append(links)
    if (suggestion && suggestion.reason !== 'requested') {
      const { reason, knowledgeId, action: next } = suggestion
      const row = el('div', '', 'coach-row advice')
      row.append(el('span', reasons[reason]))
      const label = knowledgeId ? '回顾 ' + knowledgeId : labels[next] ?? (next === 'experiment' ? '打开实验' : '去练习')
      if (reason === 'branches') row.append(action('请求辨析题', () => signal('quiz')))
      else row.append(action(label, () => {
        if (next === 'quiz' || next === 'experiment') navigate(next === 'quiz' ? 'quiz' : 'lab')
        else {
          const control = root.parentElement.querySelector('[data-action="' + next + '"]')
          if (control) {
            if (knowledgeId) control.dataset.suggested = knowledgeId
            control.click()
          }
        }
      }))
      summary.append(row)
    }
    const hypothesis = data.diagnosis?.[0]
    if (hypothesis && course.status === 'active') {
      const explain = hypothesis.action === 'explain'
      const row = el('div', '', 'coach-row coach-diagnosis')
      row.append(el('strong', '待验证的错因 · ' + hypothesis.topic),
        el('span', '近 30 天有 ' + hypothesis.count + ' 个题族的独立首答出错，可能与「' +
          hypothesis.misconceptionId + '」有关。' + (explain ? '可先看一个反例，再换题验证。' : '先用辨析题检查。')),
        action(explain ? '请求对比例子' : '请求辨析题', () => signal(explain ? 'example' : 'quiz')))
      summary.append(row)
    }
    if (card) {
      const note = el('section', '', 'coach-note')
      note.append(el('strong', 'AI 讲解'), el('div', card.message), el('b', card.question))
      summary.append(note)
    }
    if (course.status !== 'active') return
    if (!controls.childElementCount) {
      for (const [key, text] of Object.entries(intents)) {
        const button = action(text, () => signal(key))
        button.dataset.signal = key
        controls.append(button)
      }
    }
    for (const btn of controls.children) btn.setAttribute('aria-pressed', String(btn.dataset.signal === data.request))
    handoff.hidden = !data.request
    if (data.request) {
      const prompt = '请调用 teacher_context 读取课程 ' + courseId + ' 的当前请求（' + intents[data.request] +
        '），按请求生成内容并用对应工具保存，再用 brief=true 刷新 teacher_context。若会话或课程版本变更，重读完整上下文。用新版本调用 teacher_teach 把简短指导和一个问题发回课程。'
      const diagnostic = !hypothesis ? '' : data.request === 'quiz'
        ? ' 把 diagnosis 第一项当作待证伪的假设。用不同题族区分可能原因，先让学生预测，不给答案。'
        : data.request === 'example' ? ' 针对 diagnosis 第一项给一个对比例子和反例，提出独立验证问题，勿断言错因。' : ''
      const guidance = diagnostic + (data.request === 'quiz' && quiz?.weakTopics?.length
        ? ' 对有多条先修的错题，调用 teacher_graph_focus 核对依赖，按分支分别出辨析题并标记知识点，避免预判错因。' : '')
      handoff.replaceChildren(el('small', '请求已存在本机。把下面这段话发给已连接 Teacher 的 AI 助手，回复会显示在这里。'),
        el('div', prompt + guidance), action('复制给助手', async () => {
          try {
            await navigator.clipboard.writeText(prompt + guidance)
            status.textContent = '已复制'
          } catch { status.textContent = '请手动复制上方文字。' }
        }))
    }
  }

  async function sync(intent) {
    if (!alive || expired || loading) return
    loading = true
    try {
      if (intent) await request('signal', { courseId, revision, sessionId, evidence: current.evidence, request: intent })
      const result = await request('context', { courseId })
      if (!alive) return
      if (result.sessionId !== sessionId || result.revision !== revision) {
        expired = true
        controls.hidden = handoff.hidden = true
        summary.replaceChildren(action('课程已更新，重新打开', () => onLearn(courseId)))
        return
      }
      if (current?.evidence !== result.evidence) render(result)
      status.textContent = ''
    } catch (error) {
      if (alive) status.textContent = error.message === 'conflict'
        ? '其他窗口有更新。请刷新课程后重新选择。' : '反馈暂时不可用，请刷新课程。'
    } finally { loading = false }
  }
  const signal = key => sync(key)
  const refresh = () => { if (!document.hidden && !root.closest('[hidden]')) sync() }
  // A resource and the follow-up card can arrive in two separate commits.
  // Poll only the local service, never the model, for a bounded interval.
  const timer = setInterval(() => { if (Date.now() < watchUntil) refresh() }, 3200)
  window.addEventListener('focus', refresh)
  sync()
  return () => {
    alive = false
    clearInterval(timer)
    window.removeEventListener('focus', refresh)
  }
}
