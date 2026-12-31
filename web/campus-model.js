// @ts-check
/** @import { Curriculum } from './api-contracts.js' */

export const topicId = /^[a-z0-9][a-z0-9._-]{0,79}$/

/** @param {string} raw */
export function safeLink(raw) {
  if (!URL.canParse(raw)) return
  const url = new URL(raw)
  if (/^https?:$/.test(url.protocol) && !url.username && !url.password) return url
}

// Translate generated guidance only. Keep source titles, text and links verbatim.
const guidance = new Map([
  ['建议用自己的话解释本单元的一个核心概念，再举例说明。', 'Explain a key concept in your own words and give an example.'],
  ['建议选取本单元的一种方法，换个情境试用，并说明每一步的依据。', 'Try a method from this unit in a new context. Explain each step.'],
  ['建议比较两个容易混淆的概念，举一个能区分它们的例子。', 'Compare two similar concepts and give an example that distinguishes them.'],
  ['检测到目录，已尝试略过重复条目，请核对正文起始行。', 'A contents page was detected. Check where the body starts after duplicate entries were skipped.'],
  ['已略过带引导点和页码的疑似目录条目，请核对。', 'Possible contents entries with dot leaders and page numbers were skipped.'],
  ['部分层级按章节标记或编号推断，请核对标题和层级。', 'Check the headings and levels inferred from chapter labels or numbering.'],
  ['代码块没有闭合，其后的文本未参与标题识别。', 'An unclosed code block prevented heading detection in the rest of the text.'],
  ['未能确认目录后的正文，请检查是否只导入了目录。', 'Check that the text includes more than the table of contents.'],
  ['单行超过 4000 字符，已整行保留，请核对分段。', 'Lines over 4,000 characters were kept intact. Check unit boundaries.'],
  ['部分文字没有可识别的标题，已自动分段并生成段名，请核对范围。', 'Sections without headings were split and named automatically. Check their ranges.'],
  ['超长标题已缩短，请核对原始标题。', 'Long headings were shortened. Check the originals.'],
  ['正文超过 300 万字符，已在完整行处截断。', 'The text was cut at the last full line within 3 million characters.'],
  ['已跳过无效、过长、可能含凭据或非 HTTP(S) 的链接。', 'Skipped invalid, long, non-HTTP(S) or potentially sensitive links.'],
  ['已跳过嵌套超过 128 层的页面内容。', 'Skipped page elements more than 128 levels deep.'],
  ['部分表格缺少明确的主题列，已按行推断标题，请核对。', 'Check titles inferred from rows with no clear topic column.'],
  ['课表中缺少主题或标为停课的行仅保留在正文。', 'Cancelled classes and rows without a topic remain in the text only.'],
  ['按页面标题或列表推断单元，请核对顺序和范围。', 'Check the order and ranges inferred from headings or lists.'],
  ['页面地址无效或可能含凭据，无法解析相对链接。', 'Relative links could not be resolved. Check the source URL for errors or credentials.'],
  ['部分标题、目标或链接文字过长，已截短。', 'Some long titles, objectives or link labels were shortened.'],
  ['未识别到课程单元，请检查是否为课表页或需要脚本加载内容。', 'No units found. Use a schedule page with the course content in its HTML.'],
  ['仅提取前 300 个单元，其余内容请查看正文。', 'Only the first 300 units were extracted. Check the original text for the rest.'],
  ['每个单元仅保留前 30 个不同的链接。', 'Only the first 30 distinct links per unit were kept.'],
])

/** @param {string} [language] */
export function campusLabels(language) {
  const en = language === 'en'
  /** @param {string} zh @param {string} english */
  const t = (zh, english) => en ? english : zh
  /** @param {string} text */
  const localize = text => en ? guidance.get(text) ?? text.replace(/^已将 (\d+) 个单元合并为 300 个，保留每组首个标题和完整行范围。$/,
    '$1 units were grouped into 300, keeping the first title and full line range of each group.') : text
  /** @param {{ line: number, endLine: number }} range */
  const lines = ({ line, endLine }) => t('原文行 ', 'Source lines ') + line + (line === endLine ? '' : '–' + endLine)
  return { t, lines, localize }
}

/** @param {Curriculum} data @param {string} [initialUnit] */
export function initialSelection(data, initialUnit) {
  return data.units.find(unit => unit.id === (initialUnit ?? data.focus)) ??
    data.units.find(unit => unit.reason === 'review' || !unit.completed) ?? data.units[0]
}

/** @param {Curriculum} view */
function metadata(view) {
  return JSON.stringify([view.track, view.focus, view.units.map(
    ({ id, topic, starred, links }) => [id, topic, starred, links])])
}

// Never acknowledge a concurrent metadata edit behind an open editor.
/** @param {Curriculum} data @param {Curriculum} next @param {string} id */
export function progressSelection(data, next, id) {
  if (next.revision <= data.revision) return
  const unit = next.units.find(u => u.id === id)
  if (unit && metadata(data) === metadata(next)) return unit
}

// Hide only a repeated Markdown heading on the first page.
/** @param {string} text @param {string} title @param {number} offset */
export function pageBody(text, title, offset) {
  const first = !offset && /^ {0,3}#{1,6}[ \t]+([^\n]+)\n+/.exec(text)
  return first && first[1]?.replace(/\s+#+\s*$/, '').trim() === title &&
    text.slice(first[0].length).trim() ? text.slice(first[0].length) : text
}
