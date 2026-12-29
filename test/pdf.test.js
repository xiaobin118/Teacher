import test from 'node:test'
import assert from 'node:assert/strict'
import { statSync } from 'node:fs'
import { addPdfAssets } from '../src/pdf-assets.js'
import { extractPdf } from '../web/pdf.js'

test('PDF extraction exposes only the local text reader, PDF.js and its matching worker', () => {
  const assets = new Map()
  addPdfAssets(assets)
  assert.deepEqual([...assets.keys()].sort(), ['/pdf.js', '/pdfjs/pdf.mjs', '/pdfjs/pdf.worker.mjs'])
  for (const url of assets.values()) {
    assert.equal(url.protocol, 'file:')
    assert.ok(statSync(url).isFile())
  }
})

test('empty, oversized and non-PDF selections fail before the PDF parser is loaded', async () => {
  await assert.rejects(extractPdf(new Blob()), { message: 'invalid' })
  await assert.rejects(extractPdf({ size: 16 * 1024 * 1024 + 1 }), { message: 'capacity' })
  await assert.rejects(extractPdf(new Blob(['No PDF here'])), { message: 'invalid' })
})

test('the PDF timeout also covers file reading', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const reading = extractPdf({ size: 500, arrayBuffer: () => new Promise(() => {}) })
  t.mock.timers.tick(20000)
  await assert.rejects(reading, { message: 'timeout' })
})
