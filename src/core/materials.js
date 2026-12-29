const fold = text => (text ?? '').normalize('NFKC').toLowerCase().replace(/[_-]/g, ' ')

// Site imports have already passed safeSiteUrl. Use only the host, path and
// lecture trace, never arbitrary query values or fragments, as evidence.
function address(raw) {
  if (!raw) return {}
  let url
  try { url = new URL(raw) } catch { return {} }
  if (!/^https?:$/.test(url.protocol) || url.username || url.password) return {}
  let path = url.pathname
  try { path = decodeURIComponent(path) } catch { /* keep malformed escapes literal */ }
  return { host: url.hostname, path: path + ' ' + (url.searchParams.get('trace') ?? '') }
}

export function classifyMaterial(label, url) {
  const { host = '', path = '' } = address(url)
  const text = fold((label ?? '') + ' ' + path)
  if (/\b(?:assignments?|homework|hw|pset|problem sets?|exercises?)(?=\b|\d)|作业|作業|习题|练习/.test(text)) return 'assignment'
  if (/(^|\.)(?:arxiv\.org|openreview\.net|doi\.org|aclanthology\.org|papers\.nips\.cc|proceedings\.mlr\.press)$/.test(host)
    || /\b(?:papers?|preprints?|arxiv)\b|论文|論文/.test(text)) return 'paper'
  if (/\b(?:lectures?|lec|slides?|recordings?|lessons?)(?=\b|\d)|讲义|讲座|课件|录播|录像|第\s*[一二三四五六七八九十百零〇两\d]+\s*[讲课]/.test(text)) return 'lecture'
  if (/(^|\.)(?:github\.com|gitlab\.com|bitbucket\.org|colab\.research\.google\.com)$/.test(host)
    || /\b(?:code|github|repository|notebook|colab)\b|\.(?:py|ipynb|js|ts|cpp|java|rs)\b|代码|源码|仓库/.test(text)) return 'code'
  if (/\b(?:readings?|textbooks?|books?|chapters?|articles?|notes?|blogs?)\b|阅读|教材|参考书|文章|笔记/.test(text)) return 'reading'
  return 'other'
}

const numbers = /(?<![a-z0-9])(lecture|lec|lesson|assignment|hw|homework|pset|chapter|ch|week|unit|作业|练习)\s*#?\s*(\d{1,3}|[一二三四五六七八九十两]{1,3})(?![a-z0-9]|\.\d)|第\s*(\d{1,3}|[一二三四五六七八九十两]{1,3})\s*(讲|课|章|周|单元)/g
const types = {
  lecture: '讲', lec: '讲', lesson: '讲', 课: '讲', assignment: '作业', hw: '作业', homework: '作业',
  pset: '作业', 练习: '作业', chapter: '章', ch: '章', week: '周', unit: '单元',
}

function number(raw) {
  if (/^\d+$/.test(raw)) return Number(raw)
  const digit = c => '零一二三四五六七八九'.indexOf(c === '两' ? '二' : c)
  if (raw.length === 1 && raw !== '十') return digit(raw)
  const tens = raw.match(/^([^十]?)十([^十]?)$/)
  if (tens) return 10 * (digit(tens[1]) || 1) + digit(tens[2])
}

function references(text) {
  const refs = new Set()
  for (const [, prefix, value, ordinal, suffix] of text.matchAll(numbers)) {
    const type = types[prefix ?? suffix] ?? prefix ?? suffix
    const n = number(value ?? ordinal)
    if (n != null) refs.add(type === '作业' ? type + n : '第' + n + type)
  }
  return refs
}

const generic = new Set(('the and for from with lecture lectures lesson week chapter unit assignment homework ' +
  'overview introduction slides slide notes note paper reading textbook course materials material code ' +
  'recording version preview supplement optional solutions exercises part pdf ipynb html github').split(' '))

function topics(text) {
  const cleaned = text.replace(numbers, ' ').replace(/补充|资料|材料|讲义|课件|作业|习题|练习|笔记|课程|论文|阅读|参考|代码|概述|介绍/g, ' ')
  const tokens = cleaned.match(/[a-z0-9]+|[\p{Script=Han}]+/gu) ?? []
  return new Set(tokens.filter(t => /^[a-z]{3,}$/.test(t) ? !generic.has(t) : /^[\p{Script=Han}]{2,}$/u.test(t)))
}

function sharedTopic(term, words) {
  if (words.has(term)) return term
  if (/^\p{Script=Han}/u.test(term)) {
    for (const word of words) {
      if (word.includes(term)) return term
      if (term.includes(word)) return word
    }
  }
}

// A numbered reference is a constraint. Never infer a lecture or assignment
// from array position, an opaque unit ID, a course number or a bare digit.
export function suggestUnits(label, units) {
  const query = fold(label)
  const refs = references(query), terms = topics(query)
  if (!refs.size && !terms.size) return []
  const candidates = []
  for (const unit of units) {
    const title = fold(unit.title)
    const links = unit.links ?? []
    const fields = [title, ...links.map(link => fold(link.label))]
    let ref
    if (refs.size) {
      const paths = links.map(link => fold(address(link.url).path))
      const available = new Set([...fields, ...paths].flatMap(field => [...references(field)]))
      ref = [...refs].find(r => available.has(r))
      if (!ref) continue
    }
    const matches = fields.map(field => {
      const words = topics(field)
      return [...terms].map(t => sharedTopic(t, words)).filter(Boolean)
    })
    const hits = new Set(matches.flat())
    if (!ref && !hits.size) continue
    const source = matches[0].length ? '单元标题' : '链接标题'
    const reason = ref ? '单元或链接标明' + ref :
      source + '与资料名称都含“' + [...hits][0].slice(0, 30).replace(/[\uD800-\uDBFF]$/, '') + '”'
    candidates.push({ unitId: unit.id, reason, score: hits.size + matches[0].length })
  }
  candidates.sort((a, b) => b.score - a.score)
  return candidates.slice(0, 3).map(({ unitId, reason }) => ({ unitId, reason }))
}
