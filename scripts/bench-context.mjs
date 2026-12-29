import assert from 'node:assert/strict'
import { getEncoding } from 'js-tiktoken'
import { indexText, retrieve } from '../src/core/retrieval.js'
import { hash } from '../src/source-service.js'

// Synthetic, reproducible, no network or learner files. Include the metadata
// returned by the tool instead of counting just the matched words.
const probes = [
  ['TLB miss', 'A TLB miss does not by itself imply a page fault.'],
  ['梯度累积', '梯度累积允许多个小批次共同贡献一次参数更新。'],
  ['causal attention', 'Mask future keys before softmax for causal attention.'],
  ['标记合并', '训练分词器时，标记合并依据相邻对的频次。'],
]
const title = 'Systems and models'
const content = Array.from({ length: 80 }, (_, i) => {
  const lesson = i % 20 === 12 ? probes[Math.floor(i / 20)][1] : 'Read the chart and compare predictions.'
  return '# Unit ' + (i + 1) + '\n' + lesson + '\n' +
    Array.from({ length: 10 }, (_, j) => 'Case ' + i + '.' + j + ' · 先独立推导，再核对这一节的前提和结果。').join('\n')
}).join('\n\n')
const digest = hash(content)
const index = indexText(content)
const responses = probes.map(([query, expected]) => {
  const hits = retrieve(content, index, query)
  assert.ok(hits[0]?.text.includes(expected), 'Missing expected top hit for ' + query)
  for (const hit of hits) assert.equal(hit.text, content.slice(hit.start, hit.end))
  return { title, digest, hits }
})
assert.equal(retrieve(content, index, 'nonexistentterm').length, 0)
for (const name of ['cl100k_base', 'o200k_base']) {
  const codec = getEncoding(name)
  const count = value => codec.encode(JSON.stringify(value)).length
  const full = count({ title, digest, content })
  const results = responses.map(count)
  assert.ok(results.every(n => n < full))
  console.log(JSON.stringify({ tokenizer: name, full, results, topHits: responses.length }))
}
