const reviewReasons = {
  refresh: '独立首答有误，建议现在回顾，至少隔一天再独立尝试新题。',
  scheduled: '独立答对后已安排复习。提前答对不会延长当前间隔。',
  due: '已到复习时间。请换一道新题，先独立回想。',
  assisted: '这次使用了帮助，尚需独立验证。',
  unverified: '作答方式不明，暂不安排复习。',
  retry: '重做或已见过的题不能用于延长复习间隔。',
}
const phases = { suspected: '待辨析', repeated: '重复出现', needs_verification: '待定向验证',
  improving: '已有改善迹象', needs_reassessment: '需要重新评估' }

function sameSource(a, b) {
  return a && b && a.courseId === b.courseId && a.quizId === b.quizId &&
    a.number === b.number && a.timestamp === b.timestamp
}

export function showBasis(panel, data, { el, time, excluded, localTime }) {
  const { basis, independent, review, model, referenceReview, misconceptions = [] } = data
  function trace(source) {
    const node = el('small')
    const { courseId, quizId, number, timestamp } = source
    const parts = [courseId && '课程 ' + courseId, quizId && '题集 ' + quizId, number && '第 ' + number + ' 题']
    const labels = parts.filter(Boolean).join(' · ')
    if (labels) node.append(labels + ' · ')
    node.append(time(timestamp))
    return node
  }

  const limits = []
  if (!independent.total) limits.push('目前还无法判断能否独立完成。')
  else if (independent.total === 1) limits.push('仅有 1 次独立首答，尚不足以判断能否稳定掌握。')
  if (basis?.stale) limits.push('最近一次独立首答已超过 30 天，建议换一道新题复核。')
  if (limits.length) panel.append(el('p', limits.join(''), 'memory-limit'))

  if (review) {
    const reason = el('div', '', 'memory-review')
    const gap = review.intervalDays > 0 ? ' · 当前间隔 ' + review.intervalDays + ' 天' : ''
    reason.append(el('strong', '复习依据' + gap), el('p', reviewReasons[review.status]))
    const source = basis ? basis.review : review
    if (source) {
      const row = trace(source)
      row.dataset.basis = 'review'
      reason.append(row)
    }
    if (basis?.review && review.dueAt != null && !sameSource(basis.review, basis.latest)) {
      const why = !basis.latest || basis.review.timestamp > basis.latest.timestamp
        ? '复习计划可依据独立作答安排，即使该题未满足题族、复测间隔或迁移关系等统计条件。'
        : '复习依据与最近独立首答不同。同一题集只排一次，提前答对不会推迟原定复习时间。'
      reason.append(el('small', why))
    }
    panel.append(reason)
  }

  const details = el('details', '', 'memory-basis')
  const summary = el('summary', '判断依据与局限')
  if (misconceptions.length) summary.append(el('small', '可能误区 ' + misconceptions.length + ' 项'))
  details.append(summary)
  // A single attempt can be both the latest check and the delayed test.
  const groups = []
  function add(key, label, source) {
    if (!source) return
    let group = groups.find(entry => sameSource(entry.source, source))
    if (!group) {
      const row = el('div', '', 'memory-evidence')
      row.dataset.basis = key
      const title = el('strong', label)
      row.append(title, trace(source))
      details.append(row)
      group = { source, title }
      groups.push(group)
    } else {
      const tag = el('span', label)
      tag.dataset.basis = key
      group.title.append(' · ', tag)
    }
  }
  add('latest', '最近独立首答', basis?.latest)
  add('retention', '延迟复测', basis?.retention)
  add('prior', '此前独立答对', basis?.prior)
  add('model', '最近 BKT 观测', basis?.model)

  const skipped = Object.entries(basis?.excluded ?? {}).filter(([, count]) => count > 0)
  if (skipped.length) {
    const text = skipped.map(([key, count]) => (Object.hasOwn(excluded, key) ? excluded[key] : '信息不足') + ' ' + count + ' 次')
    const row = el('p', '未计入独立首答 · ' + text.join('，'))
    row.dataset.basis = 'excluded'
    details.append(row)
  }
  details.append(el('p', '首答统计要求新题、独立完成且有题族标记。延迟复测还需间隔至少 7 天，跨知识点迁移需有可核对的先修关系。'))
  if (model) {
    const estimate = model.evidenceStatus === 'estimated'
      ? (100 * model.masteryEstimate).toFixed(1) + '%' : '证据不足'
    details.append(el('p', 'BKT 估计 · ' + estimate + '（未校准，仅供参考） · 独立观测 ' + model.independentEvidenceCount + ' 次'))
    details.append(el('p', '模型按独立作答更新，不要求满足复测或迁移的统计条件。估计值不能证明已经掌握。'))
  }
  if (referenceReview) {
    const next = referenceReview.nextReviewAt
    details.append(el('small', '原版复习参考 · ' + (next == null ? '先做独立检查' : localTime.format(next)) + '，实际安排以上方复习计划为准。'))
  }
  if (misconceptions.length) {
    details.append(el('p', '可能误区来自近 30 天内标有误区的错误选项。同一题族最多计一次支持。只有针对该误区独立答对其他新题，才计入反证。'))
  }
  for (const row of misconceptions) {
    const item = el('details', '', 'memory-hypothesis')
    item.dataset.basis = 'misconception'
    item.append(el('summary', '可能误区 · ' + row.misconceptionId + ' · ' + phases[row.state] +
      ' · 支持 ' + row.supportingEvidenceCount + ' 次，反证 ' + row.counterevidenceCount + ' 次'))
    for (const [key, label] of [['support', '最近支持'], ['counter', '最近反证'], ['failure', '最近定向验证有误']]) {
      const source = row.basis?.[key]
      if (!source) continue
      const line = trace(source)
      line.dataset.basis = key
      line.prepend(label + ' · ')
      item.append(line)
    }
    item.append(el('p', '误选只能提供线索。定向验证答错也可能有其他原因，需结合解题思路核对。'))
    details.append(item)
  }
  panel.append(details)
}
