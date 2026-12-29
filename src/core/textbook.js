const maxUnits = 300
const activities = [
  '建议用自己的话解释本单元的一个核心概念，再举例说明。',
  '建议选取本单元的一种方法，换个情境试用，并说明每一步的依据。',
  '建议比较两个容易混淆的概念，举一个能区分它们的例子。',
]

function plainLevel(text) {
  if (text.length > 240 || /[。；;.]$/.test(text)) return
  const chinese = text.match(/^第\s*[一二三四五六七八九十百千零〇两兩\d０-９]+\s*(章|篇|节|節|单元|單元|课|課)/)
  if (chinese) return /[节節课課]/.test(chinese[1]) ? 2 : 1
  if (/^(chapter|part|unit)\s+(?:\d+|[ivxlcdm]+|one|two|three|four|five|six|seven|eight|nine|ten)\b/i.test(text)) return 1
  if (/^[一二三四五六七八九十百]+、\s*\S/.test(text)) return 2
  const numbered = text.match(/^(section\s+)?(\d{1,3}(?:[.．]\d{1,3})*)(?:[.．、)]\s*|\s+)(?=\p{L})/iu)
  if (numbered) return Math.min(6, Math.max(numbered[1] ? 2 : 1, numbered[2].split(/[.．]/).length))
}

function scan(lines, warnings) {
  const headings = []
  let fence = '', contents, firstBody
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i], text = raw.trim()
    if (fence) {
      if (text.startsWith(fence) && /^(`+|~+)$/.test(text)) fence = ''
      continue
    }
    if (!text || /^(?: {4}| {0,3}\t)/.test(raw)) continue
    const marker = text.match(/^(```+|~~~+)/)
    if (marker) {
      fence = marker[1]
      continue
    }

    const atx = text.match(/^(#{1,6})\s+(.+)$/)
    const underline = !atx && /^ {0,3}(?:=+|-+)\s*$/.test(lines[i + 1] ?? '')
    const title = atx ? atx[2].replace(/(?<!\s)\s+#+$/, '') : text
    if (/^(?:目\s*[录錄]|(?:table of )?contents)\s*[:：]?$/i.test(title)) {
      contents = { start: headings.length }
      if (underline) i++
      warnings.add('检测到目录，已尝试略过重复条目，请核对正文起始行。')
      continue
    }
    if (title.length <= 300 && /(?:\.{2,}|…+|·{3,}|．{2,})\s*(?:\d+|[ivxlcdm]+)$/i.test(title)) {
      warnings.add('已略过带引导点和页码的疑似目录条目，请核对。')
      continue
    }
    const depth = underline ? (lines[i + 1].trim()[0] === '=' ? 1 : 2) : undefined
    const level = atx?.[1].length ?? depth ?? plainLevel(text)
    if (!level || !title.replace(/[\u0000-\u001f\u007f-\u009f]/g, '').trim()) {
      contents = undefined
      firstBody ??= i + 1
      continue
    }
    // Only a consecutive run after an explicit contents marker can be
    // discarded. A duplicate title after body text is a real new unit.
    if (contents) {
      const key = title.toLowerCase().replace(/\s+/g, ' ')
      if (!contents.first) {
        contents.first = key
        contents.withoutPage = key.replace(/ \d+$/, '')
      } else if (key === contents.first || key === contents.withoutPage) {
        headings.length = contents.start
        contents = undefined
      }
    }
    if (!atx && !underline) warnings.add('部分层级按章节标记或编号推断，请核对标题和层级。')
    headings.push({ title, line: i + 1, level })
    if (underline) i++
  }
  if (fence) warnings.add('代码块没有闭合，其后的文本未参与标题识别。')
  if (contents) warnings.add('未能确认目录后的正文，请检查是否只导入了目录。')
  return { headings, firstBody }
}

function segment(lines, start, end, title, warnings) {
  const sections = []
  if (start > end) return sections
  const prefix = label(title, warnings, 140) || '教材'
  let size = 0
  for (let line = start; line <= end; line++) {
    const length = lines[line - 1].trim().length
    if (!length) continue
    if (length > 4000) warnings.add('单行超过 4000 字符，已整行保留，请核对分段。')
    if (!sections.length || size + length > 4000 || line - sections.at(-1).line >= 80) {
      sections.push({ title: prefix + ' · 第 ' + (sections.length + 1) + ' 段', line, level: 1 })
      size = 0
    }
    size += length
  }
  if (sections.length) warnings.add('部分文字没有可识别的标题，已自动分段并生成段名，请核对范围。')
  return sections
}

function label(text, warnings, limit = 160) {
  text = text.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').trim()
  if (text.length <= limit) return text
  warnings.add('超长标题已缩短，请核对原始标题。')
  return text.slice(0, limit - 1).replace(/[\uD800-\uDBFF]$/, '') + '…'
}

export function compileTextbook(content, title = '教材') {
  if (typeof content !== 'string' || !content.trim() || content.includes('\0') || typeof title !== 'string') {
    throw Object.assign(new TypeError('Invalid textbook'), { code: 'invalid' })
  }
  const lines = content.split(/\r\n?|\n|\u2028|\u2029/)
  const warnings = new Set()
  const { headings, firstBody } = scan(lines, warnings)
  const firstHeading = headings[0]?.line ?? lines.length + 1
  const opening = segment(lines, firstBody ?? (headings.length ? firstHeading : 1), firstHeading - 1, title, warnings)
  let starts = opening.concat(headings)
  if (starts.length > maxUnits) {
    // Recompute the ranges from the retained boundaries so every omitted
    // heading still belongs to a returned source range.
    warnings.add('已将 ' + starts.length + ' 个单元合并为 300 个，保留每组首个标题和完整行范围。')
    starts = Array.from({ length: maxUnits }, (_, i) => starts[Math.floor(i * (starts.length - 1) / (maxUnits - 1))])
  }
  const units = starts.map(({ title, line, level }, i) => ({
    title: label(title, warnings), line, endLine: (starts[i + 1]?.line ?? lines.length + 1) - 1,
    level, objective: activities[i % activities.length],
  }))
  return { units, warnings: [...warnings] }
}
