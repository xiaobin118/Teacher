import katex from './katex.mjs'

const svg = tag => document.createElementNS('http://www.w3.org/2000/svg', tag)
const shapes = new Set(['line', 'circle', 'rect', 'text', 'path'])
const dimensions = ['x', 'y', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r', 'width', 'height']
const gray = /^(?:none|black|white|gr[ae]y|#(?:([0-9a-f])\1\1|([0-9a-f]{2})\2\2))$/i

function el(tag, text) {
  const item = document.createElement(tag)
  if (tag === 'button') item.type = 'button'
  if (text != null) item.textContent = text
  return item
}

function clickable(node, id, label, action) {
  node.dataset.interactiveId = id
  node.setAttribute('aria-label', label)
  node.setAttribute('tabindex', '0')
  node.setAttribute('role', 'button')
  node.onclick = event => { event.stopPropagation(); action(event) }
  node.onkeydown = event => {
    if (event.key !== 'Enter' && event.key !== ' ') return
    event.preventDefault()
    event.stopPropagation()
    action()
  }
}

function scene({ id, width, height, items }, send) {
  const canvas = svg('svg')
  canvas.setAttribute('viewBox', '0 0 ' + width + ' ' + height)
  canvas.setAttribute('role', items.some(item => item.id) ? 'group' : 'img')
  canvas.setAttribute('aria-label', '实验图形')
  if (id) clickable(canvas, id, '选择图中位置，按回车选择中心', event => {
    const point = event ? new DOMPoint(event.clientX, event.clientY).matrixTransform(canvas.getScreenCTM().inverse())
      : { x: width / 2, y: height / 2 }
    if (point.x >= 0 && point.y >= 0 && point.x <= width && point.y <= height) {
      send(id, { x: point.x, y: point.y })
    }
  })
  for (const item of items) {
    if (!shapes.has(item.type)) continue
    const node = svg(item.type)
    for (const key of dimensions) if (Number.isFinite(item[key])) node.setAttribute(key, item[key])
    if (item.type === 'path' && /^[MmLlHhVvCcSsQqTtAaZz0-9eE.,+\s-]+$/.test(item.d)) node.setAttribute('d', item.d)
    if (item.type === 'text') {
      node.textContent = item.text
      node.setAttribute('font-size', item.size ?? 14)
    }
    const outline = item.type === 'line' || item.type === 'path'
    node.setAttribute('fill', gray.test(item.fill) ? item.fill : outline ? 'none' : '#222')
    node.setAttribute('stroke', gray.test(item.stroke) ? item.stroke : outline ? '#222' : 'none')
    if (Number.isFinite(item.strokeWidth)) node.setAttribute('stroke-width', item.strokeWidth)
    if (item.id) clickable(node, item.id, item.text || item.id, () => send(item.id, true))
    canvas.append(node)
  }
  return canvas
}

function table({ columns, rows }) {
  const node = el('table')
  for (const row of [columns, ...rows]) {
    const tr = el('tr')
    for (const value of row) tr.append(el(row === columns ? 'th' : 'td', value))
    node.append(tr)
  }
  return node
}

function math(text) {
  const node = el('div')
  try {
    katex.render(text, node, { displayMode: true, strict: 'error', trust: false, maxSize: 12, maxExpand: 200 })
  } catch { node.textContent = text }
  return node
}

export function mountInteractive(root, { source, title }) {
  const box = el('section'), bar = el('div'), body = el('div')
  box.className = 'interactive'
  bar.className = 'interactive-bar'
  body.className = 'interactive-body'
  const reset = el('button', '重置'), retry = el('button', '重试')
  reset.dataset.interactiveReset = ''
  retry.dataset.interactiveRetry = ''
  const status = el('small')
  status.setAttribute('role', 'status')
  bar.append(el('strong', title), status, retry, reset)
  box.append(bar, body)
  root.replaceChildren(box)
  const queue = []
  let state, worker, deadline, debounce, active, disposed = false

  // Reuse controls in place: replacing the range during pointer capture
  // interrupts dragging. Never overwrite a newer draft with an older frame.
  function control(node, block) {
    const { id, type, label, value } = block
    const range = type === 'range'
    if (!node.childElementCount) {
      const input = el('input')
      input.type = range ? 'range' : 'text'
      input.autocomplete = 'off'
      input.dataset.interactiveId = id
      const caption = el('span')
      node.append(caption, input)
      if (range) {
        const output = el('output')
        node.append(output)
        input.oninput = () => {
          output.value = input.value
          send(id, input.valueAsNumber, true)
        }
      } else {
        const submit = el('button', '提交')
        input.maxLength = 1000
        input.oninput = () => { input.dataset.draft = '' }
        submit.onclick = () => {
          delete input.dataset.draft
          send(id, input.value)
        }
        input.onkeydown = event => {
          if (event.key === 'Enter' && !event.isComposing && event.keyCode !== 229) {
            event.preventDefault()
            submit.click()
          }
        }
        node.append(submit)
      }
    }
    const [caption, input, tail] = node.children
    caption.textContent = label
    input.setAttribute('aria-label', label)
    if (queue.some(event => event.id === id) || input.hasAttribute('data-draft')) return
    if (range) {
      input.min = block.min
      input.max = block.max
      input.step = block.step
      tail.value = value
    }
    if (input.value !== String(value)) input.value = value
  }

  function render(parent, blocks) {
    for (const [i, block] of blocks.entries()) {
      const { type, id, text, label } = block
      let node = parent.children[i]
      if (!node || node.dataset.block !== type || node.dataset.key !== id) {
        const next = el(type === 'choices' ? 'fieldset' : 'div')
        next.dataset.block = type
        if (id) next.dataset.key = id
        if (node) node.replaceWith(next)
        else parent.append(next)
        node = next
      }
      if (type === 'group') render(node, block.children)
      else if (type === 'heading') node.replaceChildren(el('h3', text))
      else if (type === 'text') node.textContent = text
      else if (type === 'math') node.replaceChildren(math(text))
      else if (type === 'scene') node.replaceChildren(scene(block, send))
      else if (type === 'table') node.replaceChildren(table(block))
      else if (type === 'range' || type === 'input') control(node, block)
      else if (type === 'button') {
        const button = node.firstChild ?? el('button')
        button.textContent = label
        button.dataset.interactiveId = id
        button.onclick = () => send(id, true)
        if (!node.firstChild) node.append(button)
      } else if (type === 'choices') {
        node.dataset.interactiveId = id
        if (!node.firstChild) node.append(el('legend'))
        node.firstChild.textContent = label
        block.options.forEach((option, index) => {
          const button = node.children[index + 1] ?? el('button')
          button.textContent = option
          button.setAttribute('aria-pressed', String(index === block.value))
          button.onclick = () => send(id, index)
          if (!button.parentNode) node.append(button)
        })
        while (node.children.length > block.options.length + 1) node.lastChild.remove()
      }
    }
    while (parent.children.length > blocks.length) parent.lastChild.remove()
  }

  function stop() {
    clearTimeout(deadline)
    clearTimeout(debounce)
    worker?.terminate()
    worker = null
    queue.length = 0
  }
  function fail(message) {
    stop()
    status.textContent = message
    retry.hidden = false
    body.inert = true
  }
  function run() {
    if (disposed || active || !queue.length || !retry.hidden) return
    active = queue.shift()
    try {
      if (!worker) {
        const current = worker = new Worker('/interactive-worker.js', { type: 'module' })
        current.onerror = current.onmessageerror = () => {
          if (worker === current) fail('无法运行，请重试。')
        }
        current.onmessage = ({ data }) => {
          if (worker !== current || !active) return
          clearTimeout(deadline)
          if (data.error) return fail(data.error === 'timeout' ? '实验运行超时。' : '实验代码或显示内容无效，请检查后重试。')
          try {
            const focus = body.contains(document.activeElement) ? document.activeElement.dataset.interactiveId : null
            render(body, data.frame.blocks)
            state = data.frame.state
            if (focus && !body.contains(document.activeElement)) {
              const target = [...body.querySelectorAll('[data-interactive-id]')].find(el => el.dataset.interactiveId === focus)
              target?.focus({ preventScroll: true })
            }
          } catch { return fail('无法显示实验内容。') }
          active = null
          status.textContent = ''
          body.inert = false
          run()
        }
      }
      deadline = setTimeout(() => fail('运行超时，请检查实验代码。'), 4500)
      worker.postMessage({ source, state, event: active })
    } catch { fail('无法启动本机实验。') }
  }
  function send(id, value, slider = false) {
    if (disposed || !retry.hidden) return
    if (slider && queue.at(-1)?.id === id) queue.pop()
    queue.push({ id, value })
    if (slider) {
      if (!debounce) debounce = setTimeout(() => { debounce = null; run() }, 32)
    } else run()
  }
  function restart(event) {
    stop()
    active = debounce = null
    status.textContent = '正在运行…'
    retry.hidden = true
    send(event.id, event.value)
  }
  retry.onclick = () => restart(active)
  reset.onclick = () => {
    body.replaceChildren()
    state = {}
    restart({ id: 'init', value: null })
  }
  reset.onclick()
  return () => {
    disposed = true
    stop()
    box.remove()
  }
}
