import { Worker, parentPort, workerData } from 'node:worker_threads'
import { readPages } from '../web/pdf.js'
import { fail } from './shared/errors.js'

// Spring 2026, https://cs336.stanford.edu/. Lectures 18 and 19 have no
// published handouts. Keep this list independent of changing default branches.
const raw = 'https://raw.githubusercontent.com/stanford-cs336/'
const lectures = raw + 'lectures/de53a9f979a6ee35f7d13a5e1aadee5ea1afc58e/'
const topics = [
  '概览与分词', 'PyTorch 与计算资源估算', '模型架构与超参数', '注意力变体与混合专家',
  'GPU 与 TPU', '计算内核与 Triton', '并行计算（一）', '并行计算（二）', '缩放定律（一）',
  '推理', '缩放定律（二）', '评估', '数据来源与数据集', '过滤、去重、混合与合成数据',
  '中期训练与后训练（SFT、RLHF）', '后训练与 RLVR', '多模态对齐',
]
const assignments = [
  ['基础', 'assignment1-basics/a158843b20107949f1a8d7df1b05cd33b9166712/cs336_assignment1_basics.pdf'],
  ['系统', 'assignment2-systems/ca8bc81a59b70516f7ebb2da4808daade877c736/cs336_assignment2_systems.pdf'],
  ['缩放定律', 'assignment3-scaling/03e9372992e913061b9e78b5cfcb62ad8a87de35/cs336_assignment3_scaling.pdf'],
  ['数据', 'assignment4-data/0555bea66369872d912652debf10b115ca0688c8/cs336_assignment4_data.pdf'],
  ['对齐', 'assignment5-alignment/c2734a26308710949fe13226960a1e8cece94b7e/cs336_spring2026_assignment5_alignment.pdf'],
]

export const cs336Materials = Object.freeze([
  ...topics.map((topic, i) => {
    const n = String(i + 1).padStart(2, '0')
    const ext = [1, 2, 6, 7, 10, 12, 13, 14, 17].includes(i + 1) ? '.py' : '.pdf'
    return { title: 'CS336 · 第 ' + n + ' 讲 · ' + topic, kind: 'lecture', url: lectures + 'lecture_' + n + ext }
  }),
  ...assignments.map(([topic, path], i) => ({
    title: 'CS336 · 作业 ' + (i + 1) + ' · ' + topic, kind: 'homework', url: raw + path,
  })),
].map(Object.freeze))

// A worker puts a hard deadline on CPU-bound PDF parsing and keeps library
// diagnostics off the MCP process's stdout. No lecture code is ever evaluated.
if (parentPort && workerData?.cs336Pdf instanceof Uint8Array) {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const task = getDocument({
    data: workerData.cs336Pdf, isEvalSupported: false, enableXfa: false, useWasm: false,
    useWorkerFetch: false, disableAutoFetch: true, disableRange: true, disableStream: true,
    disableFontFace: true, verbosity: 0,
  })
  try {
    parentPort.postMessage(await readPages(await task.promise, true, true))
  } finally {
    await task.destroy()
  }
}

async function parsePdf(data, signal) {
  const worker = new Worker(new URL(import.meta.url), {
    workerData: { cs336Pdf: data }, transferList: [data.buffer], execArgv: [], stdout: true, stderr: true,
  })
  worker.stdout.resume()
  worker.stderr.resume()
  let abort
  try {
    return await new Promise((resolve, reject) => {
      abort = () => reject(signal.reason)
      signal.addEventListener('abort', abort, { once: true })
      worker.once('message', resolve)
      worker.once('error', reject)
      worker.once('exit', () => reject(new Error('unsupported')))
    })
  } finally {
    signal.removeEventListener('abort', abort)
    await worker.terminate()
  }
}

export async function readMaterial(item, signal) {
  const url = item?.url
  if (!cs336Materials.some(entry => entry.url === url)) fail('invalid')
  const timeout = AbortSignal.timeout(20000)
  const deadline = signal ? AbortSignal.any([signal, timeout]) : timeout
  deadline.throwIfAborted()
  const response = await fetch(url, { signal: deadline, redirect: 'error' })
  if (response.status !== 200 || !response.body) {
    await response.body?.cancel()
    fail('unavailable')
  }
  const maxBytes = 8 * 1024 * 1024
  if (Number(response.headers.get('content-length')) > maxBytes) {
    await response.body.cancel()
    fail('capacity')
  }
  const chunks = []
  let bytes = 0
  for await (const chunk of response.body) {
    bytes += chunk.byteLength
    if (bytes > maxBytes) fail('capacity')
    chunks.push(chunk)
  }
  deadline.throwIfAborted()
  const data = Buffer.concat(chunks, bytes)
  if (url.endsWith('.pdf')) {
    if (data.toString('ascii', 0, 5) !== '%PDF-') fail('unsupported')
    return parsePdf(new Uint8Array(data), deadline)
  }
  const text = new TextDecoder('utf-8', { fatal: true }).decode(data)
  if (!/^def \w+\(/m.test(text) || text.includes('\0')) fail('unsupported')
  return text
}
