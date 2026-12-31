const statuses = {
  same: '原文没变', shifted: '行号偏移，原文没变', changed: '内容变化或定位不确定，需核对', whole: '引用整份资料，需核对',
}

function lines(start, end) {
  if (start == null || end == null) return ''
  return '第 ' + (start === end ? start : start + '–' + end) + ' 行'
}

function reference(ref, node) {
  const row = node('div', '', 'lib-compare-ref')
  row.dataset.refStatus = ref.status
  const name = ref.kind === 'route' ? ['学习路线', ref.unitId, ref.title].filter(Boolean).join(' · ') : '续学检查点'
  row.append(node('span', name), node('strong', statuses[ref.status]))
  const old = lines(ref.oldStart, ref.oldEnd), next = lines(ref.startLine, ref.endLine)
  if (old) row.append(node('small', old + (next === old ? '' : ' → ' + (next || '无法定位'))))
  return row
}

function difference(change, node) {
  const row = node('div', '', 'lib-change')
  function side(sign, start, count, text) {
    const part = node('div')
    if (count) {
      part.append(node('strong', sign + ' ' + lines(start, start + count - 1)), node('pre', text || '（空行）'))
    }
    row.append(part)
  }
  side('−', change.oldStart, change.oldCount, change.before)
  side('＋', change.newStart, change.newCount, change.after)
  return row
}

// The pair is independent of both the reading version and the course pin.
export function mountComparison(anchor, { item, digest, expanded, call, node, version }) {
  if (item.legacy || item.kind === 'note' || item.versions.length < 2) return
  const panel = node('details')
  panel.id = 'lib-compare'
  panel.innerHTML = `
    <summary>版本对比 <small>只读，不更改课程关联或引用</small></summary>
    <div class="lib-row">
      <label>对照版<select id="lib-compare-from"></select></label>
      <label>目标版<select id="lib-compare-to"></select></label>
    </div>
    <div id="lib-compare-status" role="status"></div>
    <div id="lib-compare-result" hidden>
      <strong id="lib-compare-stats"></strong>
      <small id="lib-compare-note"></small>
      <div class="lib-compare-scroll" tabindex="0" aria-label="课程引用与正文变化">
        <div id="lib-compare-refs"></div>
        <div id="lib-compare-changes"></div>
      </div>
    </div>`
  anchor.after(panel)
  const get = id => panel.querySelector('#lib-compare-' + id)
  const from = get('from'), to = get('to'), result = get('result'), status = get('status')
  for (const entry of item.versions) {
    const name = version(item, entry.digest)
    from.add(new Option(name, entry.digest))
    to.add(new Option(name, entry.digest))
  }
  let ticket = 0, courseId
  async function compare() {
    const current = ++ticket
    result.hidden = true
    status.replaceChildren()
    if (!panel.open) return
    status.textContent = '正在对比…'
    const active = () => panel.isConnected && panel.open && ticket === current
    try {
      const data = await call('library_compare', {
        id: item.id, fromDigest: from.value, toDigest: to.value, ...(courseId && { courseId }),
      })
      if (!active()) return
      get('stats').textContent = data.beforeLines + ' 行 → ' + data.afterLines + ' 行 · 新增 ' + data.added + ' 行 · 删除 ' + data.removed + ' 行'
      get('note').textContent = (data.truncated ? '部分差异已折叠或按整段估算，请核对原文。' : '') +
        (data.changes.length ? '每段仅预览前 240 个字符。' : '')
      const refs = get('refs'), changes = get('changes')
      refs.replaceChildren()
      if (courseId) {
        refs.append(node('small', data.references.length ? '本课程引用对照版的位置' : '这门课程没有引用对照版的路线单元或检查点。'))
        for (const ref of data.references) refs.append(reference(ref, node))
      }
      changes.replaceChildren(...data.changes.map(change => difference(change, node)))
      if (!data.changes.length && !data.truncated) changes.append(node('small', '正文行没有变化。'))
      status.textContent = ''
      result.hidden = false
      panel.querySelector('.lib-compare-scroll').scrollTop = 0
    } catch {
      if (!active()) return
      const retry = node('button', '重试', 'plain')
      retry.onclick = compare
      status.replaceChildren('暂时无法对比，请重试或刷新资料。', retry)
    }
  }
  function pair(left, right) {
    from.value = left
    to.value = right
    from.onchange = () => pair(from.value, from.value === right ? left : right)
    to.onchange = () => pair(to.value === left ? right : left, to.value)
    compare()
  }
  panel.ontoggle = compare
  return pinned => {
    courseId = pinned?.courseId
    const [latest, previous] = item.versions
    // A route may still cite an older edition after a manual pin change.
    const old = expanded && digest !== latest.digest ? digest : pinned?.digest ?? digest
    pair(old === latest.digest ? previous.digest : old, latest.digest)
    if (expanded) {
      expanded = false
      panel.open = true
    }
  }
}
