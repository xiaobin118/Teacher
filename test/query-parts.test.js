import test from 'node:test'
import assert from 'node:assert/strict'
import { queryParts } from '../src/core/query-parts.js'

test('separate the two retrieval targets of cross-lesson CS336 questions', () => {
  for (const [question, left, right] of [
    ['BPE 合并如何影响 KV 缓存占用？', 'BPE 合并', 'KV 缓存占用'],
    ['比较并行训练的平均损失与语言模型评估的按样本数加权。', '并行训练的平均损失', '语言模型评估的按样本数加权'],
    ['GPU 上的数据搬运与 Triton 算子融合有什么关系？', 'GPU 上的数据搬运', 'Triton 算子融合'],
    ['规模规律的训练预算和外推有什么关系？', '规模规律的训练预算', '外推'],
  ]) assert.deepEqual(queryParts(question), [left, right])
})

test('retain technical spelling, spaces and punctuation on both sides', () => {
  for (const [question, left, right] of [
    ['请比较 C++ 和 C#。', 'C++', 'C#'],
    ['KV Cache 与 FlashAttention 之间的关系是什么？', 'KV Cache', 'FlashAttention'],
    ['BPE 和 KV Cache 是什么关系？', 'BPE', 'KV Cache'],
    ['对比学习与监督学习的区别是什么？', '对比学习', '监督学习'],
    ['梯度累积和批量大小有何区别？', '梯度累积', '批量大小'],
    ['量化对 KV Cache 有什么影响？', '量化', 'KV Cache'],
    ['对比饱和度与亮度', '饱和度', '亮度'],
    ['Compare C++ with C#.', 'C++', 'C#'],
    ['Compare and contrast SGD and Adam.', 'SGD', 'Adam'],
    ['How is BPE related to KV Cache?', 'BPE', 'KV Cache'],
    ['What is the difference between Node.js and Deno?', 'Node.js', 'Deno'],
    ['How does BPE merging affect KV Cache usage?', 'BPE merging', 'KV Cache usage'],
    ['How are RAM and VRAM related?', 'RAM', 'VRAM'],
    ['How does SGD differ from AdamW?', 'SGD', 'AdamW'],
    ['Relationship between GPU memory and KV Cache', 'GPU memory', 'KV Cache'],
    ['C++ vs. Rust', 'C++', 'Rust'],
  ]) assert.deepEqual(queryParts(question), [left, right], question)
})

test('a conjunction, ambiguous list or incomplete comparison keeps the original query verbatim', () => {
  for (const question of [
    'KV 缓存保存了什么？', '量子隧穿', '如何比较两种汇总方式？', '请讲讲分词和训练。', '输入与输出',
    '比较饱和度', '求和有什么关系？', '对比学习和监督学习', '比较 X、Y 和 Z。', 'A 和 B 和 C 有什么区别？',
    '比较 A 与 A', '比较 A 与', '  Compare BPE  ', 'Compare A and B and C', 'C++ and C#',
    'Explain the KV Cache and page_fault.', 'What is the difference?', 'How does a cache work?',
    'They compare logs and inspect traces.', 'How does BPE affect memory? Compare RAM and disk.',
  ]) assert.deepEqual(queryParts(question), [question], question)
})
