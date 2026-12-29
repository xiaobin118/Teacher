import { parseJson } from '../src/parse-json.js'

export const examples = [
  {
    title: '梯度下降', unit: '', question: '目标函数为 x²，起点 x = 8。每步减去梯度的四分之一，下一步 x 是多少？',
    transfer: '把学习率从 0.25 改为 0.75，你预测 x 会怎样变化？',
    frames: [8, 4, 2, 1, 0.5].map((value, i) => ({
      label: '第 ' + i + ' 轮', value, note: i ? '梯度为 2x。这轮从 ' + value * 2 + ' 减去 ' + value + '。' : '起点的梯度为 16。',
    })),
  },
  {
    title: '溶液稀释', unit: 'g/L', question: '1 L 溶液含盐 12 g。每次加 1 L 水，充分混合后浓度会如何变化？',
    transfer: '如果每次都把体积加倍，浓度的变化趋势会有何不同？',
    frames: [12, 6, 4, 3, 2.4].map((value, i) => ({
      label: '体积 ' + (i + 1) + ' L', value, note: '盐的质量仍是 12 g，浓度为 12 ÷ ' + (i + 1) + ' g/L。',
    })),
  },
  {
    kind: 'state', title: '进程调度', unit: '',
    question: '每次只观察一个进程。它得到 CPU、等待输入、再收到输入时，分别处于什么状态？',
    transfer: '进程用完时间片时，为什么不一定进入阻塞状态？',
    frames: [
      { label: '进入队列', value: '就绪', note: '执行所需资源已齐备，接下来调度器选中它。' },
      { label: '获得 CPU', value: '运行', note: '进程开始执行，接下来发出一次阻塞式读取请求，数据尚未到达。' },
      { label: '等待输入', value: '阻塞', note: '进程让出 CPU。接下来输入完成，但 CPU 仍在执行其他进程。' },
      { label: '输入完成', value: '就绪', note: '可以继续运行，仍需等调度器分配 CPU。' },
    ],
  },
]

function check(ok) {
  if (!ok) throw new TypeError('Invalid experiment')
}

function fields(row, names) {
  check(row && typeof row === 'object' && !Array.isArray(row) &&
    Object.keys(row).length === names.length && names.every(key => Object.hasOwn(row, key)))
}

function text(value, max, blank = false) {
  check(typeof value === 'string' && value.length <= max && (blank || value.trim()) &&
    !/[\u0000-\u001f\u007f]/.test(value))
}

export function parseExperiment(source) {
  check(typeof source === 'string' && source.length <= 65536)
  const spec = parseJson(source)
  const states = spec?.kind === 'state'
  fields(spec, ['title', 'unit', 'question', 'transfer', 'frames', ...(states ? ['kind'] : [])])
  if (states) check(spec.unit === '')
  text(spec.title, 64)
  text(spec.unit, 16, true)
  text(spec.question, 300)
  text(spec.transfer, 300)
  check(Array.isArray(spec.frames) && spec.frames.length >= 2 && spec.frames.length <= 64)
  for (const frame of spec.frames) {
    fields(frame, ['label', 'value', 'note'])
    text(frame.label, 64)
    text(frame.note, 300)
    if (states) text(frame.value, 64)
    else check(Number.isFinite(frame.value) && Math.abs(frame.value) <= 1e12)
  }
  return spec
}

export function createTrial(spec) {
  let cursor = 0
  const predictions = [null]
  return {
    view: () => ({
      frames: spec.frames.slice(0, cursor + 1), limit: predictions.length - 1,
      prediction: predictions[cursor], transfer: cursor === spec.frames.length - 1 ? spec.transfer : null,
    }),
    advance(input = '') {
      if (cursor === spec.frames.length - 1) return
      if (cursor === predictions.length - 1) {
        const value = input.trim()
        if (spec.kind === 'state') {
          text(value, 64, true)
          predictions.push(value || null)
        } else {
          check(!value || (/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value) && Number.isFinite(Number(value))))
          predictions.push(value ? Number(value) : null)
        }
      }
      cursor++
    },
    back() { cursor = Math.max(0, cursor - 1) },
    rewind() { cursor = 0 },
    reset() { cursor = 0; predictions.length = 1 },
  }
}

// Only observed values determine the chart scale. Unrevealed data stays out of the SVG.
function plot(chart, frames, count) {
  chart.replaceChildren()
  const values = frames.map(frame => frame.value)
  const low = Math.min(0, ...values), high = Math.max(0, ...values)
  const y = value => 146 - (value - low) / (high - low || 1) * 126
  function draw(tag, attrs) {
    const el = document.createElementNS('http://www.w3.org/2000/svg', tag)
    for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value)
    chart.append(el)
    return el
  }
  for (const row of [20, 62, 104, 146]) draw('line', { x1: 16, x2: 484, y1: row, y2: row, stroke: '#eee6dc' })
  draw('line', { x1: 16, x2: 484, y1: y(0), y2: y(0), stroke: '#bcaa98' })
  const points = values.map((v, i) => [16 + i * 468 / (count - 1), y(v)])
  draw('polyline', { points: points.join(' '), stroke: '#c05c19', 'stroke-width': 3, fill: 'none' })
  points.forEach(([cx, cy], i) => {
    const dot = draw('circle', { cx, cy, fill: '#c05c19', stroke: '#fff',
      'stroke-width': 2, r: i === points.length - 1 ? 7 : 4 })
    const title = document.createElementNS(dot.namespaceURI, 'title')
    title.textContent = frames[i].label + ' · ' + values[i]
    dot.append(title)
  })
}

