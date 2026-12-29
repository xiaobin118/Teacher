// Native parsing decodes escaped keys but silently coalesces duplicate names.
// Compare the surviving property count with the number of separators outside
// strings. Arrays have no named fields and the reviver visits the root once.
export function parseJson(text) {
  let fields = -1
  if (typeof text === 'string') {
    try {
      const value = JSON.parse(text, function (key, item) {
        if (!Array.isArray(this)) fields++
        return item
      })
      let quoted = false
      for (let i = 0; i < text.length; i++) {
        if (quoted && text[i] === '\\') i++
        else if (text[i] === '"') quoted = !quoted
        else if (!quoted && text[i] === ':') fields--
      }
      if (fields === 0) return value
    } catch {
      // Keep parser excerpts and field names out of the error channel.
    }
  }
  throw Object.assign(new Error('invalid'), { code: 'invalid' })
}
