import { safeLink } from './campus-model.js'

export function el(tag, text, className) {
  const node = document.createElement(tag)
  if (text != null) node.textContent = text
  if (className) node.className = className
  return node
}
export function field(tag, id) {
  const node = el(tag)
  node.id = 'campus-' + id
  return node
}
export function row(...items) {
  const div = el('div', '', 'campus-row')
  div.append(...items)
  return div
}
export function label(text, input) {
  const node = el('label', text)
  node.append(input)
  return node
}
export function button(id, text, run, style = 'plain') {
  const btn = field('button', id)
  btn.type = 'button'
  btn.className = style
  btn.textContent = text
  btn.onclick = run
  return btn
}
export function icon(path) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('class', 'ico')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  const shape = document.createElementNS(svg.namespaceURI, 'path')
  shape.setAttribute('d', path)
  svg.append(shape)
  return svg
}

export function campusNotices({ t, localize }) {
  function warnings(items, expanded) {
    const notes = el('details', '', 'campus-notes')
    notes.hidden = !items?.length
    notes.open = expanded
    if (!notes.hidden) notes.append(el('summary', t('识别提示', 'Import notes') + ' · ' + items.length),
      ...items.map(item => el('p', localize(item))))
    return notes
  }
  function links(items) {
    const list = el('div', '', 'campus-links')
    for (const link of items ?? []) {
      const url = safeLink(link.url)
      if (!url) continue
      const a = el('a', link.label || url.hostname)
      a.href = url.href
      a.title = url.href
      a.target = '_blank'
      a.rel = 'noopener noreferrer'
      a.append(el('small', [link.kind, url.hostname, '↗'].filter(Boolean).join(' · ')))
      list.append(a)
    }
    return list
  }
  return { warnings, links }
}
