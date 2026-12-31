// @ts-check
import { writeSync } from 'node:fs'

const publicCodes = /** @type {const} */ (['invalid', 'conflict', 'corrupt', 'capacity', 'busy', 'unavailable',
  'quota', 'stale', 'illegal', 'not_found', 'unsupported'])

/** @typedef {(typeof publicCodes)[number]} PublicCode */

/**
 * @param {unknown} value
 * @returns {value is PublicCode}
 */
function isPublicCode(value) {
  return publicCodes.some(code => code === value)
}

/**
 * @param {string} code
 * @returns {never}
 */
export function fail(code) {
  throw Object.assign(new Error(code), { code })
}

/**
 * @param {unknown} error
 * @returns {{error: PublicCode}}
 */
export function publicError(error) {
  try {
    // Do not invoke getters or serialize the exception itself.
    const code = error && typeof error === 'object' ? Object.getOwnPropertyDescriptor(error, 'code')?.value : null
    if (isPublicCode(code)) return { error: code }
  } catch {
    // A revoked proxy may reject even property inspection.
  }
  return { error: 'unavailable' }
}

/**
 * Only report registered command names and public codes. Never accept input
 * arguments, paths or message text as log fields.
 * @param {object} commands
 * @param {unknown} command
 * @param {unknown} error
 */
export function logCommandError(commands, command, error) {
  try {
    if (process.env.TEACHER_LOG !== 'error') return
    const name = typeof command === 'string' && Object.hasOwn(commands, command) ? command : 'unknown'
    const record = { level: 'error', event: 'command_failed', command: name, code: publicError(error).error }
    // Keep stdout for CLI and MCP. Handle a closed diagnostic pipe here.
    writeSync(2, JSON.stringify(record) + '\n')
  } catch {
    // A failed diagnostic must not replace the command error.
  }
}
