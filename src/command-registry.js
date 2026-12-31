import { fail } from './shared/contracts.js'

// Resource services are also direct entry points. They validate their own input.
export function resource(schemas, handle) {
  return [schemas, ({ store, now }, command, input) => {
    if (!store.readResource) fail('unsupported')
    return handle(store, command, input, now)
  }]
}

export function validated(schemas, handle) {
  return [schemas, (context, command, input) => {
    const result = schemas[command].safeParse(input)
    if (!result.success) fail('invalid')
    return handle(context, command, result.data)
  }]
}

// Build the public schemas and the dispatch table together, once at startup.
export function register(groups) {
  const commands = {}
  const handlers = new Map()
  for (const [schemas, handle] of groups) {
    for (const [name, schema] of Object.entries(schemas)) {
      if (handlers.has(name)) throw new Error('Duplicate command: ' + name)
      handlers.set(name, handle)
      Object.defineProperty(commands, name, { value: schema, enumerable: true })
    }
  }
  function dispatch(context, command, input) {
    const handle = handlers.get(command)
    if (!handle) fail('invalid')
    return handle(context, command, input)
  }
  return { commands: Object.freeze(commands), dispatch }
}
