import assert from 'node:assert/strict'
import { crc32, deflateRawSync } from 'node:zlib'
import { chromium } from 'playwright-core'
import { startWorkspace } from '../src/web.js'
import { compileTextbook } from '../src/core/textbook.js'

// Small synthetic ZIPs with mixed stored and deflated entries.
function deck({ target = 'slides/slide2.xml', first = '方差', size, count = 2 } = {}) {
  const slide = text => '<p:sld xmlns:p="urn:p" xmlns:a="urn:a"><a:p><a:r><a:t>' +
    text + '</a:t></a:r><a:r><a:t> &amp; 示例</a:t></a:r></a:p><a:p><a:r><a:t>1. 测试</a:t></a:r></a:p></p:sld>'
  const files = [
    ['ppt/_rels/presentation.xml.rels', '<Relationships><Relationship Id="a" Type="urn:r/slide" Target="' +
      target + '"/><Relationship Id="b" Type="urn:r/slide" Target="/ppt/slides/slide1.xml"/></Relationships>'],
    ['ppt/presentation.xml', '<presentation xmlns:r="urn:r/relationships"><sldIdLst>' +
      '<sldId id="256" r:id="a"/>'.repeat(count - 1) + '<sldId id="257" r:id="b"/></sldIdLst></presentation>'],
    ['ppt/slides/slide1.xml', slide('期望')],
    ['ppt/slides/slide2.xml', slide(first), size],
    ['ppt/notesSlides/notesSlide1.xml', slide('私密备注')],
  ]
  const parts = [], entries = []
  let offset = 0
  for (const [path, xml, declared] of files) {
    const name = Buffer.from(path), raw = Buffer.from(xml)
    const data = path.endsWith('slide2.xml') ? deflateRawSync(raw) : raw
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(raw === data ? 0 : 8, 8)
    local.writeUInt32LE(crc32(raw), 14)
    local.writeUInt32LE(data.length, 18)
    local.writeUInt32LE(declared ?? raw.length, 22)
    local.writeUInt16LE(name.length, 26)
    const entry = Buffer.alloc(46)
    entry.writeUInt32LE(0x02014b50)
    local.copy(entry, 6, 4)
    entry.writeUInt32LE(offset, 42)
    parts.push(local, name, data)
    entries.push(entry, name)
    offset += 30 + name.length + data.length
  }
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50)
  end.writeUInt16LE(files.length, 8)
  end.writeUInt16LE(files.length, 10)
  end.writeUInt32LE(Buffer.concat(entries).length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...parts, ...entries, end])
}

const channel = process.env.TEACHER_BROWSER || (process.platform === 'win32' ? 'msedge' : 'chrome')
const browser = await chromium.launch({ channel, headless: true })
const server = await startWorkspace(() => assert.fail('No course data should be read'), { env: {} })
try {
  const page = await browser.newPage()
  await page.goto(new URL('/slides.js', server.url).href)
  const parse = bytes => page.evaluate(async data => {
    const { readSlides } = await import('/slides.js')
    try { return await readSlides(new File([new Uint8Array(data)], 'test.pptx')) }
    catch (e) { return e.message }
  }, [...bytes])
  const markdown = await parse(deck())
  assert.equal(markdown, '# 第 1 页 · 方差 & 示例\n- 1. 测试\n\n# 第 2 页 · 期望 & 示例\n- 1. 测试')
  assert.equal(compileTextbook(markdown).units.length, 2)
  assert.equal(await parse(deck({ target: '../slides/slide2.xml' })), 'invalid')
  assert.equal(await parse(deck({ target: 'https://example.org/file' })), 'invalid')
  assert.equal(await parse(deck({ first: '<!DOCTYPE foo>' })), 'invalid')
  assert.equal(await parse(deck({ first: '<broken>' })), 'invalid')
  assert.equal(await parse(deck({ count: 301 })), 'capacity')
  assert.equal(await parse(deck({ size: 8 })), 'capacity')
  assert.equal(await parse(deck({ size: 3000000 })), 'capacity')
  assert.equal(await parse(deck().subarray(0, 120)), 'invalid')
  console.log('Passed local PPTX ordering, text extraction, unsafe XML/targets and decompression limits')
} finally {
  server.close()
  await browser.close()
}
