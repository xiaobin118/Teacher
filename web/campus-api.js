export const issue = error => error?.code ?? error?.message ?? error

// A draft has no owner yet. Once start succeeds, retries use that same course.
export function campusApi({ call, courseId, sessionId, newCourseId, onCreated }) {
  const request = (name, data) => call('curriculum_' + name, { ...data, courseId, sessionId })
  return {
    get courseId() { return courseId },
    get sessionId() { return sessionId },
    open: () => request('open'),
    unit: (unitId, offset) => request('unit', { unitId, offset }),
    update: (revision, change) => request('update', { ...change, revision }),
    link: (revision, unitId, change) => request('link', { ...change, revision, unitId }),
    fetchSite: url => call('site_fetch', { url }),
    preview: input => request('preview', input),
    draft: input => courseId ? request('preview', input) : call('curriculum_draft', input),
    async apply(input, token) {
      if (!courseId) {
        const created = await call('start', { goal: input.title, courseId: newCourseId() })
        courseId = created.courseId
        sessionId = created.sessionId
        onCreated(created)
      }
      // Only a preview scoped to the real course can authorize the import.
      token ??= (await request('preview', input)).token
      return request('apply', { ...input, token, reviewed: true })
    },
  }
}
