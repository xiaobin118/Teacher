import { createDebugSession, debugCases } from '../src/core/debug.js'

function el(tag, text) {
  const node = document.createElement(tag)
  if (text != null) node.textContent = text
  return node
}

function variables(input) {
  return Object.entries(input).map(([name, value]) =>
    name + ' = ' + (Array.isArray(value) ? '[' + value.join(', ') + ']' : value)).join('    ')
}

function feedback(attempt, actual) {
  if (attempt === null) return '已跳过预测'
  return '你预测 ' + attempt + (attempt === actual ? '，与输出一致' : '，与输出不同')
}

export function mountDebug(root, props = {}) {
  const { request, onTransfer } = props
  const box = el('div')
  box.className = 'dbg'
  box.innerHTML = '<div class="dbg-top"><label>练习 <select data-debug-case></select></label>' +
    '<small>逐行跟踪 Python 程序。草稿只保留在本页。</small></div><div data-debug-body></div>'
  root.replaceChildren(box)
  const chooser = box.querySelector('select'), host = box.querySelector('[data-debug-body]')
  const exercises = new Map()
  let active = true

  for (const item of debugCases) chooser.add(new Option(item.title, item.id))
  chooser.onchange = show
  function show() {
    const id = chooser.value
    if (!exercises.has(id)) exercises.set(id, practice(id))
    host.replaceChildren(exercises.get(id))
  }

  function practice(id) {
    const trial = createDebugSession(id)
    const page = el('section')
    const find = selector => page.querySelector(selector)
    page.innerHTML = `
      <ol class="dbg-progress" aria-label="练习步骤"><li>预测输出</li><li>定位与解释</li><li>换例验证</li></ol>
      <h2 tabindex="-1"></h2>
      <div class="dbg-grid">
        <div class="dbg-editor">
          <div class="dbg-row dbg-bar"><strong>Python</strong><span data-version></span></div>
          <div class="dbg-input"><small>输入</small><code></code></div>
          <div class="dbg-code"></div>
          <div class="dbg-trace" hidden>
            <div class="dbg-row">
              <button type="button" class="plain" data-debug-back>上一步</button>
              <span data-position></span>
              <button type="button" class="plain" data-next>下一步</button>
            </div>
            <input type="range" min="1" aria-label="查看执行步骤">
            <div role="status"><strong data-debug-note></strong><div class="dbg-state"></div></div>
          </div>
        </div>
        <div class="dbg-side"></div>
      </div>
      <button type="button" class="text-action" data-debug-reset>重新练习本题</button>`
    const heading = find('h2'), source = find('.dbg-code'), side = find('.dbg-side')
    const range = find('input[type=range]'), back = find('[data-debug-back]'), next = find('[data-next]')
    find('[data-debug-reset]').onclick = () => {
      if (!window.confirm('清除本题在本页的作答并重新开始？')) return
      exercises.delete(id)
      show()
      host.querySelector('h2').focus()
    }

    function editor(view, input, fixed, trace) {
      find('[data-version]').textContent = fixed ? '修正后' : '原代码'
      find('.dbg-input code').textContent = variables(input)
      const selecting = view.stage === 'diagnose'
      const rows = (fixed ? view.fixedLines : view.lines).map((text, i) => {
        const line = i + 1
        const row = el(selecting ? 'button' : 'div')
        row.append(el('span', line), el('code', text))
        if (selecting) {
          row.type = 'button'
          row.setAttribute('aria-label', '选择第 ' + line + ' 行 ' + text)
          row.onclick = () => {
            find('[data-bug-line]').value = line
            mark()
          }
        }
        if (line === view.bug) row.className = 'dbg-patched'
        return row
      })
      source.replaceChildren(...rows)
      function mark() {
        const selected = Number(find('[data-bug-line]').value)
        rows.forEach((row, i) => row.setAttribute('aria-pressed', String(i + 1 === selected)))
      }
      if (selecting) {
        find('[data-bug-line]').onchange = mark
        mark()
      }
      find('.dbg-trace').hidden = !trace
      if (!trace) return
      const frames = trace.frames
      range.max = frames.length
      function seek(index) {
        const { line, state, note } = frames[index]
        rows.forEach((row, i) => {
          if (line === i + 1) row.setAttribute('aria-current', 'step')
          else row.removeAttribute('aria-current')
        })
        range.value = index + 1
        back.disabled = index === 0
        next.disabled = index === frames.length - 1
        find('[data-position]').textContent = '第 ' + range.value + ' / ' + frames.length + ' 步'
        find('[data-debug-note]').textContent = '第 ' + line + ' 行 · ' + note
        find('.dbg-state').replaceChildren(...Object.entries(state).map(([key, value]) => el('code', key + ' = ' + value)))
      }
      back.onclick = () => seek(range.valueAsNumber - 2)
      next.onclick = () => seek(range.valueAsNumber)
      range.oninput = () => seek(range.valueAsNumber - 1)
      seek(0)
    }

    function render() {
      const view = trial.view()
      const { stage } = view
      heading.textContent = view.goal
      const current = ['predict', 'diagnose', 'verify', 'result'].indexOf(stage)
      page.querySelectorAll('li').forEach((item, i) => {
        if (i === current) item.setAttribute('aria-current', 'step')
        else item.removeAttribute('aria-current')
        item.classList.toggle('dbg-done', i < current)
      })
      if (stage === 'result') {
        result(view)
        return
      }
      const diagnosis = stage === 'diagnose', verifying = stage === 'verify'
      side.innerHTML = `
        <div data-debug-review></div>
        <form autocomplete="off">
          <h3></h3>
          <div class="dbg-fields"></div>
          <p role="alert" hidden></p>
          <div class="dbg-row"><button type="submit" class="cta"></button>
            <button type="button" class="dbg-skip" data-skip></button></div>
        </form>`
      const form = find('form'), fields = find('.dbg-fields'), review = find('[data-debug-review]')
      const submit = find('button[type=submit]'), skip = find('[data-skip]'), error = find('[role=alert]')
      if (diagnosis) {
        review.append(el('strong', '原代码输出 ' + view.original.output), el('p', feedback(view.prediction, view.original.output)))
        find('h3').textContent = '哪一行出了错？'
        fields.innerHTML = `
          <label>出错行<select data-bug-line><option value="">选择行号，或点选代码</option></select></label>
          <label>为什么会出错？<textarea data-reason maxlength="500" rows="3"
            placeholder="结合某一步的变量值，说说它怎样影响输出"></textarea></label>
          <small>提交后对照参考解释自查。</small>`
        view.lines.forEach((_, i) => find('[data-bug-line]').add(new Option('第 ' + (i + 1) + ' 行', i + 1)))
        submit.textContent = '核对原因'
        submit.dataset.diagnose = ''
        skip.textContent = '直接看修正'
      } else {
        find('h3').textContent = verifying ? '换一组输入，修正后输出什么？' : '原代码会打印什么？'
        if (verifying) {
          correction(review, view)
          fields.innerHTML = '<label>新输入<select data-variant></select></label>'
          const select = find('[data-variant]')
          view.alternatives.forEach((input, i) => select.add(new Option(variables(input), i + 1)))
          select.onchange = () => {
            trial.choose(Number(select.value))
            editor(view, view.alternatives[select.selectedIndex], true)
            find('[data-verify]').value = ''
            error.hidden = true
          }
        } else {
          fields.append(el('p', '先按代码原样推算。它的输出可能与题目要求不同。'))
        }
        const label = el('label', '预测输出')
        const field = el('input')
        field.placeholder = '输入一个整数'
        field.maxLength = 10
        field.dataset[verifying ? 'verify' : 'predict'] = ''
        label.append(field)
        fields.append(label)
        submit.textContent = verifying ? '验证输出' : '查看执行过程'
        submit.dataset.debugSubmit = ''
        skip.textContent = verifying ? '直接看结果' : '跳过预测'
      }
      editor(view, verifying ? view.alternatives[0] : view.input, verifying, view.original && !verifying ? view.original : null)
      function advance(optOut) {
        try {
          if (diagnosis) trial.diagnose(optOut ? null : {
            line: Number(find('[data-bug-line]').value), explanation: find('[data-reason]').value,
          })
          else trial[stage](optOut ? null : fields.querySelector('input').value)
        } catch (err) {
          error.textContent = err.message
          error.hidden = false
          return
        }
        render()
        heading.focus()
      }
      form.onsubmit = event => { event.preventDefault(); advance(false) }
      skip.onclick = () => advance(true)
    }

    function correction(block, view) {
      const { diagnosis, bug, reason } = view
      const message = !diagnosis ? '已跳过定位' : diagnosis.line === bug ? '定位正确' : '你选择了第 ' + diagnosis.line + ' 行'
      block.append(el('strong', message + ' · 应修改第 ' + bug + ' 行'),
        el('code', view.lines[bug - 1].trim() + ' → ' + view.fix.trim()), el('p', reason))
      if (diagnosis) {
        const detail = el('details')
        detail.append(el('summary', '对照我的解释'), el('p', diagnosis.explanation))
        block.append(detail)
      }
    }

    function result(view) {
      const input = view.alternatives[view.variant - 1]
      side.innerHTML = `
        <div data-debug-result role="status"></div>
        <div class="dbg-row"><label>查看轨迹<select data-debug-replay><option>新输入 · 修正后</option>
          <option>新输入 · 原代码</option><option>初始输入 · 原代码</option></select></label></div>
        <details><summary>回顾定位与解释</summary><div data-debug-review></div></details>
        <div class="dbg-transfer"><h3>独立试一道新题</h3>
          <small>选择课程后，可预览给助手的出题请求。不会附带本页作答。</small>
          <label>关联课程<select data-debug-course disabled></select></label>
          <p role="status"></p><button class="plain" data-debug-retry type="button" hidden>重新读取</button>
          <button class="cta" type="button" data-debug-transfer disabled>准备迁移题请求</button>
        </div>`
      const before = view.before.output, after = view.after.output
      find('[data-debug-result]').append(el('strong', '原代码 ' + before + '　→　修正后 ' + after),
        el('p', feedback(view.verification, after)),
        el('p', before === after ? '两次输出一样。这组输入没暴露原来的错误，试着解释为什么。' : '这组输入能暴露错误。对照两段轨迹，找找它们从哪一步开始不同。'))
      correction(find('[data-debug-review]'), view)
      const replay = find('[data-debug-replay]')
      replay.onchange = () => {
        const i = replay.selectedIndex
        editor(view, i === 2 ? view.input : input, i === 0, [view.after, view.before, view.original][i])
      }
      replay.onchange()
      const select = find('[data-debug-course]'), transfer = find('[data-debug-transfer]')
      const status = find('.dbg-transfer p'), retry = find('[data-debug-retry]')
      async function load() {
        status.textContent = '正在读取本机课程…'
        retry.hidden = true
        try {
          const rows = await request('list', {})
          if (!active) return
          select.replaceChildren(new Option('请选择课程', ''))
          for (const row of rows) select.add(new Option(row.courseId, row.courseId))
          if (rows.some(row => row.courseId === props.course?.courseId)) select.value = props.course.courseId
          select.disabled = !rows.length
          transfer.disabled = !select.value
          status.textContent = rows.length ? '' : '请先创建课程，再回来重新读取。'
          retry.hidden = !!rows.length
        } catch {
          status.textContent = '读取课程失败，请检查工作台连接后重试。'
          retry.hidden = false
        }
      }
      select.onchange = () => { transfer.disabled = !select.value }
      transfer.onclick = () => onTransfer(select.value, view.topic, view.transfer)
      retry.onclick = load
      load()
    }

    render()
    return page
  }

  if (props.demo) show()
  else {
    const option = new Option('选择一道读码题', '', true, true)
    option.disabled = true
    chooser.prepend(option)
    chooser.value = ''
    host.append(el('p', '选择题目后，先预测程序输出，再单步检查变量。'))
  }
  return () => {
    active = false
    exercises.clear()
    box.remove()
  }
}
