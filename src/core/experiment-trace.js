// A trace is a sequence of authored snapshots. Code is display text only.
// Index zero selects the default input. Each other input has its own step count.
export function framesFor(spec, variant = 0) {
  if (variant === 0) return spec.frames
  return spec.kind === 'trace' && Number.isInteger(variant) && variant > 0
    ? spec.variants?.[variant - 1]?.frames : undefined
}

// Cross-field constraints shared by the browser importer and the local store.
export function consistentTrace(spec) {
  if (spec.variants && !spec.input) return false
  // Preserve the displayed line boundaries and order of source tokens.
  if (spec.code.some(line => /[\u0085\u2028-\u202e\u2066-\u2069]/.test(line))) return false
  const inputs = new Set()
  for (const run of [spec, ...(spec.variants ?? [])]) {
    const input = run.input?.trim()
    if (inputs.has(input)) return false
    inputs.add(input)
    for (const frame of run.frames) {
      if (!spec.code[frame.line - 1]?.trim()) return false
      const names = frame.variables.map(variable => variable.name.trim())
      if (new Set(names).size !== names.length) return false
    }
  }
  return JSON.stringify(spec).length <= 65536
}
