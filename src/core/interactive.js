import { validateFrame } from './ui-schema.js'

const limit = 128 * 1024
const invalid = () => { throw new Error('invalid') }

// As in practice-runner, the guest has no callbacks or module loader.
// Only JSON crosses the boundary. Never coerce a guest exception to text.
export function evaluateUI(engine, source, state = {}, event = { id: 'init', value: null }) {
  if (typeof source !== 'string' || source.length > 20000 || !source.trim() || !source.isWellFormed()) invalid()
  let input
  try { input = JSON.stringify([state, event]) } catch { invalid() }
  if (input.length > limit) invalid()
  const vm = engine.newContext()
  const deadline = performance.now() + 250
  let interrupted = false
  try {
    vm.runtime.setMemoryLimit(8 * 1024 * 1024)
    vm.runtime.setMaxStackSize(256 * 1024)
    vm.runtime.setInterruptHandler(() => {
      interrupted ||= performance.now() > deadline
      return interrupted
    })
    const program = `"use strict";
      (() => {
        const encode = JSON.stringify
        const inputs = JSON.parse(${JSON.stringify(input)})
        const result = (function () {
          ${source}
          return render
        })()(...inputs)
        const output = encode(result)
        return output && output.length <= ${limit} ? output : ''
      })()`
    const result = vm.evalCode(program, 'interactive.js', { type: 'global' })
    if (result.error) {
      result.error.dispose()
      invalid()
    }
    const text = result.value.consume(value => vm.typeof(value) === 'string' ? vm.getString(value) : '')
    if (!text || text.length > limit) invalid()
    return validateFrame(JSON.parse(text))
  } catch {
    throw new Error(interrupted ? 'timeout' : 'invalid')
  } finally {
    vm.dispose()
  }
}
