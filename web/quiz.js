const drafts = new Map()
const letter = i => String.fromCharCode(65 + i)
const errors = {
  conflict: '题库在别处更新了。请重新打开题集，核对已选答案后再提交。',
  not_found: '课程或题集已不在当前学习空间。请刷新题库。',
  illegal: '目前没有可重练的错题，请刷新题库。',
  busy: '其他窗口正在保存，请稍后重试。',
  capacity: '题库已满，未能保存成绩。',
  corrupt: '题库校验失败，请先检查本机备份。',
}

function el(tag, text, cls) {
  const node = document.createElement(tag)
  if (text != null) node.textContent = text
  if (cls) node.className = cls
  return node
}

function button(label, run, cls = 'plain') {
  const node = el('button', label, cls)
  node.type = 'button'
  node.onclick = run
  return node
}

function row(...nodes) {
  const line = el('div', '', 'qz-row')
  line.append(...nodes)
  return line
}

export function mountQuiz(root, { request, course, onLearn }) {
  let alive = true, busy = false, filter = course?.courseId ?? ''
  const box = el('div', '', 'qz')
  const view = el('div')
  const alert = el('p', '', 'qz-error')
  alert.setAttribute('role', 'alert')
  alert.hidden = true
  box.append(alert, view)
  root.replaceChildren(box)

  async function load(read, render) {
    if (busy || !alive) return
    busy = true
    alert.hidden = true
    box.setAttribute('aria-busy', 'true')
    try {
      const data = await read()
      if (alive) render(data)
    } catch (error) {
      if (alive) {
        alert.replaceChildren(el('span', errors[error.message] ?? '暂时无法加载题库，请检查本机服务。'),
          button('刷新题库', list))
        alert.hidden = false
        alert.scrollIntoView({ block: 'nearest' })
      }
    } finally {
      busy = false
      box.removeAttribute('aria-busy')
    }
  }

  function list() {
    load(() => Promise.all([request('list', {}), request('quiz_list', {})]), ([courses, result]) => {
      const select = el('select')
      select.setAttribute('aria-label', '按课程筛选')
      select.add(new Option('全部课程', ''))
      for (const item of courses) select.add(new Option(item.courseId, item.courseId))
      if (!courses.some(item => item.courseId === filter)) filter = ''
      select.value = filter
      select.onchange = () => { filter = select.value; renderList() }
      function renderList() {
        const decks = result.quizzes.filter(q => !filter || q.courseId === filter)
        const title = el('div')
        title.append(el('h2', '自主练习'), el('p', decks.length + ' 份题集 · 交卷后查看解析'))
        const refresh = button('刷新题库', list)
        refresh.dataset.refreshList = ''
        view.replaceChildren(row(title, row(select, refresh)))
        if (!decks.length) {
          const empty = el('section', '', 'qz-empty')
          empty.append(el('h3', '把刚学的内容换个情境试一试'),
            el('p', courses.length ? '在已接入 Teacher 的对话中发送这条请求。保存后刷新题库。' : '请先在工作台新建课程，再让助手生成练习。'))
          if (courses.length) empty.append(el('blockquote',
            '请用 Teacher 为课程 ' + (filter || courses[0].courseId) + ' 设计 3 道新练习，调用 teacher_quiz_save 保存题集，先不要透露答案和解析。'))
          view.append(empty)
        }
        for (const deck of decks) {
          const card = el('article', '', 'qz-card')
          const details = el('div')
          details.append(el('small', deck.courseId + '  /  ' + deck.count + ' 题'), el('h3', deck.title),
            el('p', deck.latest ? '已练 ' + deck.attempts + ' 次 · 最近' + (deck.latest.retry ? '重练' : '全卷') +
              '答对 ' + deck.latest.correct + ' / ' + deck.latest.total : '尚未作答'))
          card.append(row(details, controls(deck)))
          view.append(card)
        }
      }
      renderList()
    })
  }

  function controls(deck) {
    const actions = row()
    if (deck.mistakes) actions.append(button('重练错题 · ' + deck.mistakes, () => open(deck.quizId, true)))
    actions.append(button(deck.attempts ? '重做全卷' : '开始练习', () => open(deck.quizId, false), 'cta'))
    return actions
  }

  function open(quizId, retry) {
    load(() => request('quiz_open', { quizId, retry }), deck => {
      const key = JSON.stringify([quizId, deck.attempts, retry])
      const answers = drafts.get(key) ?? deck.questions.map(() => [])
      const form = el('form')
      const count = el('span')
      const submit = el('button', '提交练习', 'cta')
      submit.type = 'submit'
      function update() {
        const done = answers.filter(a => a.length).length
        count.textContent = '已答 ' + done + ' / ' + answers.length
        submit.disabled = done !== answers.length
      }
      const panels = deck.questions.map((q, position) => {
        const panel = el('fieldset', '', 'qz-card')
        const multi = q.type === 'multiple'
        panel.append(el('legend', '第 ' + (q.index + 1) + ' 题 · ' + (multi ? '多选' : '单选')),
          el('h3', q.prompt))
        const inputs = q.options.map((option, i) => {
          const label = el('label')
          const input = el('input')
          input.type = multi ? 'checkbox' : 'radio'
          input.name = 'question-' + position
          input.checked = answers[position].includes(i)
          input.onchange = () => {
            answers[position] = inputs.flatMap((item, index) => item.checked ? [index] : [])
            drafts.set(key, answers)
            update()
          }
          label.append(input, el('b', letter(i)), el('span', option))
          panel.append(label)
          return input
        })
        form.append(panel)
        return panel
      })
      const assistance = el('select')
      assistance.name = 'assistance'
      assistance.setAttribute('aria-label', '本次是否使用提示')
      assistance.add(new Option('未说明是否用提示', ''))
      assistance.add(new Option('独立作答', 'alone'))
      assistance.add(new Option('使用过提示或资料', 'help'))
      const foot = row(count, assistance, submit)
      form.append(foot)
      update()
      view.replaceChildren(row(button('← 题库', list), el('small', deck.courseId + (retry ? ' · 错题重练' : ' · 全卷'))),
        el('h2', deck.title), form)
      form.onsubmit = async event => {
        event.preventDefault()
        if (busy || submit.disabled) return
        for (const panel of panels) panel.disabled = true
        submit.disabled = true
        assistance.disabled = true
        const assisted = assistance.value ? assistance.value === 'help' : undefined
        await load(() => request('quiz_submit', { quizId, retry, revision: deck.revision, answers, assisted }), result => {
          drafts.delete(key)
          result.feedback.forEach((f, i) => {
            const panel = panels[i]
            const note = el('div', '', f.right ? 'qz-right' : 'qz-wrong')
            note.append(el('strong', (f.right ? '正确' : '需要回顾') + ' · 答案 ' + f.correct.map(letter).join('、')),
              el('p', f.explanation), el('small', deck.questions[i].knowledgeId))
            panel.append(note)
          })
          const score = el('section', '', 'qz-score')
          score.append(row(el('h3', '答对 ' + result.latest.correct + ' / ' + result.latest.total),
            button('返回课程', () => onLearn(deck.courseId))))
          score.append(el('small', (deck.attempts ? '重练' : '首次提交') + ' · ' +
            assistance.selectedOptions[0].text + ' · 按本次自报记录'))
          form.prepend(score)
          foot.replaceChildren(button('← 题库', list), controls(result))
          score.scrollIntoView({ block: 'nearest' })
        })
        if (submit.isConnected) {
          assistance.disabled = false
          for (const panel of panels) panel.disabled = false
          update()
        }
      }
    })
  }

  list()
  return () => { alive = false; box.remove() }
}
