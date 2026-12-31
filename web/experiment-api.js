// Keep course filters, saved models and observation counts on separate wire contracts.
export function experimentApi(request) {
  const scope = courseId => courseId ? { courseId } : {}
  return {
    courses: () => request('dashboard', {}),
    list: courseId => request('experiment_list', scope(courseId)),
    open: experimentId => request('experiment_open', { experimentId }),
    save: ({ courseId, spec, model }) =>
      request('experiment_save', { ...scope(courseId), spec, ...(model ? { model } : {}) }),
    // Never send the learner's draft, prediction text, or the full saved experiment.
    observe: ({ experimentId, revision }, { observed, predicted, variant }) =>
      request('experiment_observe', { experimentId, revision, observed, predicted, ...(variant ? { variant } : {}) }),
  }
}
