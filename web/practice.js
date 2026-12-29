import { mathTopics, mathProblem } from '../src/core/practice-math.js'
import { codeTopics, codeProblem } from '../src/core/practice-code.js'
import { validCase } from '../src/core/practice-runner.js'

function el(tag, text, cls) {
  const node = document.createElement(tag)
  if (text != null) node.textContent = text
  if (cls) node.className = cls
  return node
}
function button(label, action, cls = 'plain') {
  const node = el('button', label, cls)
  node.type = 'button'
  node.onclick = action
  return node
}
function field(tag, name, value) {
  const node = el(tag, value)
  node.id = 'practice-' + name
  return node
}

const topics = [...mathTopics, ...codeTopics]
const storageKey = 'teacher-practice-v1'
function restore() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(storageKey))
    if (saved && typeof saved === 'object' && !Array.isArray(saved) && topics.every(t => {
      const s = saved[t.id]
      return s === undefined || (s && typeof s.draft === 'string' && s.draft.length <= 16000 &&
        Number.isSafeInteger(s.variant) && s.variant >= 0 && ['new', 'retry', 'pass', 'help'].includes(s.state))
    })) return saved
  } catch { /* Private windows can disable storage. */ }
  return {}
}

// The editor, answers and attempts stay in this tab. A passing run is not
// submitted as independent learning evidence to the course or quiz store.
export function mountPractice(root) {
  const saved = restore()
  const menu = el('nav', null, 'practice-menu')
  menu.setAttribute('aria-label', '练习题目')
  const panel = el('article', null, 'practice-panel')
  const status = el('small', '草稿和进度仅留在此标签页')
  const progress = el('b')
  const retry = button('重练错题', () => {
    const start = topics.indexOf(topic) + 1
    const next = [...topics.slice(start), ...topics.slice(0, start)].find(t => saved[t.id]?.state === 'retry') ?? topic
    show(next)
    panel.querySelector('textarea').focus()
  })
  const header = el('div', null, 'practice-header')
  header.append(progress, status, retry)
  root.append(header, menu, panel)
  let topic, worker, timer
  function save() {
    try { sessionStorage.setItem(storageKey, JSON.stringify(saved)) }
    catch { status.textContent = '当前浏览器无法保存草稿，刷新后会丢失' }
  }
  function update() {
    let done = 0, failed = 0
    const offset = menu.scrollTop
    menu.replaceChildren()
    let subject
    for (const t of topics) {
      if (subject !== t.subject) {
        subject = t.subject
        menu.append(el('small', subject))
      }
      const state = saved[t.id]?.state
      const item = button(t.title, () => show(t), 'practice-item')
      item.dataset.topic = t.id
      if (t === topic) item.setAttribute('aria-current', 'step')
      if (state === 'pass' || state === 'help') done++
      if (state === 'retry') failed++
      const mark = { retry: '重练', pass: '通过', help: '辅助通过' }[state]
      if (mark) item.append(el('span', mark))
      menu.append(item)
    }
    menu.scrollTop = offset
    progress.textContent = '当前通过 ' + done + ' / ' + topics.length
    retry.disabled = !failed
    retry.textContent = failed ? '重练错题 · ' + failed : '重练错题'
  }
  function stop() {
    worker?.terminate()
    worker = null
    clearTimeout(timer)
  }
  function show(t) {
    stop()
    topic = t
    const code = codeProblem(t.id)
    const s = saved[t.id] ??= { draft: code?.starter ?? '', variant: 0, state: 'new' }
    const task = code ?? mathProblem(t.id, s.variant)
    update()
    const top = el('div', null, 'practice-line')
    const change = button('换一道', () => {
      saved[t.id] = { variant: s.variant + 1, draft: '', state: 'new' }
      save()
      show(t)
    })
    change.id = 'practice-variant'
    top.append(el('small', code ? '编程   /   JavaScript' : t.subject + '   /   第 ' + (s.variant + 1) + ' 题'))
    if (!code) top.append(change)
    const prompt = field('p', 'prompt', task.prompt)
    const input = field('textarea', 'answer')
    input.className = code ? 'practice-code' : 'practice-math'
    input.rows = code ? 9 : 2
    input.spellcheck = false
    input.maxLength = code ? 16000 : 120
    input.placeholder = task.placeholder ?? ''
    input.value = s.draft
    const label = el('label', code ? '填写 solve 函数' : '你的计算过程或结果')
    label.htmlFor = input.id
    const editor = el('div', null, 'practice-editor')
    const caption = el('div', null, 'practice-line')
    caption.append(label, el('small', code ? '本机隔离运行 · Ctrl + Enter' : '支持分数与四则运算 · Enter 提交'))
    const lines = el('div', '', 'practice-lines')
    lines.setAttribute('aria-hidden', 'true')
    function numberLines() {
      lines.textContent = input.value.split('\n').map((_, i) => i + 1).join('\n')
      lines.scrollTop = input.scrollTop
    }
    const surface = el('div', '', 'practice-surface')
    if (code) {
      input.wrap = 'off'
      input.onscroll = () => { lines.scrollTop = input.scrollTop }
      surface.append(lines)
      numberLines()
    }
    surface.append(input)
    editor.append(caption, surface)
    const custom = field('details', 'custom')
    const args = field('input', 'args'), expected = field('input', 'expected')
    if (code) {
      const group = el('div', null, 'practice-case')
      for (const [control, label, sample] of [
        [args, '参数列表', code.tests[0].args], [expected, '预期返回值', code.tests[0].expected],
      ]) {
        control.placeholder = JSON.stringify(sample)
        control.maxLength = 2000
        const title = el('label', label)
        title.append(control)
        group.append(title)
      }
      custom.append(el('summary', '添加自定义测试'), group,
        el('small', '按示例填写 JSON，收起后停用。自测结果单独显示，不计入题目通过数。'))
    }
    const feedback = field('p', 'feedback')
    feedback.setAttribute('role', 'status')
    const results = field('div', 'results')
    const hint = el('details'), solution = el('details')
    hint.append(el('summary', '给我提示'), el('p', task.hint))
    solution.append(el('summary', code ? '参考实现' : '解题步骤'), el(code ? 'pre' : 'p', task.solution))
    hint.ontoggle = solution.ontoggle = () => {
      if (hint.open || solution.open) {
        s.assisted = true
        save()
      }
    }
    const run = button(code ? '运行测试' : '检查答案', submit, 'cta')
    run.id = 'practice-run'
    const reset = button(code ? '恢复模板' : '清空', () => {
      input.value = code?.starter ?? ''
      input.oninput()
      input.focus()
    })
    const buttons = el('div', null, 'practice-actions')
    buttons.append(run, reset)
    const next = button('下一题 →', () => show(topics[(topics.indexOf(t) + 1) % topics.length]))
    buttons.append(next)
    function message(state, text) {
      feedback.dataset.state = state
      feedback.textContent = text
      if (text && !root.hidden && panel.scrollHeight > panel.clientHeight) {
        feedback.scrollIntoView({ block: 'nearest' })
      }
    }
    function busy(value) {
      input.readOnly = reset.disabled = change.disabled = next.disabled = value
      args.disabled = expected.disabled = value
      run.textContent = value ? '停止运行' : code ? '运行测试' : '检查答案'
    }
    function finish(ok, text) {
      stop()
      busy(false)
      s.state = ok ? s.assisted ? 'help' : 'pass' : 'retry'
      message(ok ? 'pass' : 'fail', text)
      update()
      save()
    }
    function unavailable() {
      stop()
      busy(false)
      message('idle', '运行环境未能启动，请刷新后重试。')
    }
    function submit() {
      if (worker) {
        stop()
        busy(false)
        message('idle', '已停止，代码仍在编辑器中。')
        return
      }
      if (!input.value.trim()) {
        message('idle', '请先填写答案。')
        return input.focus()
      }
      results.replaceChildren()
      if (!code) {
        const checked = task.check(input.value)
        finish(checked.ok, checked.feedback)
        return
      }
      let extra
      if (custom.open && (args.value.trim() || expected.value.trim())) {
        try {
          extra = { args: JSON.parse(args.value), expected: JSON.parse(expected.value), label: '自定义' }
          if (!validCase(task, extra)) throw Error()
        } catch {
          message('idle', '请核对自定义参数列表与预期值的类型和 JSON 格式。')
          return
        }
      }
      message('busy', '正在本机运行测试…')
      busy(true)
      try {
        worker = new Worker(new URL('./practice-worker.js', import.meta.url), { type: 'module' })
      } catch { return unavailable() }
      const current = worker
      timer = setTimeout(() => finish(false, '运行超时，请检查循环和递归。'), 4500)
      current.onerror = () => {
        if (worker === current) unavailable()
      }
      current.onmessage = ({ data }) => {
        if (current !== worker) return
        if (data.unavailable) return unavailable()
        if (data.error) return finish(false, data.error)
        const count = data.rows.filter(r => r.ok).length
        results.dataset.builtInScore = count + ' / ' + code.tests.length
        const checks = extra ? [...code.tests, extra] : code.tests
        const rows = extra ? [...data.rows, data.extra] : data.rows
        for (const [index, test] of checks.entries()) {
          const row = rows[index]
          const entry = el('details')
          const title = el('summary')
          title.append(el('b', row.ok ? '✓ 通过' : '× 未通过'), el('span', test.label),
            el('code', 'solve(' + test.args.map(a => JSON.stringify(a)).join(', ') + ')'))
          entry.append(title, el('pre', '期望  ' + JSON.stringify(test.expected) + '\n实际  ' + row.actual))
          entry.open = !row.ok && index === rows.findIndex(r => !r.ok)
          results.append(entry)
        }
        finish(count === code.tests.length, '通过 ' + count + ' / ' + code.tests.length + ' 组测试' +
          (extra ? (data.extra.ok ? ' · 自定义通过' : ' · 自定义未通过') : ''))
      }
      current.postMessage({ id: t.id, source: input.value, extra })
    }
    args.oninput = expected.oninput = () => {
      results.replaceChildren()
      message('idle', '')
    }
    input.oninput = () => {
      s.draft = input.value
      if (code) numberLines()
      if (s.state === 'pass' || s.state === 'help') {
        s.state = 'new'
        update()
      }
      feedback.textContent = ''
      delete feedback.dataset.state
      results.replaceChildren()
      save()
    }
    input.onkeydown = e => {
      if (e.isComposing || e.keyCode === 229 || input.readOnly) return
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey || (!code && !e.shiftKey))) {
        e.preventDefault()
        submit()
      }
    }
    panel.replaceChildren(top, el('h2', t.title), prompt)
    if (code) {
      const example = code.tests[0]
      panel.append(el('code', 'solve(' + example.args.map(a => JSON.stringify(a)).join(', ') +
        ')  →  ' + JSON.stringify(example.expected), 'practice-example'))
    }
    panel.append(editor, buttons)
    if (code) panel.append(custom)
    panel.append(feedback, results, hint, solution)
    panel.scrollTop = 0
    if (menu.scrollHeight > menu.clientHeight) {
      menu.querySelector('[aria-current]').scrollIntoView({ block: 'nearest' })
    }
  }
  update()
  panel.append(el('h2', '选择一道练习'), el('p', '从题目目录选择数学、计算机基础或编程题。选过的题可以随时回来继续。'))
}
