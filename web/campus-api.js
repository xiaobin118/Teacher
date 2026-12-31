// @ts-check
/** @import { CampusOptions, CurriculumChange, Edition, LinkChange } from './api-contracts.js' */

/** @param {unknown} error */
export function issue(error) {
  if (!error || typeof error !== 'object') return error
  return ('code' in error ? error.code : null) ?? ('message' in error ? error.message : null) ?? error
}

// A draft has no owner yet. Once start succeeds, retries use that same course.
/** @param {CampusOptions} options */
export function campusApi({ call, courseId, sessionId, newCourseId, onCreated }) {
  function owner() {
    if (!courseId || !sessionId) throw Error('invalid')
    return { courseId, sessionId }
  }
  /** @param {Edition} input */
  const preview = input => call('curriculum_preview', { ...input, ...owner() })
  return {
    get courseId() { return courseId },
    get sessionId() { return sessionId },
    open: () => call('curriculum_open', owner()),
    /** @param {string} unitId @param {number} [offset] */
    unit: (unitId, offset) => call('curriculum_unit', { ...owner(), unitId, offset }),
    /** @param {number} revision @param {CurriculumChange} change */
    update: (revision, change) => call('curriculum_update', { ...change, revision, ...owner() }),
    /** @param {number} revision @param {string} unitId @param {LinkChange} change */
    link: (revision, unitId, change) => call('curriculum_link', { ...change, revision, unitId, ...owner() }),
    /** @param {string} url */
    fetchSite: url => call('site_fetch', { url }),
    preview,
    /** @param {Edition} input */
    draft: input => courseId ? preview(input) : call('curriculum_draft', input),
    /** @param {Edition} input @param {string} [token] */
    async apply(input, token) {
      if (!courseId) {
        const created = await call('start', { goal: input.title, courseId: newCourseId() })
        courseId = created.courseId
        sessionId = created.sessionId
        onCreated(created)
      }
      // Only a preview scoped to the real course can authorize the import.
      token ??= (await preview(input)).token
      return call('curriculum_apply', { ...input, token, reviewed: true, ...owner() })
    },
  }
}
