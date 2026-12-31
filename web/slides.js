// Read only the presentation order, its relationships, and the referenced
// slides. Media, notes, links and embedded objects are never opened.
const MiB = 1024 * 1024
const utf8 = new TextDecoder('utf-8', { fatal: true })
function fail(reason = 'invalid') { throw new Error(reason) }

// Standard single-disk ZIP only. Nothing is written to disk or resolved as a URL.
function archive(buffer) {
  const view = new DataView(buffer)
  const u16 = at => view.getUint16(at, true)
  const u32 = at => view.getUint32(at, true)
  const bytes = (at, size) => new Uint8Array(buffer, at, size)
  let end = buffer.byteLength - 22
  const min = Math.max(0, end - 65535)
  while (end >= min && (u32(end) !== 0x06054b50 || end + 22 + u16(end + 20) !== buffer.byteLength)) end--
  if (end < min || u32(end + 4) || u16(end + 8) !== u16(end + 10)) fail()
  const count = u16(end + 10), directory = u32(end + 16)
  if (count > 10000 || u32(end + 12) > 4 * MiB) fail('capacity')
  if (directory + u32(end + 12) !== end) fail()
  const files = new Map()
  let pos = directory
  for (let i = 0; i < count; i++) {
    if (pos + 46 > end || u32(pos) !== 0x02014b50) fail()
    const length = u16(pos + 28)
    const name = utf8.decode(bytes(pos + 46, length))
    if (files.has(name)) fail()
    files.set(name, pos)
    pos += 46 + length + u16(pos + 30) + u16(pos + 32)
  }
  if (pos !== end) fail()
  let budget = 24 * MiB
  return async function read(name, expected) {
    const at = files.get(name)
    if (at === undefined || (u16(at + 8) & 1)) fail()
    const method = u16(at + 10), compressed = u32(at + 20), size = u32(at + 24)
    if (size > 2 * MiB || compressed > 3 * MiB || (budget -= size) < 0) fail('capacity')
    const local = u32(at + 42)
    if (u32(local) !== 0x04034b50 || u16(local + 8) !== method ||
        u16(local + 6) !== u16(at + 8) || utf8.decode(bytes(local + 30, u16(local + 26))) !== name) fail()
    const start = local + 30 + u16(local + 26) + u16(local + 28)
    if (start + compressed > directory) fail()
    const payload = bytes(start, compressed)
    let raw = payload
    if (method === 8) {
      // Never trust the declared size, even for an otherwise valid ZIP.
      const stream = new Blob([payload]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
      raw = new Uint8Array(size)
      let cursor = 0
      for await (const chunk of stream) {
        if (cursor + chunk.length > size) fail('capacity')
        raw.set(chunk, cursor)
        cursor += chunk.length
      }
      if (cursor !== size) fail()
    } else if (method !== 0 || compressed !== size) fail()
    const text = utf8.decode(raw)
    if (/<!DOCTYPE|<!ENTITY|\0/i.test(text)) fail()
    const doc = new DOMParser().parseFromString(text, 'application/xml')
    if (doc.documentElement.localName !== expected || doc.getElementsByTagName('parsererror').length) fail()
    return doc.documentElement
  }
}

function slideText(slide, page) {
  const lines = []
  for (const paragraph of slide.getElementsByTagNameNS('*', 'p')) {
    let text = ''
    for (const run of paragraph.children) {
      if (run.localName === 'br') text += ' '
      for (const item of run.children) if (item.localName === 't') text += item.textContent
    }
    text = text.replace(/\s+/g, ' ').trim()
    if (text) lines.push(text)
  }
  const title = lines[0]?.length <= 100 ? lines.shift() : ''
  // Markdown bullets keep numbered items and title-like text inside this slide.
  return ['# 第 ' + page + ' 页' + (title ? ' · ' + title : ''), ...lines.map(line => '- ' + line)].join('\n')
}

export async function readSlides(file) {
  if (!file?.size) fail()
  if (file.size > 64 * MiB) fail('capacity')
  const deadline = Date.now() + 30000
  try {
    const read = archive(await file.arrayBuffer())
    const rels = await read('ppt/_rels/presentation.xml.rels', 'Relationships')
    const targets = new Map()
    for (const rel of rels.children) {
      if (rel.localName !== 'Relationship' || !rel.getAttribute('Type')?.endsWith('/slide')) continue
      const id = rel.getAttribute('Id'), target = rel.getAttribute('Target')
      if (!id || targets.has(id) || rel.getAttribute('TargetMode') === 'External' ||
          !/^(?:\/ppt\/)?slides\/slide\d+\.xml$/.test(target)) fail()
      targets.set(id, target.startsWith('/') ? target.slice(1) : 'ppt/' + target)
    }
    const doc = await read('ppt/presentation.xml', 'presentation')
    const list = [...doc.children].find(node => node.localName === 'sldIdLst')
    if (!list?.children.length) fail('empty')
    if (list.children.length > 300) fail('capacity')
    const pages = []
    let chars = 0
    for (const row of list.children) {
      if (Date.now() > deadline) fail('timeout')
      const ref = [...row.attributes].find(a => a.localName === 'id' && a.namespaceURI?.endsWith('/relationships'))
      if (row.localName !== 'sldId' || !ref) fail()
      const slide = await read(targets.get(ref.value), 'sld')
      const page = slideText(slide, pages.length + 1)
      if ((chars += page.length + 2) > 3000002) fail('capacity')
      pages.push(page)
    }
    if (!pages.some(page => page.includes(' · ') || page.includes('\n'))) fail('empty')
    return pages.join('\n\n')
  } catch (error) {
    if (['capacity', 'timeout', 'empty'].includes(error.message)) throw error
    fail()
  }
}
