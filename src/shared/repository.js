// @ts-check
import { fail } from './errors.js'

/** @typedef {{courseId: string, sessionId: string, revision?: number}} Owner */
/** @typedef {Record<string, number>} Guards */

/**
 * @template T
 * @typedef {{revision: number, value: T}} Snapshot
 */

/**
 * @template T
 * @typedef {{
 *   readResource?: (key: string) => unknown,
 *   writeResource?: (key: string, revision: number, value: T, owner?: Owner, expected?: Guards) => {revision: number}
 * }} ResourceStore
 */

/**
 * @template T
 * @typedef {{safeParse: (input: unknown) => {success: true, data: Snapshot<T>} | {success: false}}} Schema
 */

/**
 * @template T
 * @typedef {(next: T, owner?: Owner, expected?: Guards) => number} Save
 */

/**
 * @template T
 * @overload
 * @param {ResourceStore<T>} store
 * @param {string} key
 * @param {Schema<T>} schema
 * @param {NoInfer<T>} initial
 * @returns {Snapshot<T> & {save: Save<T>}}
 */
/**
 * @template T
 * @overload
 * @param {ResourceStore<T>} store
 * @param {string} key
 * @param {Schema<T>} schema
 * @returns {Snapshot<T | undefined> & {save: Save<T>}}
 */
/**
 * Open one resource at its stored revision. The schema covers the envelope
 * as well as the payload: e.g. a quiz exposure cannot postdate its bank.
 * Revision zero denotes absence only. The adapter checks the captured revision,
 * owner and optional related resources together under its write lock.
 *
 * @template T
 * @param {ResourceStore<T>} store
 * @param {string} key
 * @param {Schema<T>} schema
 * @param {NoInfer<T>} [initial]
 */
export function openRepository(store, key, schema, initial) {
  if (!store.readResource) return fail('unsupported')
  const raw = store.readResource(key)
  const snapshot = raw === null ? { revision: 0, value: initial } : decode(raw, 'corrupt')
  const { revision, value } = snapshot

  /**
   * @param {unknown} input
   * @param {'corrupt' | 'invalid'} code
   * @returns {Snapshot<T>}
   */
  function decode(input, code) {
    const parsed = schema.safeParse(input)
    if (!parsed.success || !Number.isSafeInteger(parsed.data.revision) || parsed.data.revision < 1) {
      return fail(code)
    }
    return parsed.data
  }

  /**
   * @param {T} next
   * @param {Owner} [owner]
   * @param {Guards} [expected]
   */
  function save(next, owner, expected) {
    if (!store.writeResource) return fail('unsupported')
    if (revision === Number.MAX_SAFE_INTEGER) return fail('capacity')
    const checked = decode({ revision: revision + 1, value: next }, 'invalid')
    return store.writeResource(key, revision, checked.value, owner, expected).revision
  }

  return { revision, value, save }
}
