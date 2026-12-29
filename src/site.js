import { parse } from 'parse5'

// Use the caller's page address as the base. Ignore HTML base tags, redirects,
// script state and resource references other than explicit links.
export function safeSiteUrl(raw, base) {
  if (typeof raw !== 'string' || !raw.trim() || raw.length > 2048 || /[\0-\x1f\x7f\\]/.test(raw)) return null
  let url
  try { url = new URL(raw, base) } catch { return null }
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.href.length > 2048) return null
  // Check fragment parameters too, including client-side routes like #/cb?token=...
  const params = new URLSearchParams((url.search + '&' + url.hash).replace(/[?#;]/g, '&'))
  for (const key of params.keys()) {
    const name = key.toLowerCase().replace(/[^a-z0-9]/g, '')
    if (/(?:token|password|passwd|secret|signature|credential|sessionid|sessid|apikey|authkey|accesskey(?:id)?|privatekey|authorization|auth|jwt|cookie)$/.test(name)
      || /^(?:key|sig|pwd|pass|session|sid|code|oauth|policy|keypairid|ticket|csrf|nonce|samlresponse)$/.test(name)) return null
  }
  return url.href
}

const attr = (node, name) => node.attrs?.find(a => a.name === name)?.value
const block = /^(?:address|article|blockquote|br|dd|div|dl|dt|figure|figcaption|h[1-6]|header|hr|li|main|ol|p|pre|section|table|tr|ul)$/
function skip(node) {
  return /^(?:script|style|iframe|template|noscript|object|embed|canvas|svg|form|button|textarea|select|nav|aside|footer|menu)$/.test(node.tagName)
    || attr(node, 'hidden') !== undefined || attr(node, 'aria-hidden') === 'true'
    || /^(?:navigation|menu|contentinfo|dialog)$/i.test(attr(node, 'role'))
    || /(?:^|\s)(?:nav|navbar|navigation|breadcrumbs?|sidebar|footer|site-nav|menu|skip-link)(?:\s|$)/i.test(
      [attr(node, 'id'), attr(node, 'class')].join(' '))
    || /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)\b/i.test(attr(node, 'style'))
}

const clean = value => value.toWellFormed().replace(/[\s\0-\x1f\x7f-\x9f]+/g, ' ')
  .replace(/[\u200b\u202a-\u202e\u2066-\u2069]/g, '').replace(/<(?=[/!a-z])/gi, '＜').trim()

// Build one source line per block (one per table row). Keep references to
// the owning list item or table, so equal labels in different places survive.
function readPage(html, base, warnings) {
  const root = parse(html).childNodes.find(n => n.tagName === 'html')
  const title = root.childNodes.find(n => n.tagName === 'head')?.childNodes.find(n => n.tagName === 'title')
  const lines = []
  let parts = [], links = [], size = 0
  function flush(meta) {
    const text = clean(parts.join(''))
    if (text) {
      size += text.length + (lines.length ? 1 : 0)
      if (size <= 3_000_000) lines.push({ text, links, ...meta })
      else warnings.add('正文超过 300 万字符，已在完整行处截断。')
    }
    parts = []
    links = []
  }
  function anchor(node, depth) {
    const start = parts.length
    for (const child of node.childNodes) visit(child, depth + 1, {}, true)
    const raw = attr(node, 'href')?.trim()
    if (!raw || raw.startsWith('#')) return
    const visible = clean(parts.slice(start).join(''))
    const url = safeSiteUrl(raw, base)
    if (!url) {
      if (visible.includes(raw)) parts.splice(start, parts.length - start, ' [已略去链接] ')
      warnings.add('已跳过无效、过长、可能含凭据或非 HTTP(S) 的链接。')
      return
    }
    if (url.split('#')[0] === base?.split('#')[0]) return
    const label = visible || clean(attr(node, 'aria-label') || attr(node, 'title') || '') || new URL(url).hostname
    if (/^(?:home|back to top|skip to content|previous|next|首页|返回顶部|跳至正文|上一页|下一页)$/i.test(label)) return
    if (!visible) parts.push(label)
    links.push({ label, url })
  }
  function visit(node, depth, meta, inline = false) {
    if (node.nodeName === '#text') return void parts.push(node.value)
    if (!node.tagName || skip(node)) return
    if (depth > 128) {
      warnings.add('已跳过嵌套超过 128 层的页面内容。')
      return
    }
    const tag = node.tagName
    if (tag === 'a') return anchor(node, depth)
    if (tag === 'img') return void parts.push(attr(node, 'alt') || '')
    const boundary = block.test(tag)
    if (boundary && !inline) flush(meta)
    if (!inline && tag === 'tr') {
      const cells = []
      let header = false
      for (const cell of node.childNodes) {
        if (!['td', 'th'].includes(cell.tagName) || skip(cell)) continue
        header ||= cell.tagName === 'th'
        for (const child of cell.childNodes) visit(child, depth + 1, meta, true)
        cells.push(clean(parts.join('')))
        parts = []
      }
      parts.push(cells.filter(Boolean).join(' | '))
      return flush({ ...meta, cells, header })
    }
    if (!inline && /^h[1-6]$/.test(tag) && !meta.item) {
      for (const child of node.childNodes) visit(child, depth + 1, meta, true)
      return flush({ ...meta, level: Number(tag[1]) })
    }
    if (tag === 'table') meta = { ...meta, table: node }
    if (tag === 'li' && !meta.item) meta = { ...meta, item: node }
    if (boundary && inline) parts.push(' ')
    for (const child of node.childNodes) visit(child, depth + 1, meta, inline)
    if (boundary) {
      if (inline) parts.push(' ')
      else flush(meta)
    }
  }
  const body = root.childNodes.find(n => n.tagName === 'body')
  if (body) visit(body, 0, {})
  flush({})
  return { lines, title: clean(title?.childNodes[0]?.value || '') }
}

const syllabus = /^(?:(?:course |weekly )?(?:syllabus|schedule|outline|curriculum|lectures?|lessons?|modules?|units?|topics?|chapters?|contents?)\b|课程(?:表|大纲|安排|目录|内容|计划)|教学(?:大纲|计划|安排)|目录|章节|课表)/i
const numbered = /^(?:(?:week|lecture|lesson|module|unit|chapter|class|lec)\.?\s*\d+|第[一二三四五六七八九十百零〇两\d]+[章节讲周课]|单元\s*[\d一二三四五六七八九十]+)/i
const admin = /^(?:(?:course )?(?:staff|instructors?|logistics|contact|announcements?|office hours|prerequisites?|policies|grading|faq|honor code|assignments?|homework|resources?|sponsors?)\b|授课教师|联系方式|先修要求|评分|课程公告|助教|(?:课程)?作业(?:安排|列表|提交)?(?:$|[\s:：]))/i
const cancelled = /^(?:no (?:class|lecture)|holidays?\b|spring break|cancelled|停课|放假|不上课|休课)/i

function schedule(lines, warnings) {
  const rows = []
  let table, column, objective, context = ''
  for (const [index, line] of lines.entries()) {
    if (line.level) context = line.text
    if (!line.cells || admin.test(context)) continue
    const cells = line.cells
    if (line.table !== table) {
      table = line.table
      column = objective = -1
    }
    const topic = cells.findIndex(c => /^(?:(?:lecture |course )?(?:topics?|titles?|contents?)|主题|课题|标题|课程内容|教学内容|讲授内容|内容|章节)$/i.test(c))
    const description = cells.findIndex(c => /^(?:description|概述|简介|描述)$/i.test(c))
    const lecture = cells.findIndex(c => /^(?:lectures?|lessons?|modules?|单元|课程)$/i.test(c))
    const cue = cells.some(c => /^(?:#|date|week|time|slides|readings?|(?:course )?materials?|日期|周次|课次|时间|课件|资料)$/i.test(c))
    const header = topic >= 0 ? topic : description >= 0 ? description : lecture
    // A generic Description column also occurs in task and staff tables.
    const courseHeader = line.header && (topic >= 0 || lecture >= 0)
    if (header >= 0 && (cue || courseHeader || syllabus.test(context))) {
      column = header
      objective = cells.findIndex(c => /^(?:(?:learning )?(?:objectives?|goals?)|教学目标|学习目标|目标)$/i.test(c))
      continue
    }
    let title = cells[column]
    if (column < 0) {
      if (line.header && !numbered.test(cells[0])) continue
      if (!numbered.test(cells[0]) && !syllabus.test(context) && !(/^\d+$/.test(cells[0]) && line.links.length)) continue
      title = cells.find(c => c && !/^(?:\d+|(?:week|lecture|lesson)\s*\d+|\d+[./-]\d+)$/i.test(c)) || cells[0]
      warnings.add('部分表格缺少明确的主题列，已按行推断标题，请核对。')
    }
    if (!title || cancelled.test(title)) {
      warnings.add('课表中缺少主题或标为停课的行仅保留在正文。')
      continue
    }
    rows.push({ start: index, end: index + 1, level: 1, title, objective: cells[objective] })
  }
  return rows
}

function sections(lines, warnings) {
  const rows = []
  const singleH1 = lines.filter(line => line.level === 1).length === 1
  let start = 0
  while (start < lines.length) {
    const heading = lines[start]
    let end = start + 1
    while (end < lines.length && !lines[end].level) end++
    const numberedHeading = numbered.test(heading.text)
    const container = !heading.level || !numberedHeading && (singleH1 && heading.level === 1 || syllabus.test(heading.text))
    if (!container && !admin.test(heading.text) && !cancelled.test(heading.text)) {
      rows.push({ start, end, level: heading.level })
    } else if (container && (!heading.level || !admin.test(heading.text))) {
      for (let i = start; i < end; i++) {
        const item = lines[i].item
        if (!item) continue
        const first = i
        while (i + 1 < end && lines[i + 1].item === item) i++
        if (!cancelled.test(lines[first].text)) rows.push({ start: first, end: i + 1, level: Math.min(6, (heading.level || 0) + 1) })
      }
    }
    start = end
  }
  if (rows.length) warnings.add('按页面标题或列表推断单元，请核对顺序和范围。')
  return rows
}

/** Pure static HTML extraction. Returned ranges are 1-based, inclusive and
 * reference the generated plain text, never source offsets in the HTML. */
export function extractSite(html, url) {
  const warnings = new Set()
  const base = safeSiteUrl(url)
  if (!base) warnings.add('页面地址无效或可能含凭据，无法解析相对链接。')
  const page = readPage(html, base || undefined, warnings)
  const { lines } = page
  const title = lines.find(line => line.level === 1)?.text || page.title || (base && new URL(base).hostname) || '未命名课程'
  function limit(text, max = 160) {
    if (text.length <= max) return text
    warnings.add('部分标题、目标或链接文字过长，已截短。')
    return text.slice(0, max).replace(/[\ud800-\udbff]$/, '').trimEnd()
  }
  let rows = schedule(lines, warnings)
  if (!rows.length) rows = sections(lines, warnings)
  if (!rows.length) warnings.add('未识别到课程单元，请检查是否为课表页或需要脚本加载内容。')
  if (rows.length > 300) warnings.add('仅提取前 300 个单元，其余内容请查看正文。')
  const units = rows.slice(0, 300).map(({ start, end, level, title = lines[start].text, objective }) => {
    const links = new Map()
    for (let i = start; i < end; i++) {
      for (const { label, url } of lines[i].links) {
        if (links.has(url)) continue
        if (links.size === 30) {
          warnings.add('每个单元仅保留前 30 个不同的链接。')
          break
        }
        links.set(url, { label: limit(label), url })
      }
    }
    const goal = objective || '建议用自己的话解释本单元的一个核心概念，再举例说明。'
    return { title: limit(title), line: start + 1, endLine: end, level, objective: limit(goal, 280), links: [...links.values()] }
  })
  return { title: limit(title), content: lines.map(line => line.text).join('\n'), units, warnings: [...warnings] }
}
