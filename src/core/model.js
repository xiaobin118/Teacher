import { parseJson } from '../parse-json.js'

function check(ok, message) {
  if (!ok) throw new TypeError(message)
}

const bounded = n => Number.isFinite(n) && Math.abs(n) <= 1e12
const object = value => !!value && typeof value === 'object' && !Array.isArray(value)

function validate(model) {
  const keys = ['title', 'unit', 'question', 'transfer', 'initial', 'steps', 'parameters', 'expression']
  check(object(model) && Object.keys(model).length === keys.length && keys.every(k => Object.hasOwn(model, k)),
    '请使用示例中的八个字段，不要添加额外字段。')
  for (const [key, max] of Object.entries({ title: 64, unit: 16, question: 300, transfer: 300, expression: 120 })) {
    const line = model[key]
    check(typeof line === 'string' && line.length <= max && (key === 'unit' || line.trim())
      && !/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(line),
    key + ' 需要单行文本，最多 ' + max + ' 个字符。仅单位可留空。')
  }
  check(bounded(model.initial), '初值必须是绝对值不超过 10¹² 的有限数值。')
  check(Number.isInteger(model.steps) && model.steps >= 1 && model.steps <= 63, '步数需要 1 到 63 之间的整数。')
  check(object(model.parameters) && Object.keys(model.parameters).length <= 6, '参数须为对象，最多 6 个。')
  for (const [name, value] of Object.entries(model.parameters)) {
    check(/^[A-Za-z][A-Za-z0-9_]{0,15}$/.test(name) && !['x', 'n', 'constructor', 'prototype'].includes(name),
      '参数名用英文字母开头，限 16 位字母、数字或下划线。x、n、constructor 和 prototype 为保留名。')
    check(bounded(value), '参数必须是绝对值不超过 10¹² 的有限数值。')
  }
}

// The input length bounds both recursion and work per step. Consume every
// character; names resolve to declared numbers only. No host functions or paths.
function nextValue({ expression, parameters }, x, n) {
  const lexeme = / *(?:((?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)|([A-Za-z][A-Za-z0-9_]*)|([()+*/-]))/y
  const source = expression.trim()
  let token
  function advance() {
    if (lexeme.lastIndex === source.length) { token = null; return }
    token = lexeme.exec(source)
    check(token, '公式只支持数字、变量、英文括号和 + - * /。')
  }
  function take(operator) {
    if (token?.[3] !== operator) return false
    advance()
    return true
  }
  function atom() {
    if (take('-')) return -atom()
    if (take('+')) return atom()
    if (take('(')) {
      const result = sum()
      check(take(')'), '公式缺少右括号。')
      return result
    }
    check(token && !token[3], '请检查公式中的数字、变量和运算符。')
    const [, number, name] = token
    advance()
    if (number) {
      check(bounded(Number(number)), '公式中的数字绝对值不能超过 10¹²。')
      return Number(number)
    }
    if (name === 'x') return x
    if (name === 'n') return n
    check(Object.hasOwn(parameters, name), '未定义参数 ' + name + '。请先添加参数。')
    return parameters[name]
  }
  function product() {
    let value = atom()
    while (true) {
      if (take('*')) value *= atom()
      else if (take('/')) {
        const divisor = atom()
        check(divisor !== 0, '第 ' + n + ' 步除数为零，请调整参数或公式。')
        value /= divisor
      } else return value
      check(Number.isFinite(value), '第 ' + n + ' 步的中间运算超出数值范围。')
    }
  }
  function sum() {
    let value = product()
    while (true) {
      if (take('+')) value += product()
      else if (take('-')) value -= product()
      else return value
      check(Number.isFinite(value), '第 ' + n + ' 步的中间运算超出数值范围。')
    }
  }
  advance()
  const result = sum()
  check(!token, '公式中有多余内容。乘法请明确写出 *。')
  check(bounded(result), '第 ' + n + ' 步结果超出范围。每步的绝对值不能超过 10¹²。')
  return result
}

export function buildExperiment(model) {
  validate(model)
  const { title, unit, question, transfer, expression, parameters, initial, steps } = model
  const params = Object.entries(parameters).map(([name, value]) => name + ' = ' + value).join('，')
  const rule = '公式为 ' + expression + '。' + (params ? params + '。' : '')
  const frames = []
  function append(n, value, description) {
    const note = description + rule
    check(note.length <= 300, '公式与参数说明过长，请缩短公式或参数名称。')
    // JSON serializes negative zero as 0. Keep regenerated frames identical.
    frames.push({ label: '第 ' + n + ' 步', value: value === 0 ? 0 : value, note })
  }
  append(0, initial, 'x 取上一步的值，n 从 1 开始。')
  for (let n = 1; n <= steps; n++) {
    const x = frames.at(-1).value
    append(n, nextValue(model, x, n), '本步代入 x = ' + x + '，n = ' + n + '。')
  }
  return { title, unit, question, transfer, frames }
}

export function parseModel(source) {
  check(typeof source === 'string' && source.length <= 8192, '模型 JSON 最多 8192 个字符。')
  let model
  try { model = parseJson(source) } catch { throw new TypeError('请检查 JSON 格式，字段不能重复。') }
  buildExperiment(model)
  return model
}

export function matchesExperiment(model, spec) {
  const generated = buildExperiment(model)
  return !spec.kind && ['title', 'unit', 'question', 'transfer'].every(key => generated[key] === spec[key])
    && generated.frames.length === spec.frames.length
    && generated.frames.every((frame, i) => ['label', 'value', 'note'].every(key => frame[key] === spec.frames[i][key]))
}
