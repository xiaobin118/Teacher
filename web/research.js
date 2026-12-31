const labels = {
  matched: '找到相关原文', partial: '仅部分匹配', missing: '未找到匹配', conflict: '资料有分歧',
  candidates: '有候选资料', unavailable: '暂未找到候选',
}

function element(tag, text, cls) {
  const node = document.createElement(tag)
  if (text) node.textContent = text
  if (cls) node.className = cls
  return node
}

export function mountResearch(root, { request, excerpt, onCollected }) {
  root.innerHTML = `
    <summary>资料查缺 <small>按知识点核对本机资料</small></summary>
    <div class="lib-row">
      <textarea id="research-topics" rows="2" maxlength="700" aria-label="待核对的知识点"
        placeholder="每行一个知识点，最多 6 个，每个不超过 100 字"></textarea>
      <button class="plain" id="research-plan">本机核对</button>
    </div>
    <small id="research-scope"></small>
    <div id="research-status" role="status"></div>
    <div id="research-rows"></div>
    <button class="plain" id="research-options" hidden>查看已有候选和联网选项（仅本机）</button>`
  const get = name => root.querySelector('#research-' + name)
  const topics = get('topics'), plan = get('plan'), options = get('options')
  const rows = get('rows'), status = get('status')
  let sources = [], key, blocked = false, generation = 0, job, busy = false

  function lock(value) {
    busy = value
    plan.disabled = blocked || value
    options.disabled = value
    for (const button of rows.querySelectorAll('[data-search-web], [data-collect]')) {
      button.disabled = value || button.hasAttribute('data-collected')
    }
  }

  // A changed scope invalidates every pending response, including a job
  // that started on the server before its identifier reached the browser.
  function reset() {
    generation++
    if (job) {
      clearTimeout(job.timer)
      request('research_cancel', { id: job.id }).catch(() => {})
      job = null
    }
    options.hidden = true
    rows.replaceChildren()
    status.textContent = ''
    lock(false)
  }
  function setScope(refs, hasNote) {
    const next = JSON.stringify(refs)
    if (key === next) return
    key = next
    sources = refs
    blocked = hasNote || refs.length > 20
    reset()
    get('scope').textContent = hasNote ? '查缺不读取笔记，请先取消勾选笔记。' :
      blocked ? '最多核对 20 份资料。' : refs.length ? '仅核对勾选的 ' + refs.length + ' 份资料。匹配结果请对照原文判断。' :
      '尚未勾选资料。可以先列出知识点，此时不会读取资料库。'
  }

  async function check(allowWeb) {
    const list = topics.value.split(/\r?\n/).map(v => v.trim()).filter(Boolean)
    if (busy || blocked) return
    if (!list.length || list.length > 6 || list.some(v => v.length > 100) || new Set(list).size !== list.length) {
      status.textContent = '请分行填写 1 至 6 个不同的知识点，每个最多 100 字。'
      return
    }
    const seq = generation
    lock(true)
    status.textContent = '正在本机核对…'
    try {
      const result = await request('research_plan', { sources, topics: list, allowWeb })
      if (seq !== generation) return
      rows.replaceChildren(...result.rows.map(row => render(row, allowWeb)))
      // A previously recorded conflict may override even a literal match.
      options.hidden = allowWeb
      status.textContent = ''
    } catch {
      if (seq === generation) status.textContent = '未能核对，请刷新资料列表并检查知识点。'
    } finally { if (seq === generation) lock(false) }
  }

  function candidate(topic, item) {
    const card = element('section', '', 'research-candidate')
    const link = element('a', item.title)
    if (URL.canParse(item.url) && new URL(item.url).protocol === 'https:') {
      link.href = item.url
      link.rel = 'noopener noreferrer'
      link.target = '_blank'
    }
    const collect = element('button', '收录摘要', 'plain')
    collect.dataset.collect = ''
    const feedback = element('small')
    feedback.setAttribute('role', 'status')
    collect.onclick = async () => {
      if (busy) return
      lock(true)
      const seq = generation
      try {
        const { added } = await request('research_collect', { sources, topic, url: item.url })
        if (seq !== generation) return
        collect.dataset.collected = ''
        collect.textContent = '已收录'
        feedback.textContent = added ? '已保存摘要和来源。' : '已有相同摘要。'
        onCollected()
      } catch {
        if (seq === generation) feedback.textContent = '收录失败，请重新核对后再试。'
      } finally { if (seq === generation) lock(false) }
    }
    const bar = element('div', '', 'lib-row')
    bar.append(collect, feedback)
    card.append(link, element('small', item.url), element('p', item.reason),
      element('p', '候选摘要 · ' + item.summary), bar)
    return card
  }

  function render(row, allowWeb) {
    const section = element('section', '', 'research-row')
    section.dataset.research = row.status
    const heading = element('div', '', 'lib-row')
    heading.append(element('strong', row.topic), element('small', labels[row.status]))
    section.append(heading)
    for (const hit of row.hits) section.append(excerpt(hit))
    if (allowWeb) {
      for (const item of row.candidates) section.append(candidate(row.topic, item))
      if (row.canSearch) searchControls(section, row.topic)
    }
    return section
  }

  function searchControls(section, topic) {
    const bar = element('div', '', 'lib-row')
    const query = element('input')
    query.maxLength = 100
    query.autocomplete = 'off'
    query.spellcheck = false
    query.placeholder = '另填公开检索词，不要输入私人信息'
    query.setAttribute('aria-label', '公开检索词')
    const start = element('button', '使用 Codex 联网检索', 'cta')
    start.dataset.searchWeb = ''
    const cancel = element('button', '停止', 'plain')
    cancel.dataset.stopResearch = ''
    const retry = element('button', '重新查询进度', 'plain')
    retry.hidden = cancel.hidden = true
    const state = element('small')
    state.setAttribute('role', 'status')
    bar.append(query, start, cancel, retry)
    section.append(bar, element('small', '仅将此处填写的公开检索词交给本机 Codex CLI 联网检索，检索词可能被改写，可能消耗额度。'), state)

    function finish(message) {
      job = null
      query.disabled = false
      cancel.hidden = retry.hidden = true
      state.textContent = message
      lock(false)
    }
    async function poll(stop = false) {
      if (!job) return
      const active = job
      const ticket = ++active.ticket
      clearTimeout(active.timer)
      retry.hidden = true
      cancel.disabled = stop
      try {
        const result = await request(stop ? 'research_cancel' : 'research_status', { id: active.id })
        if (job !== active || ticket !== active.ticket) return
        if (result.status === 'running') {
          cancel.disabled = false
          active.timer = setTimeout(poll, 1500)
        } else if (result.status === 'completed' && result.row) {
          section.replaceWith(render(result.row, true))
          finish('')
        } else finish(result.message || '未完成检索。')
      } catch {
        if (job !== active || ticket !== active.ticket) return
        cancel.disabled = retry.hidden = false
        state.textContent = '暂时无法确认进度，任务可能仍在运行。'
      }
    }
    cancel.onclick = () => poll(true)
    retry.onclick = () => poll()
    start.onclick = async () => {
      if (busy) return
      const term = query.value.trim()
      if (!term || !/^[\p{L}\p{M}\p{N} .+#()（）-]+$/u.test(term)) {
        state.textContent = '请填写简短的公开关键词，不含网址、邮箱或凭据。'
        query.focus()
        return
      }
      const seq = generation
      query.disabled = true
      lock(true)
      state.textContent = '正在联网检索…'
      try {
        const { id } = await request('research_start', { sources, topic, allowWeb: true, query: term })
        if (seq !== generation) {
          request('research_cancel', { id }).catch(() => {})
          return
        }
        job = { id, ticket: 0 }
        cancel.hidden = false
        poll()
      } catch (error) {
        if (seq === generation) finish(error.message === 'invalid' ?
          '请填写简短的公开关键词，不含网址、邮箱或凭据。' : '未能开始检索，请检查本机 Codex 服务后重试。')
      }
    }
  }

  plan.onclick = () => check(false)
  options.onclick = () => check(true)
  topics.oninput = reset
  return { setScope, dispose: reset }
}
