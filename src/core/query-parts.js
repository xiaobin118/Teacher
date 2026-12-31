// @ts-check
const words = new Intl.Segmenter('zh', { granularity: 'word' })
const compare = /^(?:请(?:帮我)?\s*)?(?:如何|怎么)?(?:比较(?!排序)|对比(?!学习)|对照(?!组))\s*/
const relation = /\s*(?:之间)?(?:有(?:什么|哪些|何)|是什么|的|有)?(?:关系|关联|联系|区别|差别|差异|不同|异同)(?:是什么|有哪些|在哪(?:里)?|吗)?$/

/** @param {string} text */
function chinese(text) {
  const body = text.replace(/^请问\s*/, '')
  const effect = body.match(/^(.+?)对(.+?)(?:有何|有什么|有哪些|的)影响(?:是什么)?$/)
  if (effect) return effect.slice(1)
  if (/(?:如何|怎么|怎样)影响/.test(body)) return body.split(/(?:如何|怎么|怎样)影响/)
  if (!compare.test(body) && !relation.test(body)) return []

  // Only a standalone conjunction separates terms. In particular the 和
  // in 饱和度 or 求和 is part of the term, even in a comparison.
  const pair = body.replace(compare, '').replace(relation, '')
  const joins = []
  for (const { segment, index } of words.segment(pair)) {
    if (!['与', '和', '跟'].includes(segment)) continue
    if (segment === '和' && /[求总加]$/.test(pair.slice(0, index))) continue
    joins.push(index)
  }
  const [at] = joins
  if (joins.length !== 1 || at === undefined) return []
  return [pair.slice(0, at), pair.slice(at + 1)]
}

/** @param {string} text */
function english(text) {
  if (/\s+vs\.?\s+/i.test(text)) return text.split(/\s+vs\.?\s+/i)
  const direct = text.match(/^how (?:does|do|did|can|will) (.+?) (?:affect|influence|impact|differ from|relate to|compare (?:to|with)) (.+)$/i)
  if (direct) return direct.slice(1)
  const related = text.match(/^how (?:is|are) (.+?) (?:related to|different from|connected to|similar to) (.+)$/i)
  if (related) return related.slice(1)
  const linked = text.match(/^how (?:are|is) (.+) (?:related|different|connected|similar)$/i)
  if (linked?.[1]) return linked[1].split(/\s+and\s+/i)
  const between = text.match(/^(?:(?:what(?:'s| is| are)|explain) (?:the )?)?(?:differences?|relationship|connection|link|similarities) between (.+)$/i)
  if (between?.[1]) return between[1].split(/\s+and\s+/i)
  const comparison = text.match(/^(?:please )?(?:compare(?: and contrast)?|contrast) (.+)$/i)
  return comparison?.[1]?.split(/\s+(?:and|with|to|against)\s+/i) ?? []
}

// A single, explicit relation grants a second search. Keep ambiguous,
// duplicate or multi-clause queries intact for the normal retrieval path.
/** @param {string} question @returns {[string] | [string, string]} */
export function queryParts(question) {
  const text = question.trim().replace(/[。！？?!.]+$/, '').trim()
  if (/[。！？?!；;，,、\r\n]/.test(text)) return [question]
  const pair = english(text)
  const parts = (pair.length ? pair : chinese(text)).map(part => part.trim())
  const [left, right] = parts
  if (parts.length !== 2 || !left || !right || left === right || parts.some(part => !/[\p{L}\p{N}]/u.test(part))) {
    return [question]
  }
  return [left, right]
}
