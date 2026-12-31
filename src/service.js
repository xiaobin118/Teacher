import { recordCommands, runRecords } from './records-service.js'
import { insightsCommands, runInsights } from './insights-service.js'
import { routeCommands, runRoute } from './route-service.js'
import { routeContextCommands, runRouteContext } from './route-context.js'
import { examCommands, runExam } from './exam-bank.js'
import { researchCommands, runResearch } from './research-service.js'
import { comparisonCommands, runComparison } from './library-compare.js'
import { libraryCommands, runLibrary } from './library-service.js'
import { librarySearchCommands, runLibrarySearch } from './library-search.js'
import { graphCommands, runGraph } from './graph-service.js'
import { materialCommands, runMaterial } from './material-service.js'
import { sourceCommands, runSource } from './source-service.js'
import { curriculumCommands, runCurriculum } from './curriculum-service.js'
import { reasoningCommands, runReasoning } from './reasoning-service.js'
import { workspaceCommands, runWorkspace } from './workspace-service.js'
import { learningCommands, runLearning } from './learning-service.js'
import { quizCommands, runQuiz } from './quiz-service.js'
import { experimentCommands, runExperiment } from './experiment-service.js'
import { teachingCommands } from './teaching.js'
import { sessionCommands, runSession } from './session-service.js'
import { progressCommands, runProgress } from './progress-service.js'
import { register, resource, validated } from './command-registry.js'
import { logCommandError } from './shared/errors.js'

const { commands, dispatch } = register([
  resource(insightsCommands, runInsights),
  resource(routeCommands, runRoute),
  resource(routeContextCommands, runRouteContext),
  validated(examCommands, runExam),
  resource(researchCommands, runResearch),
  resource(libraryCommands, runLibrary),
  validated(comparisonCommands, runComparison),
  resource(librarySearchCommands, runLibrarySearch),
  resource(workspaceCommands, runWorkspace),
  resource(reasoningCommands, runReasoning),
  resource(curriculumCommands, runCurriculum),
  resource(sourceCommands, runSource),
  resource(materialCommands, runMaterial),
  resource(graphCommands, runGraph),
  resource(quizCommands, runQuiz),
  resource(experimentCommands, runExperiment),
  validated(learningCommands, ({ store, run, now }, command, args) => runLearning(store, command, args, run, now)),
  validated(teachingCommands, runSession),
  validated(sessionCommands, runSession),
  validated(progressCommands, runProgress),
  validated(recordCommands, runRecords),
])

export { commands }

export { publicError } from './shared/errors.js'

// No storage or clock is selected by a model. Both synchronous and asynchronous
// stores validate the transition again against the current persisted record.
export function createTeacher(store, { now = Date.now, newId = () => crypto.randomUUID() } = {}) {
  const context = { store, now, newId, run }
  async function run(command, input) {
    return dispatch(context, command, input)
  }
  // Nested service calls may recover from errors. Log only the final failure
  // of an incoming command, once, and leave its original exception intact.
  return async (command, input) => {
    try {
      return await run(command, input)
    } catch (error) {
      logCommandError(commands, command, error)
      throw error
    }
  }
}
