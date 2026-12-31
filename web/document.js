import { checkpoint } from './checkpoint.js'
// Only use Marked's lexer. Imported source never enters a browser HTML parser.
const browser = typeof window !== 'undefined'
const [{ Marked }, { default: katex }] = await Promise.all([
  import(browser ? './marked.esm.js' : 'marked'),
  import(browser ? './katex.mjs' : 'katex'),
])

// Tokenize TeX before Markdown can consume escapes, subscripts or asterisks.
// Code spans and fenced code remain separate tokens.
const markdown = new Marked({ extensions: [{
  name: 'math', level: 'inline',
  start: text => text.search(/\$|\\[[(]/),
  tokenizer(text) {
    const block = /^(?:\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\])/.exec(text)
    const match = block ?? /^(?:\$(?![\s$])((?:\\.|[^$\\\n])+?)(?<!\s)\$(?!\d)|\\\((.+?)\\\))/.exec(text)
    if (match) return { type: 'math', raw: match[0], text: (match[1] ?? match[2]).trim(), display: !!block }
  },
}] })

function el(tag, text, className) {
  const node = document.createElement(tag)
  if (text != null) node.textContent = text
  if (className) node.className = className
  return node
}

function formula(token) {
  const node = el('span', null, token.display ? 'doc-math doc-display' : 'doc-math')
  if (token.text.length > 2048) return token.raw
  try {
    katex.render(token.text, node, {
      displayMode: token.display, output: 'html', trust: false, strict: 'error',
      maxExpand: 200, maxSize: 12, throwOnError: true,
    })
    node.dataset.tex = token.text
    node.setAttribute('role', 'math')
    node.setAttribute('aria-label', token.text)
    return node
  } catch {
    return token.raw
  }
}

// A matrix fence holds blank-line-separated stages. Each starts with a
// caption followed by a rectangle of numbers. A final label may stand alone.
function matrices(source) {
  const parts = source.trim().split(/\n[ \t]*\n+/)
  if (parts.length > 8) return
  const figure = el('figure', null, 'doc-flow')
  for (const [i, part] of parts.entries()) {
    const [caption, ...lines] = part.trim().split('\n')
    if (i) figure.append(el('span', '→', 'doc-arrow'))
    if (i && i === parts.length - 1 && !lines.length) {
      figure.append(el('span', caption, 'doc-result'))
      break
    }
    if (!lines.length || lines.length > 24) return
    const rows = lines.map(line => line.trim().split(/[ \t,]+/))
    if (rows[0].length > 24 || rows.some(row => row.length !== rows[0].length
      || row.some(x => !x || !Number.isFinite(Number(x))))) return
    const values = rows.flat().map(Number)
    const min = Math.min(...values), max = Math.max(...values)
    const table = el('table')
    table.append(el('caption', caption))
    for (const row of rows) {
      const tr = el('tr')
      for (const x of row) {
        const td = el('td')
        td.title = x
        td.setAttribute('aria-label', x)
        const shade = max === min ? .5 : (Number(x) - min) / (max - min)
        const gray = Math.round(249 - 199 * shade)
        td.style.backgroundColor = 'rgb(' + gray + ', ' + gray + ', ' + gray + ')'
        tr.append(td)
      }
      table.append(tr)
    }
    figure.append(table)
  }
  return figure
}

function link(href) {
  if (!URL.canParse(href)) return
  const url = new URL(href)
  if (!/^https?:$/.test(url.protocol) || url.username || url.password) return
  const a = el('a')
  a.href = url.href
  a.target = '_blank'
  a.rel = 'noopener noreferrer'
  return a
}

const tags = new Map(Object.entries({
  paragraph: 'p', blockquote: 'blockquote', list_item: 'li', strong: 'strong',
  em: 'em', del: 'del', br: 'br', hr: 'hr',
}))

export function renderDocument(container, text, { kind } = {}) {
  const outline = []
  let mathBudget = 128
  let diagramBudget = 12, questionBudget = 12
  function render(parent, tokens) {
    for (const token of tokens) {
      const { type, text, raw } = token
      if (type === 'space') continue
      if (type === 'math') {
        parent.append(mathBudget-- > 0 ? formula(token) : raw)
      } else if (type === 'code') {
        const diagram = token.lang === 'matrix' && diagramBudget-- > 0 && matrices(text)
        const practice = kind !== 'lesson' && token.lang === 'checkpoint' && questionBudget-- > 0 && checkpoint(text)
        parent.append(diagram || practice || el('pre', text))
      } else if (type === 'codespan') {
        parent.append(el('code', text))
      } else if (type === 'heading' || (type === 'paragraph' && token.tokens.length === 1 && token.tokens[0].type === 'strong')) {
        const element = el('h' + (token.depth ?? 2))
        const heading = type === 'heading' ? token : token.tokens[0]
        render(element, heading.tokens)
        outline.push({ title: heading.text, element })
        parent.append(element)
      } else if (type === 'list') {
        const list = el(token.ordered ? 'ol' : 'ul')
        if (token.ordered) list.start = token.start
        render(list, token.items)
        parent.append(list)
      } else if (type === 'table') {
        const wrap = el('div', null, 'doc-table')
        const table = el('table')
        for (const row of [token.header, ...token.rows]) {
          const tr = el('tr')
          for (const cell of row) {
            const td = el(cell.header ? 'th' : 'td')
            render(td, cell.tokens)
            tr.append(td)
          }
          table.append(tr)
        }
        wrap.append(table)
        parent.append(wrap)
      } else if (type === 'text' && token.tokens) {
        render(parent, token.tokens)
      } else {
        const node = type === 'link' && kind !== 'lesson' ? link(token.href) : tags.has(type) ? el(tags.get(type)) : null
        if (node && token.tokens) render(node, token.tokens)
        // Keep HTML and images literal. Never request remote assets.
        parent.append(node ?? (type === 'escape' ? text : raw))
      }
    }
  }
  container.className = 'doc-reader'
  // Course excerpts are paginated. Workspace files can reach 3M characters.
  // Avoid building a huge token tree and keep the complete source selectable.
  function plain() {
    container.replaceChildren(el('pre', text, kind === 'code' ? 'doc-code' : 'doc-plain'))
    return []
  }
  if (kind === 'code' || text.length > 120_000) return plain()
  try {
    const fragment = document.createDocumentFragment()
    render(fragment, markdown.lexer(text))
    container.replaceChildren(fragment)
    return outline
  } catch {
    // Extremely deep nesting must not prevent the user from reading a page.
    return plain()
  }
}
