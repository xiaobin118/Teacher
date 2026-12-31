// Reader-only practice. No scripts, HTML, network or durable learning evidence.
export function checkpoint(text) {
  if (text.length > 1200) return
  let parsed
  try { parsed = JSON.parse(text) } catch { return }
  const { question, choices, answer, explanation } = parsed ?? {}
  const valid = s => typeof s === 'string' && s.trim()
  if (!valid(question) || !valid(explanation) || !Array.isArray(choices) ||
      choices.length < 2 || choices.length > 6 || !choices.every(valid) ||
      new Set(choices.map(s => s.trim())).size !== choices.length ||
      !Number.isInteger(answer) || answer < 0 || answer >= choices.length) return

  const box = document.createElement('section')
  box.className = 'checkpoint'
  function add(tag, value) {
    const node = document.createElement(tag)
    node.textContent = value
    if (tag === 'button') node.type = 'button'
    box.append(node)
    return node
  }
  add('small', '随堂自测 · 不计分')
  add('strong', question)
  const buttons = choices.map((label, i) => {
    const button = add('button', String.fromCharCode(65 + i) + '   ' + label)
    button.onclick = () => {
      for (const other of buttons) other.setAttribute('aria-pressed', String(button === other))
      if (i === answer) reveal('答对了。')
      else {
        feedback.textContent = '再想一想，也可以查看讲解。'
        button.focus()
      }
    }
    return button
  })
  const feedback = add('div', '')
  feedback.setAttribute('role', 'status')
  const action = add('button', '查看讲解')
  action.className = 'checkpoint-action'
  let done = false
  function reveal(prefix) {
    done = true
    buttons.forEach((button, index) => {
      button.disabled = true
      if (index === answer) button.dataset.correct = 'true'
    })
    feedback.textContent = prefix + '答案为 ' + String.fromCharCode(65 + answer) + '。' + explanation
    action.textContent = '再试一次'
    action.focus({ preventScroll: true })
  }
  action.onclick = () => {
    if (!done) return reveal('')
    done = false
    for (const button of buttons) {
      button.disabled = false
      delete button.dataset.correct
      button.removeAttribute('aria-pressed')
    }
    feedback.textContent = ''
    action.textContent = '查看讲解'
    buttons[0].focus({ preventScroll: true })
  }
  return box
}
