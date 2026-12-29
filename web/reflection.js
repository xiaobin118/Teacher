function el(tag, text, className) {
  const node = document.createElement(tag)
  if (text != null) node.textContent = text
  if (className) node.className = className
  return node
}

function row(...nodes) {
  const line = el('div', null, 'reflection-row')
  line.append(...nodes)
  return line
}

function button(action, text, run, style = 'plain') {
  const btn = el('button', text, style)
  btn.type = 'button'
  btn.dataset.action = action
  btn.onclick = run
  return btn
}

function editor(label, maxLength, rows, placeholder) {
  const field = el('label', label)
  const input = el('textarea')
  input.maxLength = maxLength
  input.rows = rows
  input.placeholder = placeholder
  input.required = true
  input.spellcheck = false
  input.autocomplete = 'off'
  input.oninput = () => input.setCustomValidity('')
  field.append(input)
  return { field, input }
}

export function mountReflection(root, { request, courseId, sessionId, topic, title, onChange, language }) {
  const t = (zh, en) => language === 'en' ? en : zh
  const target = { courseId, sessionId, topic }
  const box = el('details', null, 'campus-card reflection')
  box.id = 'reflection'
  box.lang = t('zh-CN', 'en')
  const summary = el('summary')
  summary.append(el('strong', t('说说你的思路', 'Explain your reasoning')),
    el('small', t('本机记录 · 可选 AI 反馈', 'Local notes · Optional AI feedback')))
  const form = el('fieldset', null, 'reflection-body')
  const question = editor(t('问题', 'Question'), 1000, 2, t('你在思考什么？', 'What are you working on?'))
  question.input.id = 'reflection-question'
  question.input.value = t('你会怎样用一个例子解释「', 'How would you explain “') +
    (title || topic) + t('」？为什么这个例子合适？', '” with an example? Why does it fit?')
  const answer = editor(t('我的回答', 'My answer'), 5000, 4,
    t('写下你的判断、依据，以及还拿不准的地方。', 'Describe your reasoning and any doubts.'))
  answer.input.id = 'reflection-answer'
  const share = el('input')
  share.type = 'checkbox'
  share.id = 'reflection-share'
  share.autocomplete = 'off'
  const consent = el('label', null, 'reflection-consent')
  consent.append(share, t('允许宿主 AI 读取本次问题和回答', 'Allow the host AI to read this question and answer'))
  const privacy = el('small', t('明文保存在本机，不自动发送。勾选后，宿主 AI 可通过 Teacher 读取这条记录，内容可能离开本机。请勿填写敏感信息。',
    'Stored locally in plain text. Nothing is sent automatically. If you opt in, the host AI can read this entry via Teacher and its contents may leave this device. Omit sensitive data.'))
  privacy.id = 'reflection-privacy'
  share.setAttribute('aria-describedby', privacy.id)
  const save = button('save', '', submit, 'cta')
  save.id = 'reflection-save'
  share.onchange = () => {
    save.textContent = share.checked ? t('保存并授权读取', 'Save and allow access') : t('仅保存在本机', 'Save locally')
  }
  share.onchange()
  const refresh = button('refresh', t('刷新反馈', 'Refresh feedback'), () => sync())
  refresh.id = 'reflection-refresh'
  const counter = el('strong')
  const heading = row(counter, refresh)
  heading.classList.add('reflection-heading')
  const status = el('div', null, 'reflection-status')
  status.setAttribute('role', 'status')
  const alert = el('div', null, 'reflection-alert')
  alert.setAttribute('role', 'alert')
  const prompt = el('div', null, 'reflection-prompt')
  prompt.hidden = true
  prompt.id = 'reflection-prompt'
  const example = el('p', t('请用 teacher_reasoning_pending 读取一条已授权的回答，引用我的原话，并用 teacher_reasoning_propose 提交一个可能的解释和下一步建议。',
    'Use teacher_reasoning_pending for one shared answer. Quote my words and use teacher_reasoning_propose to suggest a possible interpretation and a next step. ') +
    JSON.stringify(target))
  prompt.append(el('strong', t('在已连接 Teacher 的 AI 对话里这样问', 'Ask your AI connected to Teacher')), example,
    el('small', t('每次按保存顺序读取一条。AI 回复后，点击「刷新反馈」。', 'One entry at a time, oldest first. Refresh feedback here after the AI replies.')))
  const list = el('div', null, 'reflection-list')
  const options = row(consent, save)
  options.classList.add('reflection-options')
  form.append(question.field, answer.field, privacy, options, heading, status, alert, prompt, list)
  box.append(summary, form)
  root.replaceChildren(box)

  const active = () => box.isConnected && root.contains(box)
  const labels = {
    private: t('仅本机', 'Local only'), pending: t('已授权 · 等待反馈', 'Shared · Awaiting feedback'),
    proposed: t('待你确认', 'Review needed'), accepted: t('已接受', 'Accepted'),
    corrected: t('已修正', 'Corrected'), rejected: t('已拒绝', 'Rejected'),
  }
  const errors = {
    invalid: t('请检查文字长度和特殊字符。', 'Check lengths and unsupported characters.'),
    capacity: t('课程记录已满，请先删除不需要的记录。', 'Course notebook full. Delete unused entries first.'),
    conflict: t('记录有变化。请刷新反馈，若仍失败请重新打开课程。', 'Records changed. Refresh feedback or reopen the course.'),
    not_found: t('找不到记录，请刷新反馈。', 'Entry unavailable. Refresh feedback.'),
    illegal: t('这条反馈已处理，请刷新反馈。', 'Already reviewed. Refresh feedback.'),
    corrupt: t('记录未通过校验，请检查本机备份。', 'Invalid records. Check your local backup.'),
    busy: t('本机正在保存，请稍后重试。', 'Another save is in progress. Try again shortly.'),
  }
  let revision
  save.disabled = true
  box.ontoggle = () => { if (box.open) sync() }

  function valid(input) {
    if (!input.value.trim()) input.setCustomValidity(t('请填写内容。', 'Enter some text.'))
    return input.reportValidity()
  }

  function submit() {
    if (!valid(question.input) || !valid(answer.input)) return
    sync('reasoning_submit', { question: question.input.value, answer: answer.input.value, share: share.checked })
  }

  // Serialize writes with the subsequent read. A failed read must not invite a second submission.
  async function sync(command, fields) {
    if (!active() || form.disabled || (command && revision == null)) return
    const focused = document.activeElement
    const focusId = focused.closest('.reflection-item')?.dataset.id
    form.disabled = true
    alert.textContent = ''
    status.textContent = command ? t('正在保存…', 'Saving…') : t('正在读取…', 'Loading…')
    let saved
    try {
      if (command) {
        saved = await request(command, { ...target, revision, ...fields })
        if (!active()) return
        if (command === 'reasoning_submit') {
          answer.input.value = ''
          share.checked = false
          share.onchange()
        }
      }
      const result = await request('reasoning_list', target)
      if (!active()) return
      revision = result.revision
      render(result.items)
      status.textContent = saved?.status === 'deleted' ? t('记录已删除。', 'Entry deleted.')
        : saved ? labels[saved.status] : t('已刷新。', 'Up to date.')
    } catch (error) {
      if (!active()) return
      const code = error?.code ?? error?.message
      if (saved || !command || !['invalid', 'capacity', 'busy'].includes(code)) {
        revision = undefined
        // Keep correction drafts for a retry, but never present outdated permissions or feedback.
        list.hidden = prompt.hidden = true
        counter.textContent = t('本知识点的记录', 'Topic notes')
      }
      status.textContent = saved ? t('已保存。', 'Saved.') : ''
      alert.textContent = errors[code] ?? t('请检查本机服务并刷新反馈。', 'Check the local service and refresh feedback.')
    } finally {
      if (active()) {
        form.disabled = false
        save.disabled = revision == null
        if (box.open && document.activeElement === document.body && (form.contains(focused) || focusId)) {
          const item = [...list.children].find(node => node.dataset.id === focusId)
          const next = focused.isConnected && !focused.disabled && !focused.closest('[hidden]') ? focused
            : list.hidden ? refresh : item ?? refresh
          next.focus({ preventScroll: true })
        }
        if (saved && command === 'reasoning_review') onChange?.()
      }
    }
  }

  function render(items) {
    const drafts = new Map()
    for (const input of list.querySelectorAll('.reflection-correction:not([hidden]) textarea')) {
      drafts.set(input.closest('.reflection-item').dataset.id, input.value)
    }
    counter.textContent = t('本知识点的记录', 'Topic notes') + ' · ' + items.length
    prompt.hidden = !items.some(item => item.status === 'pending')
    list.hidden = false
    list.replaceChildren(...items.map(item => entry(item, drafts.get(item.id))))
  }

  function entry(item, draft) {
    const { id, status, proposal } = item
    const card = el('article', null, 'reflection-item')
    card.dataset.status = status
    card.dataset.id = id
    card.tabIndex = -1
    const review = (action, extra) => sync('reasoning_review', { id, action, ...extra })
    const remove = button('delete', t('删除', 'Delete'), () => {
      if (confirm(t('删除这条本机记录及反馈？无法撤回 AI 已读取的内容。',
        'Delete this local entry and feedback? Content already read by the AI cannot be recalled.'))) review('delete')
    }, 'reflection-delete')
    const date = new Date(item.createdAt).toLocaleString(box.lang, { dateStyle: 'short', timeStyle: 'short' })
    card.append(row(el('span', labels[status], 'reflection-badge'), el('small', date), remove),
      el('strong', item.question), el('p', item.answer, 'reflection-answer'))
    if (!proposal) return card
    const feedback = el('div', null, 'reflection-feedback')
    feedback.append(el('strong', t('AI 引用的原话', 'Your words quoted by AI')), el('blockquote', proposal.evidence),
      el('strong', t('AI 的推测', 'AI hypothesis')), el('p', proposal.hypothesis),
      el('strong', t('建议下一步', 'Suggested next step')), el('p', proposal.suggestion))
    if (item.correction) feedback.append(el('strong', t('我的修正', 'My correction')), el('p', item.correction))
    card.append(feedback)
    if (status !== 'proposed') return card
    const correction = editor(t('我的修正', 'My correction'), 500, 3, t('我实际的想法是…', 'What I meant was…'))
    const edit = el('div', null, 'reflection-correction')
    const change = button('correct', t('修正', 'Correct'), () => {
      actions.hidden = true
      edit.hidden = false
      correction.input.focus()
    })
    const actions = row(button('accept', t('接受', 'Accept'), () => review('accept'), 'cta'), change,
      button('reject', t('拒绝', 'Reject'), () => review('reject')))
    actions.hidden = draft != null
    edit.hidden = !actions.hidden
    correction.input.value = draft ?? ''
    edit.append(correction.field, row(button('confirm-correction', t('确认修正', 'Save correction'), () => {
      if (valid(correction.input)) review('correct', { correction: correction.input.value })
    }, 'cta'), button('cancel', t('取消', 'Cancel'), () => {
      edit.hidden = true
      actions.hidden = false
      change.focus()
    })))
    card.append(el('small', t('决定提交后无法更改。接受或修正会标记讨论重点，不计入测验成绩。',
      'Decisions are final. Accepting or correcting marks a discussion focus without affecting scores.')), actions, edit)
    return card
  }
}
