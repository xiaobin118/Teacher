import test from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { register, validated, resource } from '../src/command-registry.js'

test('registration rejects duplicate ownership before accepting commands', () => {
  const group = validated({ open: z.strictObject({}) }, () => {})
  assert.throws(() => register([group, group]), /Duplicate command: open/)
})

test('the public schema and dispatch use the same validator exactly once', () => {
  const schema = z.strictObject({ goal: z.string().trim().transform(s => s + '!') })
  const { commands, dispatch } = register([
    validated({ start: schema }, ({ now }, name, args) => [name, args.goal, now()]),
  ])
  assert.equal(commands.start, schema)
  assert.deepEqual(dispatch({ now: () => 10 }, 'start', { goal: ' math ' }), ['start', 'math!', 10])
  for (const key of ['start', 'constructor', '__proto__', 'missing']) {
    assert.throws(() => dispatch({}, key, {}), { code: 'invalid' })
  }
})

test('resource handlers own validation and require a resource-capable store', () => {
  const schema = z.string().transform(s => s + '!')
  const { dispatch } = register([
    resource({ read: schema }, (store, name, input, now) => store.readResource(name, schema.parse(input), now())),
  ])
  assert.throws(() => dispatch({ store: {} }, 'read', 'x'), { code: 'unsupported' })
  const store = { readResource: (...args) => args }
  assert.deepEqual(dispatch({ store, now: () => 5 }, 'read', 'x'), ['read', 'x!', 5])
})
