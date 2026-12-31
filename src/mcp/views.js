// Keep private origin paths, timestamps and unrelated course bindings local.
function libraryItem(item, scope) {
  const { id, title, kind, author, legacy, versions, links } = item
  return { id, title, kind, author, legacy,
    versions: versions.map(({ digest }) => ({ digest })),
    links: links.filter(link => !scope || link.courseId === scope).map(({ courseId, digest }) => ({ courseId, digest })) }
}

function libraryHits(hits) {
  return hits.map(({ id, title, digest, text, start, end, line, semantic }) =>
    ({ id, title, digest, text, start, end, line, semantic }))
}

function researchRow({ topic, status, hits, candidates, canSearch, picks, total, bankRevision }) {
  return { topic, status, hits: libraryHits(hits), canSearch, ...(picks && { total, bankRevision,
    picks: picks.map(({ paperId, title, reason, summary, url, seen }) => ({ paperId, title, reason, summary, url, seen })) }),
    candidates: candidates.map(({ title, url, reason, summary }) => ({ title, url, reason, summary })) }
}

export function toolView(name, result, args) {
  if (name === 'curriculum_progress') {
    return { revision: result.revision, unitId: args.unitId, completed: args.completed }
  }
  if (name === 'exam_save') return { revision: result.revision, added: result.added, ids: result.ids }
  if (name === 'research_plan') return { rows: result.rows.map(researchRow) }
  if (name === 'research_record') return { row: researchRow(result.row) }
  if (name === 'library_list') return { items: result.items.map(item => libraryItem(item, args.courseId)) }
  if (name === 'library_save' || name === 'research_collect') return { item: libraryItem(result.item), added: result.added }
  if (name === 'library_link') return { item: libraryItem(result.item, args.courseId) }
  if (name === 'library_compare') {
    // Comparison is not a second channel for reading arbitrary book excerpts.
    const { beforeLines, afterLines, added, removed, truncated, changes, references } = result
    return { beforeLines, afterLines, added, removed, truncated,
      changes: changes.map(({ oldStart, oldCount, newStart, newCount }) =>
        ({ oldStart, oldCount, newStart, newCount })),
      references: references.map(({ kind, unitId, status, oldStart, oldEnd, startLine, endLine }) =>
        ({ kind, ...(unitId && { unitId }), status, oldStart, oldEnd, startLine, endLine })) }
  }
  if (name === 'library_search') return { hits: libraryHits(result.hits) }
  if (name === 'curriculum_unit') {
    const { id, title, topic, digest, text, line, endLine, offset, nextOffset } = result
    return { id, title, topic, digest, text, line, endLine, offset, nextOffset }
  }
  if (name === 'curriculum_open') {
    const { title, sessionId, revision, track, page, total, units } = result
    return { title, sessionId, revision, track, page, total, units: units.map(({ id, title, topic, completed, reason }) =>
      ({ id, title, topic, completed, reason })) }
  }
  if (name === 'daily_plan') {
    const { items, remaining, scheduled } = result
    return { items: items.map(({ topic, courseId, kind, blockedBy }) =>
      ({ topic, courseId, kind, ...(blockedBy ? { blockedBy } : {}) })), remaining, scheduled }
  }
  if (name === 'teaching_insights') {
    const { courseId, quality, replay } = result
    return { courseId, quality: { total: quality.rows.length, flaggedCount: quality.flaggedCount,
      rows: quality.rows.slice(0, 24) }, replay }
  }
  if (name === 'topic_memory') {
    const { topic, state, independent, retention, transfer } = result
    const { model, referenceReview, misconceptions } = result
    return { topic, state, independent, retention, transfer,
      model: model && { modelVersion: model.modelVersion, calibrated: false, evidenceStatus: model.evidenceStatus,
        masteryEstimate: model.masteryEstimate, independentEvidenceCount: model.independentEvidenceCount },
      referenceReview: referenceReview && { status: referenceReview.status, stage: referenceReview.stage },
      misconceptions: misconceptions.slice(0, 8).map(({ misconceptionId, state, supportingEvidenceCount, counterevidenceCount }) =>
        ({ misconceptionId, state, supportingEvidenceCount, counterevidenceCount })),
    }
  }
  if (name === 'graph_get' || name === 'graph_save') return { revision: result.revision, nodes: result.nodes }
  return result
}
