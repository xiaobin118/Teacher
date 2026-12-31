import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { renderLesson } from '../web/learning-launch.js'
import { renderDocument } from '../web/document.js'
import { compileTextbook } from '../src/core/textbook.js'

// A minimal document, with no HTML parser or network. KaTeX builds its own
// nodes here too, including SVG paths for stretchy delimiters and radicals.
class Element {
  children = []
  dataset = {}
  style = {}
  constructor(tag) { this.tag = tag }
  setAttribute(key, value) { this[key] = value }
  set innerHTML(_) { assert.fail('Markup must not be parsed') }
  set textContent(text) { this.replaceChildren(text) }
  get textContent() { return this.children.map(c => c.textContent ?? c).join('') }
  append(...parts) { this.children.push(...parts) }
  appendChild(part) { this.append(part) }
  replaceChildren(...parts) { this.children = parts }
  all(tag) { return this.children.flatMap(c => c instanceof Element ? [c, ...c.all(tag)] : []).filter(c => c.tag === tag) }
}
function reader(t) {
  t.after(() => { delete globalThis.document })
  globalThis.document = {
    createElement: tag => new Element(tag),
    createElementNS: (_, tag) => new Element(tag),
    createTextNode: text => text,
    createDocumentFragment: () => new Element('fragment'),
  }
  return new Element('article')
}

test('the attention example stays in one unit, with TeX and three labeled matrices', t => {
  const text = readFileSync(new URL('../docs/examples/attention.md', import.meta.url), 'utf8')
  assert.equal(compileTextbook(text).units.length, 1)
  const body = reader(t)
  const toc = renderDocument(body, text, { kind: 'lecture' })
  assert.equal(toc[0].title, '缩放点积注意力')
  assert.equal(toc[0].element, body.all('h1')[0])
  assert.ok(toc.some(row => row.title === '为什么要缩放？'))
  assert.ok(body.all('span').some(n => n.dataset.tex === '\\sqrt{d_k}'))
  assert.ok(body.all('svg').length)
  assert.equal(body.all('figure').length, 1)
  assert.equal(body.all('table').length, 3)
  assert.equal(body.all('td').length, 75)
  assert.match(body.textContent, /→.*Scale.*→.*Softmax.*→.*× V/s)
})

test('Markdown links are checked and HTML, images and code stay inert', t => {
  const body = reader(t)
  const source = [
    '## Heading', '<script>alert(1)</script>', '![pixel](https://example.org/pixel)',
    '[bad](javascript:alert) [user](https://alice@example.org/) [good](https://example.org/)',
    '**Bold** and *emphasis* and `$literal$`', '- One\n- Two',
    '| a | b |\n|---|---|\n| c | d |',
    '```js\n<img src="x"> $x$\n```', '$\\includegraphics{https://example.org/image}$',
  ].join('\n\n')
  renderDocument(body, source)
  for (const tag of ['img', 'script', 'iframe']) assert.equal(body.all(tag).length, 0)
  assert.deepEqual(body.all('a').map(a => a.href), ['https://example.org/'])
  assert.equal(body.all('pre')[0].textContent, '<img src="x"> $x$')
  assert.equal(body.all('code')[0].textContent, '$literal$')
  assert.equal(body.all('strong')[0].textContent, 'Bold')
  assert.equal(body.all('li').length, 2)
  assert.equal(body.all('th').length, 2)
  assert.deepEqual(renderDocument(body, source, { kind: 'code' }), [])
  assert.equal(body.all('pre')[0].textContent, source)
  assert.equal(body.all('a').length, 0)
})

test('large documents preserve every character as selectable plain text', t => {
  const body = reader(t)
  const text = '# Example\n'.repeat(12_001) + 'end'
  assert.deepEqual(renderDocument(body, text), [])
  assert.equal(body.all('pre')[0].textContent, text)
  assert.equal(body.all('pre')[0].className, 'doc-plain')
})

test('invalid matrices and math remain readable, without hiding following text', t => {
  const body = reader(t)
  for (const matrix of ['A\n1 2\n3', 'A\nNaN', 'B\nInfinity', 'A\n1\n\nX\n\nY']) {
    const text = '```matrix\n' + matrix + '\n```\n\n$\\badcommand{x}$ and \\(x^2\\)'
    renderDocument(body, text)
    assert.equal(body.all('figure').length, 0)
    assert.equal(body.all('pre')[0].textContent, matrix)
    assert.ok(body.textContent.includes('$\\badcommand{x}$'))
    assert.ok(body.all('span').some(n => n.dataset.tex === 'x^2'))
  }
})

test('lesson previews render chapters and math without activating links or embedded practice', t => {
  const body = reader(t)
  const reference = name => readFileSync(new URL('../plugins/teacher/skills/学习-learn-and-practice/references/' + name + '.md', import.meta.url), 'utf8')
  renderLesson(body, reference('bpe'))
  assert.equal(body.all('h2').length, 7)
  assert.ok(body.all('pre').some(node => node.textContent.includes('[lo][w]')))
  for (const name of ['attention', 'review']) {
    renderLesson(body, reference(name))
    assert.ok(body.all('table').length && body.all('pre').length)
    assert.ok(body.all('span').some(n => n.dataset.tex))
    assert.equal(body.all('a').length, 0)
  }
  renderLesson(body, ['# Intro', '', '[read](https://example.org)', '<img src=x>', '',
    '```checkpoint', '{"question":"2?","choices":["x","y"],"answer":0,"explanation":"n"}', '```'].join('\n'))
  assert.equal(body.all('pre').length, 1)
  for (const tag of ['img', 'button', 'a', 'iframe']) assert.equal(body.all(tag).length, 0)
  const literal = 'a * b + *c* <img src=x>'
  renderLesson(body, literal)
  assert.equal(body.textContent, literal)
  assert.equal(body.children.length, 1)
})
