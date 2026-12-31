// @ts-check
/** @import { ExperimentRequest, ExperimentDraft, ExperimentVersion, Counts } from './api-contracts.js' */

/** @param {ExperimentRequest} request */
export function experimentApi(request) {
  /** @param {string} [courseId] */
  const scope = courseId => courseId ? { courseId } : {}
  return {
    courses: () => request('dashboard', {}),
    /** @param {string} [courseId] */
    list: courseId => request('experiment_list', scope(courseId)),
    /** @param {string} experimentId */
    open: experimentId => request('experiment_open', { experimentId }),
    /** @param {ExperimentDraft} draft */
    save: ({ courseId, spec, model }) =>
      request('experiment_save', { ...scope(courseId), spec, ...(model ? { model } : {}) }),
    // Never send the learner's draft, prediction text, or the full saved experiment.
    /** @param {ExperimentVersion} current @param {Counts} counts */
    observe: ({ experimentId, revision }, { observed, predicted, variant }) =>
      request('experiment_observe', { experimentId, revision, observed, predicted, ...(variant ? { variant } : {}) }),
  }
}
