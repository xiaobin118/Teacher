import assert from 'node:assert/strict'
import test from 'node:test'
import { loadClient } from '../node_modules/dsh-quiz-tutorial/test/learning-helpers.mjs'
import { catalog } from '../web/catalog.js'

test('the read-only course map preserves DSH 3.5.0 Chinese labels, grouping and direct dependencies', () => {
  const original = loadClient().runJson('ROADMAP_CATALOG')
  const nodes = []
  const courses = original.map(course => ({
    id: course.id,
    title: course.title[0],
    sections: course.sections.map(section => ({
      title: section.title[0],
      ids: section.nodes.map(({ id, label, prerequisites }) => {
        nodes.push({ id, label: label[0], prerequisites })
        return id
      }),
    })),
  }))
  assert.deepEqual(catalog.courses, courses)
  assert.deepEqual(catalog.nodes, nodes)
  assert.throws(() => catalog.nodes[0].prerequisites.push('local'), TypeError)
  assert.throws(() => catalog.courses[0].sections[0].ids.pop(), TypeError)
  assert.throws(() => { catalog.reasons['csapp.cache>os.tlb'] = '' }, TypeError)
})

test('Teacher editorial notes cover exactly the 109 declared edges, including 21 between courses', () => {
  const courseOf = new Map()
  for (const course of catalog.courses) {
    for (const section of course.sections) {
      for (const id of section.ids) courseOf.set(id, course.id)
    }
  }
  assert.equal(courseOf.size, 90)
  const edges = []
  let crossCourse = 0
  for (const { id, prerequisites } of catalog.nodes) {
    for (const from of prerequisites) {
      assert.ok(courseOf.has(from))
      if (courseOf.get(from) !== courseOf.get(id)) crossCourse++
      const key = from + '>' + id
      assert.match(catalog.reasons[key], /\p{Script=Han}/u, key)
      edges.push(key)
    }
  }
  assert.equal(edges.length, 109)
  assert.equal(crossCourse, 21)
  assert.deepEqual(Object.keys(catalog.reasons).sort(), edges.sort())
  assert.match(catalog.source, /DSH 3\.5\.0.*Teacher/)
})
