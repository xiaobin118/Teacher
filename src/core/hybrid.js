import { EigenvalueDecomposition, Matrix } from 'ml-matrix'
import { fold, retrieve, vocabulary } from './retrieval.js'

// Bound both the dense matrix and the number of passages tokenized. On
// long books use neighborhoods of the strongest lexical seeds, not a prefix.
function shortlist(index, lexical) {
  if (index.length <= 96) return index
  const positions = new Map(index.map((row, i) => [row.start, i]))
  const centers = lexical.slice(0, 16).map(hit => positions.get(hit.row.start))
  const chosen = new Set()
  for (let radius = 0; chosen.size < 96; radius++) {
    for (const center of centers) {
      for (const i of [center - radius, center + radius]) {
        if (index[i]) chosen.add(index[i])
        if (chosen.size === 96) return [...chosen]
      }
    }
  }
}

// Latent semantic indexing over a binary TF-IDF term/document matrix A.
// Factor AᵀA, never the potentially much larger term-by-term matrix.
function semanticRank(content, rows, query, lexical) {
  const n = rows.length, terms = vocabulary(query)
  const postings = new Map()
  const vocabularies = rows.map(({ start, end }) => vocabulary(content.slice(start, end)))
  vocabularies.forEach((tokens, i) => {
    for (const word of tokens) {
      if (!postings.has(word)) postings.set(word, [])
      postings.get(word).push(i)
    }
  })
  const gram = Matrix.zeros(n, n), overlap = Matrix.zeros(n, n)
  const dot = new Float64Array(n)
  for (const [word, docs] of postings) {
    if (docs.length === n) continue
    const weight = (1 + Math.log((n + 1) / (docs.length + 1))) ** 2
    for (const i of docs) {
      if (terms.has(word)) dot[i] += weight
      for (const j of docs) {
        gram.set(i, j, gram.get(i, j) + weight)
        overlap.set(i, j, overlap.get(i, j) + 1)
      }
    }
  }
  const norm = gram.diag().map(x => Math.sqrt(x) || 1)
  for (let i = 0; i < n; i++) {
    dot[i] /= norm[i]
    for (let j = 0; j < n; j++) gram.set(i, j, gram.get(i, j) / (norm[i] * norm[j]))
  }
  const { realEigenvalues: values, eigenvectorMatrix: v } =
    new EigenvalueDecomposition(gram, { assumeSymmetric: true })
  const score = new Float64Array(n), length = new Float64Array(n)
  for (let k = n - 1; k >= n - Math.ceil(Math.sqrt(n)) && values[k] > 1e-8; k--) {
    let projection = 0
    for (let i = 0; i < n; i++) projection += v.get(i, k) * dot[i]
    for (let i = 0; i < n; i++) {
      score[i] += v.get(i, k) * projection
      length[i] += v.get(i, k) ** 2 * values[k]
    }
  }
  const seeds = rows.flatMap((row, i) => lexical.has(row.start) ? [i] : [])
  const ranked = rows.map((row, i) => ({
    row, i, score: score[i] / Math.sqrt(Math.max(length[i], 1e-8)),
  })).sort((a, b) => b.score - a.score || a.row.start - b.row.start)
  // Low-rank coincidence alone is weak evidence. Require multiple shared
  // terms with a lexical seed before introducing an indirect passage.
  const results = []
  for (const { row, i, score } of ranked) {
    if (score <= 0 || score < ranked[0].score * 0.55) break
    const nearest = seeds.filter(j => overlap.get(i, j) >= 2 && gram.get(i, j) >= 0.14)
      .sort((a, b) => gram.get(i, b) - gram.get(i, a))[0]
    if (nearest === undefined) continue
    const shared = [...vocabularies[i]].filter(word => vocabularies[nearest].has(word))
      .sort((a, b) => postings.get(a).length - postings.get(b).length)
    const at = fold(content.slice(row.start, row.end)).indexOf(shared[0])
    results.push({ row, anchor: { at, length: shared[0].length } })
  }
  return results
}

export function hybridRetrieve(content, index, query, options) {
  if (index.length < 3) return retrieve(content, index, query, options)
  return retrieve(content, index, query, options, lexical => {
    const scores = new Map(lexical.map((item, i) => [item.row.start, { item, rank: 1 / (2 + i) }]))
    const related = semanticRank(content, shortlist(index, lexical), query, scores)
    // Reciprocal rank fusion. Preserve a literal phrase and resolve ties in
    // source order. Indirect passages center on a shared term.
    related.forEach(({ row, anchor }, i) => {
      if (!scores.has(row.start)) scores.set(row.start, {
        item: { row, exact: -1, anchor, semantic: true }, rank: 0,
      })
      scores.get(row.start).rank += 1 / (2 + i)
    })
    return [...scores.values()].sort((a, b) => Number(b.item.exact >= 0) - Number(a.item.exact >= 0)
      || b.rank - a.rank || a.item.row.start - b.item.row.start).map(x => x.item)
  })
}
