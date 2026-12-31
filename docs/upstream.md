# Upstream provenance

The portable implementation uses [dsh-quiz-tutorial v3.5.0](https://github.com/xiaobin118/dsh-quiz-tutorial/tree/8ffaa7d9ccfbbad7fe423325a42da79d68695408), copyright (c) 2026 karliar (xiaobin118), under the [MIT license](../NOTICE). The exact npm tarball integrity is pinned in [package-lock.json](../package-lock.json).

| Teacher files | Upstream source or reference |
| --- | --- |
| src/core/tutorial-engine.js and tutorial-lessons.js | client/src/tutorial-engine.js and tutorial-lessons.js |
| src/core/tutorial-request.js | client/src/tutorial-bridge.js and autonomy-store.js |
| src/core/validation.js | client/src/learning-core.js and history.js |
| src/core/path.js | client/src/knowledge-graph.js, knowledge-path.js and modules/quiz/host.js |
| src/core/diagnosis.js and src/quiz-service.js | client/src/diagnosis.js and history.js (selected tags and explicit verification, adapted to immutable decks) |
| src/core/item-quality.js and test/item-quality.test.js | client/src/item-quality.js and test/item-quality.test.js (immutable submitted items and recorded tag counts) |
| src/core/policy-replay.js and test/policy-replay.test.js | docs/policy-evaluation.md and test/policy-replay.test.js (simulated comparison using Teacher’s current policy, without a historical decision log) |
| src/core/adaptive-selection.js and test/adaptive-selection.test.js | client/src/adaptive-selection.js and test/learning-helpers.mjs (DSH priority and information gain, adapted to immutable decks and Teacher exposure history) |
| src/core/student-model.js and src/core/review.js | client/src/student-model.js and review-scheduler.js (default bkt-v1 and elapsed-v1) |
| src/adapters/dsh.js | index.js and client/src/tutorial-store.js |
| src/core/evidence.js and transfer.js | client/src/quiz-evidence.js (first retained event and clock cutoff, adapted to desktop batch identity) |
| scripts/dsh-test-helpers.mjs and test/dsh-*.test.js | test/learning-helpers.mjs, student-model.test.js and learning-diagnosis.test.js, client/src/history.js, quiz-evidence.js and diagnosis.js. See [evidence comparison](dsh-evidence.md) |
| test/ | test/tutorial-engine.test.js, tutorial-lessons.test.js, tutorial-bridge.test.js, learning-helpers.mjs, knowledge-graph.test.js, knowledge-path.test.js and knowledge-host.test.js |

The portable code replaces classic-script globals with ES modules, accepts explicit context, removes host commands and separates validation from IO. The desktop file format, CLI, application service and MCP entry point are maintained here. No built DSH bundle is shipped in the source tree. The released package is loaded in development tests to check parity. See the [dependency audit](dsh-audit.md) for host boundaries.
