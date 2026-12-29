import test from 'node:test'
import assert from 'node:assert/strict'
import { percent } from '../web/percent.js'

test('rare attempts and missing evidence remain distinct from exact endpoints', () => {
  assert.equal(percent(0, 0), '—')
  assert.equal(percent(0, 2001), '0%')
  assert.equal(percent(1, 2001), '<0.1%')
  assert.equal(percent(1, 3), '33.3%')
  assert.equal(percent(999, 1000), '99.9%')
  assert.equal(percent(2000, 2001), '>99.9%')
  assert.equal(percent(2001, 2001), '100%')
})
