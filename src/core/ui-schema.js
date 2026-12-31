// The only boundary from the guest VM into the browser. No arbitrary
// attributes, styles, URLs, event handlers or host objects cross it.
const check = condition => { if (!condition) throw Error('invalid') }
const record = obj => obj && typeof obj === 'object' && !Array.isArray(obj)
const text = (s, max = 4000) => typeof s === 'string' && s.length <= max && s.isWellFormed()
const number = n => Number.isFinite(n) && Math.abs(n) <= 1e9
const array = (a, max) => Array.isArray(a) && a.length <= max
const colors = /^(?:black|white|none|#([0-9a-f]{2})\1\1|#([0-9a-f])\2\2)$/i
const shapes = {
  line: ['x1','y1','x2','y2'], circle: ['cx','cy','r'], rect: ['x','y','width','height'],
  text: ['x','y'], path: [],
}

export function validateFrame(frame) {
  check(record(frame) && record(frame.state) && array(frame.blocks, 80) && frame.blocks.length)
  check(JSON.stringify(frame).length <= 65536)
  const ids = new Set()
  let blocks = 0, shapesLeft = 400
  function id(value) {
    check(text(value, 49) && /^[a-zA-Z][a-zA-Z0-9_-]*$/.test(value) && value !== 'init' && !ids.has(value))
    ids.add(value)
  }
  function shape(s) {
    check(record(s) && text(s.type, 8) && Object.hasOwn(shapes, s.type) && --shapesLeft >= 0)
    if (s.id !== undefined) id(s.id)
    const coords = shapes[s.type]
    for (const k of coords) check(number(s[k]) && Math.abs(s[k]) <= 100000)
    const fields = ['type','id','stroke','strokeWidth','fill', ...coords]
    if (s.type === 'text') {
      fields.push('text','size')
      check(text(s.text, 500) && (s.size === undefined || number(s.size) && s.size > 0 && s.size <= 200))
    }
    if (s.type === 'path') {
      fields.push('d')
      check(text(s.d, 16000) && /^[Mm][MmLlHhVvCcSsQqTtAaZzEe0-9.,+\s-]+$/.test(s.d))
    }
    check(Object.keys(s).every(k => fields.includes(k)))
    for (const c of [s.stroke,s.fill]) if (c !== undefined) check(text(c, 10) && colors.test(c))
    if (s.strokeWidth !== undefined) check(number(s.strokeWidth) && s.strokeWidth >= 0 && s.strokeWidth <= 100)
  }
  function block(b, depth) {
    check(++blocks <= 80 && depth <= 4 && record(b))
    if (['heading','text','math'].includes(b.type)) return check(text(b.text, b.type === 'math' ? 600 : 4000))
    if (b.type === 'group') {
      check(array(b.children, 80))
      return b.children.forEach(child => block(child, depth + 1))
    }
    if (b.type === 'table') {
      check(array(b.columns, 24) && b.columns.length && b.columns.every(v => text(v, 120)))
      return check(array(b.rows, 100) && b.rows.every(row => Array.isArray(row) &&
        row.length === b.columns.length && row.every(v => text(v, 500))))
    }
    if (b.type === 'scene') {
      if (b.id !== undefined) id(b.id)
      check([b.width, b.height].every(n => number(n) && n >= 1 && n <= 4000) && array(b.items, 400))
      return b.items.forEach(shape)
    }
    id(b.id)
    check(text(b.label, 300))
    if (b.type === 'button') return
    if (b.type === 'input') return check(text(b.value, 1000))
    if (b.type === 'range') return check([b.min,b.max,b.value,b.step].every(number) &&
      b.min < b.max && b.step > 0 && b.min <= b.value && b.value <= b.max)
    if (b.type === 'choices') return check(array(b.options, 20) && b.options.every(v => text(v, 300)) &&
      Number.isInteger(b.value) && b.value >= -1 && b.value < b.options.length && b.options.length)
    check(false)
  }
  frame.blocks.forEach(b => block(b, 1))
  return frame
}
