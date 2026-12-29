import { codeProblem } from './practice-code.js'

// Only the isolated QuickJS runtime receives learner source. Its global
// object has no host callbacks, module loader, browser objects or credentials.
function execute(engine, source, args, checkInput) {
  const vm = engine.newContext()
  const deadline = performance.now() + 250
  let interrupted = false
  try {
    vm.runtime.setMemoryLimit(8 * 1024 * 1024)
    vm.runtime.setMaxStackSize(256 * 1024)
    vm.runtime.setInterruptHandler(() => {
      interrupted = performance.now() > deadline
      return interrupted
    })
    const program = `"use strict";
      (() => {
        const encode = JSON.stringify
        const array = Array.isArray
        const integer = Number.isSafeInteger
        function valid(value, depth = 0) {
          if (!array(value)) return typeof value === 'boolean' || integer(value)
          if (depth >= 2 || value.length > 4096) return false
          for (let i = 0; i < value.length; i++) if (!valid(value[i], depth + 1)) return false
          return true
        }
        const inputs = ${JSON.stringify(args)}
        const before = encode(inputs)
        const result = (function () {
          ${source}
          return solve
        })()(...inputs)
        if (${checkInput} && encode(inputs) !== before) return '输入数组被修改'
        if (!valid(result)) return '返回值类型不符 · ' + typeof result
        const value = encode(result)
        return value === undefined ? 'undefined' : value.slice(0, 4096)
      })()`
    const result = vm.evalCode(program, 'exercise.js', { type: 'global' })
    if (result.error) {
      const message = result.error.consume(error => interrupted ? '' : vm.getString(error).slice(0, 240))
      if (interrupted) return { error: '运行超时，请检查循环和递归。' }
      if (message.startsWith('SyntaxError')) return { error: '语法错误 · ' + message }
      return { error: '运行错误 · ' + (message || '请检查函数和内存使用。') }
    }
    return { actual: result.value.consume(value => vm.getString(value)) }
  } finally {
    vm.dispose()
  }
}

export function validCase(task, extra) {
  const list = value => Array.isArray(value) && value.length <= 100 && value.every(Number.isSafeInteger)
  const sample = task.tests[0]
  const expected = extra?.expected
  if (!Array.isArray(extra?.args) || extra.args.length !== sample.args.length) return false
  if (!extra.args.every((v, i) => Array.isArray(sample.args[i]) ? list(v) : Number.isSafeInteger(v))) return false
  if (Array.isArray(sample.expected)) {
    return Array.isArray(sample.expected[0])
      ? Array.isArray(expected) && expected.length <= 64 && expected.every(list) : list(expected)
  }
  return typeof sample.expected === 'boolean' ? typeof expected === 'boolean' : Number.isSafeInteger(expected)
}

export function runTests(engine, id, source, extra) {
  const task = codeProblem(id)
  if (!task || typeof source !== 'string' || source.length > 16000) return { error: '题目或输入无效。' }
  if (extra !== undefined && !validCase(task, extra)) return { error: '自定义输入或预期结果格式不符合题目要求。' }
  const rows = []
  for (const { args, expected } of task.tests) {
    const { error, actual } = execute(engine, source, args, id === 'code.prefix')
    if (error) return { error }
    rows.push({ ok: actual === JSON.stringify(expected), actual })
  }
  if (!extra) return { rows }
  const { error, actual } = execute(engine, source, extra.args, id === 'code.prefix')
  return { rows, extra: { ok: !error && actual === JSON.stringify(extra.expected), actual: error ?? actual } }
}
