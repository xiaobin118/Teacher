export async function readPages(document, book, markPages = false) {
  const maxPages = book ? 1200 : 200
  const maxChars = book ? 3000000 : 250000
  if (document.numPages > maxPages) throw new Error('capacity')
  let text = ''
  let hasText = false
  for (let i = 1; i <= document.numPages; i++) {
    const page = await document.getPage(i)
    if (markPages) text += '[第 ' + i + ' 页]\n'
    const reader = page.streamTextContent().getReader()
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      for (const item of value.items) {
        if (typeof item.str !== 'string') continue
        if (!hasText && item.str.trim()) hasText = true
        text += item.str
        if (item.hasEOL) text += '\n'
        if (text.length > maxChars) throw new Error('capacity')
      }
    }
    page.cleanup()
    if (i < document.numPages) text += '\n'
  }
  if (text.length > maxChars) throw new Error('capacity')
  if (!hasText) throw new Error('empty')
  return text.trim()
}

// Parse only the selected bytes in a dedicated local worker. Owning its port
// lets the timeout terminate even a parser that cannot acknowledge destroy().
export async function extractPdf(file, book = false) {
  const maxBytes = (book ? 64 : 16) * 1024 * 1024
  if (!file?.size) throw new Error('invalid')
  if (file.size > maxBytes) throw new Error('capacity')
  let timer, port, worker, expired = false
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => {
      expired = true
      reject(new Error('timeout'))
    }, book ? 90000 : 20000)
  })
  async function parse() {
    const data = new Uint8Array(await file.arrayBuffer())
    if (data.length !== file.size || !new TextDecoder().decode(data.subarray(0, 1024)).includes('%PDF-')) {
      throw new Error('invalid')
    }
    const { getDocument, PDFWorker } = await import('/pdfjs/pdf.mjs')
    if (expired) return
    port = new Worker('/pdfjs/pdf.worker.mjs', { type: 'module' })
    worker = PDFWorker.create({ port })
    const task = getDocument({
      data, worker, isEvalSupported: false, enableXfa: false, useWasm: false,
      useWorkerFetch: false, disableAutoFetch: true, disableRange: true, disableStream: true,
      disableFontFace: true, verbosity: 0,
    })
    try {
      return await readPages(await task.promise, book)
    } finally {
      await task.destroy()
    }
  }
  try {
    return await Promise.race([parse(), deadline])
  } finally {
    clearTimeout(timer)
    worker?.destroy()
    port?.terminate()
  }
}
