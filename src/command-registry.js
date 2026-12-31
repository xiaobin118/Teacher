// @ts-check
import { fail } from './shared/errors.js'

/**
 * @template T
 * @typedef {{safeParse(input: unknown): {success: true, data: T} | {success: false}}} Schema
 */

/**
 * @typedef {Record<string, Schema<unknown>>} Schemas
 * @typedef {import('./shared/repository.js').ResourceStore<unknown>} Store
 * @typedef {{store: Store, now: () => number, newId: () => string, run: (command: string, input: unknown) => Promise<unknown>}} Context
 * @typedef {(context: Context, command: string, input: unknown) => unknown} Handler
 * @typedef {readonly [Schemas, Handler]} Group
 */

// Resource services are also direct entry points. They validate their own input.
/**
 * @param {Schemas} schemas
 * @param {(store: Store, command: string, input: unknown, now: () => number) => unknown} handle
 * @returns {Group}
 */
export function resource(schemas, handle) {
  return [schemas, ({ store, now }, command, input) => {
    if (!store.readResource) fail('unsupported')
    return handle(store, command, input, now)
  }]
}

/**
 * @template T
 * @param {Record<string, Schema<T>>} schemas
 * @param {(context: Context, command: string, args: T) => unknown} handle
 * @returns {Group}
 */
export function validated(schemas, handle) {
  return [schemas, (context, command, input) => {
    const schema = schemas[command]
    if (!schema) return fail('invalid')
    const result = schema.safeParse(input)
    if (!result.success) return fail('invalid')
    return handle(context, command, result.data)
  }]
}

// Build the public schemas and the dispatch table together, once at startup.
/** @param {readonly Group[]} groups */
export function register(groups) {
  /** @type {Schemas} */
  const commands = {}
  /** @type {Map<string, Handler>} */
  const handlers = new Map()
  for (const [schemas, handle] of groups) {
    for (const [name, schema] of Object.entries(schemas)) {
      if (handlers.has(name)) throw new Error('Duplicate command: ' + name)
      handlers.set(name, handle)
      Object.defineProperty(commands, name, { value: schema, enumerable: true })
    }
  }
  /** @type {Handler} */
  const dispatch = (context, command, input) => {
    const handle = handlers.get(command)
    if (!handle) return fail('invalid')
    return handle(context, command, input)
  }
  return { commands: Object.freeze(commands), dispatch }
}
