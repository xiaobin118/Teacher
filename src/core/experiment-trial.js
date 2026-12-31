import { parseJson } from './parse-json.js'
import { consistentTrace, framesFor } from './experiment-trace.js'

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
  const trace = spec?.kind === 'trace'
  const states = spec?.kind === 'state' || trace
  const names = ['title', 'unit', 'question', 'transfer', 'frames']
  if (states) names.push('kind')
  if (trace) {
    names.push('language', 'code')
    text(spec.language, 24)
    check(Array.isArray(spec.code) && spec.code.length >= 1 && spec.code.length <= 64)
    for (const line of spec.code) text(line, 200, true)
    if (spec.input !== undefined) {
      names.push('input')
      text(spec.input, 120)
    }
    if (spec.variants !== undefined) {
      names.push('variants')
      check(Array.isArray(spec.variants) && spec.variants.length >= 1 && spec.variants.length <= 4)
      for (const run of spec.variants) {
        fields(run, ['input', 'frames'])
        text(run.input, 120)
        validateFrames(run.frames, 'trace')
      }
    }
  }
  fields(spec, names)
  if (states) check(spec.unit === '')
  text(spec.title, 64)
  text(spec.unit, 16, true)
  text(spec.question, 300)
  text(spec.transfer, 300)
  validateFrames(spec.frames, spec.kind)
  if (trace) check(consistentTrace(spec))
  return spec
}

function validateFrames(frames, kind) {
  check(Array.isArray(frames) && frames.length >= 2 && frames.length <= 64)
  for (const frame of frames) {
    fields(frame, kind === 'trace' ? ['label', 'value', 'note', 'line', 'variables'] : ['label', 'value', 'note'])
    text(frame.label, 64)
    text(frame.note, 300)
    if (kind) text(frame.value, 64)
    else check(Number.isFinite(frame.value) && Math.abs(frame.value) <= 1e12)
    if (kind === 'trace') {
      check(Number.isInteger(frame.line) && frame.line >= 1 && frame.line <= 64)
      check(Array.isArray(frame.variables) && frame.variables.length <= 12)
      for (const variable of frame.variables) {
        fields(variable, ['name', 'value'])
        text(variable.name, 32)
        text(variable.value, 120)
      }
    }
  }
}

export function createTrial(spec, variant = 0) {
  const frames = framesFor(spec, variant)
  check(frames)
  let cursor = 0
  const predictions = [null]
  return {
    observation: () => ({
      observed: predictions.length, predicted: predictions.filter(value => value !== null).length,
      ...(variant ? { variant } : {}),
    }),
    view: () => ({
      frames: frames.slice(0, cursor + 1), limit: predictions.length - 1,
      prediction: predictions[cursor], transfer: cursor === frames.length - 1 ? spec.transfer : null,
    }),
    advance(input = '') {
      if (cursor === frames.length - 1) return
      if (cursor === predictions.length - 1) {
        const value = input.trim()
        if (spec.kind) {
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