export function mountExperiment(root) {
  const panel = document.createElement('section')
  panel.className = 'teacher-trial'
  panel.innerHTML = `
    <header><strong>交互实验</strong><select aria-label="选择示例"></select></header>
    <h2></h2><p data-question></p>
    <div class="trial-stage">
      <div class="trial-reading"><span data-label></span><b data-value></b><span data-index></span></div>
      <svg viewBox="0 0 500 164" role="img" aria-label="观测值变化"></svg>
      <ol class="trail" aria-label="已经观察的状态" hidden></ol>

    </div>
    <form>
      <label>预测下一步 <input name="guess" maxlength="32" placeholder="可选，输入数值" autocomplete="off"></label>
      <button type="button" data-back>上一步</button><button type="submit">下一步</button>
      <button type="button" data-replay>回放</button><button type="button" data-reset>重置</button>
    </form>
    <aside class="outcome"><strong>观测结果</strong><p data-note aria-live="polite"></p>
      <p data-status role="status"></p></aside>
    <details><summary>编辑参数或导入 JSON 实验</summary>
      <p>编辑各步的观测值与说明，或粘贴自己的实验。加载将开始新一轮，仅在当前页面有效。</p>
      <textarea aria-label="实验 JSON" spellcheck="false" maxlength="65536"></textarea>
      <button type="button" data-load>加载实验</button><span role="alert"></span>
    </details>`
  root.replaceChildren(panel)
  const find = selector => panel.querySelector(selector)
  const select = find('select'), editor = find('textarea'), guess = find('input'), replay = find('[data-replay]')
  for (const [i, spec] of examples.entries()) select.add(new Option(spec.title, String(i)))
  const custom = new Option('自定义实验', 'custom')
  custom.disabled = true
  select.add(custom)
  let spec, trial, timer
  function stop() { clearInterval(timer); timer = null }
  function render() {
    const { frames, prediction, transfer, limit } = trial.view()
    const frame = frames.at(-1), i = frames.length - 1
    find('[data-index]').textContent = frames.length + ' / ' + spec.frames.length
    find('[data-label]').textContent = frame.label
    find('[data-value]').textContent = frame.value + ' ' + spec.unit
    find('[data-note]').textContent = (prediction === null ? '' : '你的预测为 ' + prediction + ' ' + spec.unit + '。') + frame.note
    const states = spec.kind === 'state'
    const trail = find('.trail')
    find('svg').toggleAttribute('hidden', states)
    trail.hidden = !states
    trail.replaceChildren()
    if (states) {
      for (const frame of frames) {
        const item = document.createElement('li')
        const label = document.createElement('small')
        label.textContent = frame.label
        item.append(label, frame.value)
        trail.append(item)
      }
      trail.scrollTop = trail.scrollHeight
    } else plot(find('svg'), frames, spec.frames.length)
    find('[data-back]').disabled = !!timer || !i
    find('[type=submit]').disabled = !!timer || !!transfer
    guess.value = ''
    guess.disabled = !!timer || !!transfer || i < limit
    replay.disabled = !limit
    replay.textContent = timer ? '暂停' : '回放'
    find('[data-status]').textContent = transfer || (i < limit ? '正在查看已观测的步骤，回放保留原始预测。' : '')
  }
  function load(data) {
    stop()
    spec = data
    guess.maxLength = data.kind === 'state' ? 64 : 32
    guess.placeholder = data.kind === 'state' ? '可选，输入状态' : '可选，输入数值'
    trial = createTrial(data)
    find('h2').textContent = data.title
    find('[data-question]').textContent = data.question
    editor.value = JSON.stringify(data, null, 2)
    find('[role=alert]').textContent = ''
    render()
  }
  select.onchange = () => load(examples[select.value])
  find('[data-load]').onclick = () => {
    let data
    try { data = parseExperiment(editor.value) } catch {
      find('[role=alert]').textContent = ' 请按示例检查字段和数值，需要 2 至 64 个步骤。原实验已保留。'
      return
    }
    select.value = 'custom'
    load(data)
    find('details').open = false
  }
  find('form').onsubmit = event => {
    event.preventDefault()
    if (timer) return
    try { trial.advance(guess.value) } catch {
      find('[data-status]').textContent = spec.kind === 'state' ? '请输入单行状态，或留空直接观察。' : '请输入有限数值，或留空直接观察。'
      return
    }
    render()
  }
  find('[data-back]').onclick = () => { trial.back(); render() }
  find('[data-reset]').onclick = () => { stop(); trial.reset(); render() }
  replay.onclick = () => {
    if (timer) stop()
    else {
      trial.rewind()
      timer = setInterval(() => {
        if (!panel.isConnected) return stop()
        if (panel.closest('[hidden]')) { stop(); render(); return }
        trial.advance()
        const { frames, limit } = trial.view()
        if (frames.length - 1 >= limit) stop()
        render()
      }, 1200)
    }
    render()
  }
  load(examples[0])
  return stop
}
