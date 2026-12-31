import { mountFlow, mountLaunch } from './learning.js'
const drafts = new Map()
const letter = i => String.fromCharCode(65 + i)
const roles = { practice: '基础练习', near: '同类变式', transfer: '迁移应用', retention: '延迟复测', debug: '读码调试' }
const reports = { unknown: '未说明', alone: '独立作答', help: '查资料或求助' }
const errors = {
  conflict: '题库在别处更新了。请重新打开题集，核对已选答案后再提交。',
  not_found: '课程或题集已不在当前学习空间。请刷新题库。',
  illegal: '当前题集不支持这次操作，请刷新题库。',
  busy: '其他窗口正在保存，请稍后重试。',
  capacity: '题库已满，未能保存记录。',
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

function reportSelect(name, label, value) {
  const select = el('select')
  select.name = name
  select.setAttribute('aria-label', label)
  const global = name === 'assistance'
  if (!global) select.add(new Option('随整卷', 'inherit'))
  for (const [key, text] of Object.entries(reports)) {
    select.add(new Option(text, global && key === 'unknown' ? '' : key))
  }
  select.value = value
  return select
}

function scoreCard(result, onLearn) {
  const score = el('section', '', 'qz-score')
  const { latest, feedback } = result
  const title = (result.attempts === 1 ? '首次提交' : '重练') + ' · 答对 ' + latest.correct + ' / ' + latest.total
  score.append(row(el('h3', title), button('返回课程', () => onLearn(result.courseId))))
  const groups = el('div', '', 'qz-groups')
  for (const [value, label] of [[false, '独立作答'], [true, '辅助作答'], [null, '未说明']]) {
    const items = feedback.filter(item => item.assisted === value)
    if (items.length) groups.append(el('span', label + ' · 答对 ' + items.filter(item => item.right).length + ' / ' + items.length))
  }
  score.append(groups)
  return score
}

export function mountQuiz(root, { request, course, onLearn, demo, initialQuiz, onReady }) {
  let releaseLaunch
  let alive = true, busy = false, filter = course?.courseId ?? ''
  const box = el('div', '', 'qz')
  const view = el('fieldset', '', 'qz-view')
  const alert = el('p', '', 'qz-error')
  alert.setAttribute('role', 'alert')
  alert.hidden = true
  box.append(alert, view)
  root.replaceChildren(box)

  async function load(read, render) {
    if (busy || !alive) return
    busy = true
    view.disabled = true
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
      view.disabled = false
      box.removeAttribute('aria-busy')
    }
  }

  function list() {
    releaseLaunch?.()
    load(() => Promise.all([request('dashboard', {}), request('quiz_list', {})]), ([courses, result]) => {
      const select = el('select')
      select.setAttribute('aria-label', '按课程筛选')
      select.add(new Option('全部课程', ''))
      for (const item of courses) select.add(new Option(item.goal, item.courseId))
      if (!courses.some(item => item.courseId === filter)) filter = ''
      select.value = filter
      select.onchange = () => { filter = select.value; renderList() }
      function renderList() {
        const decks = result.quizzes.filter(q => !filter || q.courseId === filter)
        const title = el('div')
        title.append(el('p', decks.length + ' 份题集 · 交卷后查看解析'))
        const refresh = button('刷新题库', list)
        refresh.dataset.refreshList = ''
        view.replaceChildren(row(title, row(select, refresh)))
        releaseLaunch?.()
        if (!demo) {
          const launch = el('div')
          view.append(launch)
          releaseLaunch = mountLaunch(launch, { request, mode: 'quiz', courseId: filter || undefined,
            onReady(result) { filter = result.courseId; open(result.quizId, false) } })
        }
        if (!decks.length) view.append(el('p', '暂无课程题集', 'qz-empty'))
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
    releaseLaunch?.()
    load(() => request('quiz_open', { quizId, retry }), deck => {
      // Keep drafts across unrelated bank revisions, never across submissions.
      const key = JSON.stringify([deck.courseId, quizId, retry])
      const saved = drafts.get(key)
      const draft = saved?.attempts === deck.attempts ? saved : {
        attempts: deck.attempts, answers: deck.questions.map(() => []),
        global: '', overrides: deck.questions.map(() => 'inherit'),
      }
      const { answers, overrides } = draft
      const form = el('form')
      const count = el('span')
      count.setAttribute('role', 'status')
      const progress = el('progress')
      progress.max = answers.length
      progress.setAttribute('aria-label', '答题进度')
      const submit = el('button', '提交练习', 'cta')
      submit.type = 'submit'
      const defaults = el('div', '', 'qz-defaults')
      const global = reportSelect('assistance', '整卷默认作答方式', draft.global)
      const description = el('div')
      description.append(el('strong', '整卷默认作答方式'),
        el('p', '可逐题修改，未说明的题目保留为未知。'))
      defaults.append(row(description, global))
      if (deck.questions.some(q => q.hintCount)) {
        defaults.append(el('p', '先选答案再看提示。看过提示的题目自动记为辅助作答，外部帮助可另行标注。'))
      }
      form.append(defaults)
      global.onchange = () => {
        draft.global = global.value
        drafts.set(key, draft)
        for (const item of panels) item.updateReport()
      }
      function update() {
        const done = answers.filter(a => a.length).length
        count.textContent = '已答 ' + done + ' / ' + answers.length
        progress.value = done
        submit.disabled = done !== answers.length
      }

      const panels = deck.questions.map((q, position) => {
        const panel = el('fieldset', '', 'qz-card')
        const multi = q.type === 'multiple'
        const number = '第 ' + (q.index + 1) + ' 题'
        const legend = el('legend', number + ' · ' + (multi ? '多选' : '单选'))
        legend.append(el('span', roles[q.role] ?? roles.practice, 'qz-role'))
        panel.append(legend, el(q.role === 'debug' ? 'pre' : 'h3', q.prompt))
        const inputs = q.options.map((option, i) => {
          const label = el('label')
          const input = el('input')
          input.type = multi ? 'checkbox' : 'radio'
          input.name = 'question-' + position
          input.checked = answers[position].includes(i)
          input.onchange = () => {
            answers[position] = inputs.flatMap((item, index) => item.checked ? [index] : [])
            drafts.set(key, draft)
            updateHint()
            update()
          }
          label.append(input, el('b', letter(i)), el('span', option))
          panel.append(label)
          return input
        })

        const tools = el('div', '', 'qz-tools')
        const caption = el('span')
        const report = reportSelect('assistance-' + position, number, overrides[position])
        report.onchange = () => {
          overrides[position] = report.value
          drafts.set(key, draft)
        }
        // A hint fixes the grading condition. The dropdown then records outside help only.
        function updateReport() {
          caption.textContent = q.hintLevel ? '外部帮助' : '本题作答方式'
          report.setAttribute('aria-label', number + ' · ' + caption.textContent)
          const alone = q.hintLevel ? '未用外部帮助' : reports.alone
          report.querySelector('option[value=alone]').text = alone
          report.options[0].text = '随整卷 · ' + (global.value === 'alone' ? alone : reports[global.value || 'unknown'])
        }
        updateReport()
        tools.append(row(caption, report))
        const hints = el('div', '', 'qz-hints')
        hints.setAttribute('aria-live', 'polite')
        function showHint(text, level) {
          if (!hints.childElementCount) hints.append(el('span', '已记为辅助作答'))
          const entry = el('div')
          entry.append(el('strong', '提示 ' + level), el('p', text))
          hints.append(entry)
        }
        const hint = button('', () => {
          if (hint.disabled) return
          load(() => request('quiz_hint', { quizId, retry, revision: deck.revision, index: q.index }), data => {
            deck.revision = data.revision
            q.hintLevel = data.level
            showHint(data.hint, data.level)
            updateReport()
            updateHint()
          })
        }, 'qz-hint')
        hint.dataset.hint = q.index
        function updateHint() {
          if (!q.hintCount) return
          const complete = q.hintLevel >= q.hintCount
          hint.hidden = complete
          hint.disabled = complete || !answers[position].length
          hint.textContent = complete ? '提示已看完' : '查看提示 ' + (q.hintLevel + 1) + ' / ' + q.hintCount
        }
        if (q.hintCount) {
          q.hints.slice(0, q.hintLevel).forEach((text, i) => showHint(text, i + 1))
          updateHint()
          tools.append(hint)
          panel.append(hints)
        }
        panel.append(tools)
        form.append(panel)
        return { panel, tools, updateReport }
      })
      const foot = row(row(count, progress), submit)
      form.append(foot)
      update()
      view.replaceChildren(row(button('← 题库', list), el('small', deck.courseId + (retry ? ' · 错题重练' : ' · 全卷'))),
        el('h2', deck.title), form)
      view.scrollIntoView({ block: 'start' })
      form.onsubmit = event => {
        event.preventDefault()
        if (busy || submit.disabled) return
        const assistance = overrides.map(value => {
          const report = value === 'inherit' ? global.value : value
          return report === 'alone' ? false : report === 'help' ? true : null
        })
        load(() => request('quiz_submit', { quizId, retry, revision: deck.revision, answers, assistance }), result => {
          drafts.delete(key)
          submit.disabled = true
          result.feedback.forEach((f, i) => {
            const { panel, tools } = panels[i]
            panel.disabled = true
            tools.remove()
            const note = el('div', '', f.right ? 'qz-right' : 'qz-wrong')
            const condition = f.assisted == null ? '未说明' : f.assisted ? '辅助作答' : '独立作答'
            const source = f.hintLevel ? ' · 已看 ' + f.hintLevel + ' 条提示' : ''
            note.append(el('strong', (f.right ? '正确' : '需要回顾') + ' · 答案 ' + f.correct.map(letter).join('、')),
              el('p', f.explanation), el('small', condition + source + ' · ' + deck.questions[i].knowledgeId))
            panel.append(note)
          })
          const score = scoreCard(result, onLearn)
          defaults.replaceWith(score)
          if (!demo && onReady) {
            const next = el('div')
            score.append(next)
            releaseLaunch = mountFlow(next, { request, courseId: result.courseId, surface: 'score', onReady }).dispose
          }
          foot.replaceChildren(button('← 题库', list), controls(result))
          score.scrollIntoView({ block: 'nearest' })
        })
      }
    })
  }

  if (initialQuiz) open(initialQuiz, false)
  else list()
  return () => { releaseLaunch?.(); alive = false; box.remove() }
}
