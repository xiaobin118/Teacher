import { parseJson } from '../src/parse-json.js'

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

function paperLink(title, url) {
  const link = element('a', title)
  if (URL.canParse(url) && new URL(url).protocol === 'https:') {
    link.href = url
    link.rel = 'noopener noreferrer'
    link.target = '_blank'
  }
  return link
}

function copyPrompt(prompt) {
  const copy = element('button', '复制题面', 'plain')
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(prompt)
      copy.textContent = '已复制题面'
    } catch { copy.textContent = '请选中题面手动复制' }
  }
  return copy
}

function mountExamBank(bank, quick, request, onChange, practiceButton) {
  quick.innerHTML = `
    <form class="route-editor" autocomplete="off">
      <label>已有题目<textarea id="exam-prompt" required rows="2" maxlength="6000" spellcheck="false"
        placeholder="粘贴完整题面，最多 6000 字。请勿填写个人信息或作答。"></textarea></label>
      <div class="lib-row">
        <input id="exam-tags" maxlength="500" placeholder="考点（可选，用逗号分隔）" aria-label="题面考点">
        <button class="plain" id="exam-add">保存题目</button>
      </div>
    </form>
    <small id="exam-quick-status" role="status">保存到本机个人真题库，各课程共用，不调用模型。</small>`
  bank.innerHTML = `
    <summary>个人真题库 <small id="exam-count">录入、导入与导出</small></summary>
    <small>收录公开试卷前，请先打开原卷核对题号和考点。请勿填写私人信息、作答或答案。</small>
    <form class="route-editor" autocomplete="off">
      <label>试卷名<input id="exam-title" required maxlength="160" placeholder="学校、课程、年份"></label>
      <label>原卷链接<input id="exam-url" required type="url" maxlength="2048" placeholder="公开 HTTPS 地址，可加 #page=2"></label>
      <label>题号<input id="exam-question" required maxlength="40" placeholder="如第 3 题 a–c"></label>
      <label>考点<input id="exam-topics" required maxlength="500" placeholder="用逗号分隔，最多 8 个"></label>
      <label>考查内容<textarea id="exam-summary" rows="2" required maxlength="300" placeholder="简述关键条件和推理要求，最多 300 字"></textarea></label>
      <div class="lib-row">
        <button class="cta" id="exam-save">核对并入库</button>
        <button class="plain" type="reset">清空表单</button>
      </div>
    </form>
    <div class="lib-row">
      <input type="file" id="exam-file" accept=".json,application/json" aria-label="选择真题 JSON 文件">
      <button class="plain" id="exam-import">导入 JSON</button>
      <button class="plain" id="exam-refresh">刷新题库</button>
    </div>
    <small>每份 JSON 数组 1–100 条。试卷条目含 title、url、question、topics（考点数组）、summary。自备题含 prompt，可加 topics。同卷同题号不会覆盖。题库上限 500 条。导出包含自备题原文，请妥善保管。</small>
    <div class="lib-row" id="exam-downloads"></div>
    <small role="status" id="exam-status"></small>
    <div id="exam-items"></div>`
  const get = name => bank.querySelector('#exam-' + name)
  const form = bank.querySelector('form'), file = get('file')
  const paste = quick.querySelector('form')
  let revision, busy = false
  const saved = quick.querySelector('[role=status]')
  let draft = 0
  function clearSaved() {
    draft++
    saved.textContent = '保存到本机个人真题库，各课程共用，不调用模型。'
  }
  paste.oninput = clearSaved

  function render({ items }) {
    get('count').textContent = items.length + ' / 500 条'
    get('items').replaceChildren(...items.map(({ title, url, question, topics, summary, prompt }) => {
      const entry = element('section', '', 'research-candidate')
      const name = prompt ? prompt.slice(0, 60) : title + ' · ' + question
      const remove = element('button', '移除', 'plain')
      remove.onclick = () => {
        if (confirm('从个人真题库移除「' + name + '」？')) {
          update('exam_remove', prompt ? { prompt } : { url, question })
        }
      }
      const heading = element('div', '', 'lib-row')
      if (prompt) heading.append(element('strong', '自备题'), copyPrompt(prompt))
      else heading.append(paperLink(name, url))
      heading.append(remove)
      entry.append(heading, element('small', topics.join('、')), element('p', prompt || summary))
      if (url) entry.append(element('small', url))
      return entry
    }))
    const downloads = get('downloads')
    downloads.replaceChildren()
    for (let i = 0; i < items.length; i += 100) {
      const part = items.slice(i, i + 100)
      const range = (i + 1) + '–' + (i + part.length)
      const save = element('button', '导出 JSON · ' + range, 'plain')
      save.onclick = () => {
        const link = element('a')
        link.href = URL.createObjectURL(new Blob([JSON.stringify(part, null, 2)], { type: 'application/json' }))
        link.download = 'teacher-exams-' + range + '.json'
        try { link.click() } finally { setTimeout(() => URL.revokeObjectURL(link.href), 1000) }
      }
      downloads.append(save)
    }
  }

  function lock(value) {
    busy = value
    for (const root of [bank, quick]) {
      for (const node of root.querySelectorAll('button, input, textarea')) node.disabled = value
    }
  }
  async function update(command, data = {}, direct = false) {
    if (busy) return
    lock(true)
    const status = direct ? saved : get('status')
    const version = draft
    status.textContent = '正在处理…'
    try {
      if (command === 'exam_list' || revision === undefined) {
        const snapshot = await request('exam_list', {})
        revision = snapshot.revision
        render(snapshot)
      }
      if (command === 'exam_list') {
        status.textContent = ''
        return
      }
      const importing = command === 'exam_save' && !data.items
      if (importing) {
        const selected = file.files[0]
        if (!selected || selected.size > 4000000) throw Error('file')
        const items = parseJson(await selected.text())
        if (!Array.isArray(items) || !items.length || items.length > 100) throw Error('file')
        data = { items }
      }
      const snapshot = await request(command, { revision, ...data })
      const changed = snapshot.revision !== revision
      revision = snapshot.revision
      render(snapshot)
      if (importing) file.value = ''
      else if (command === 'exam_save') (direct ? paste : form).reset()
      status.textContent = !changed ? '题库中已有相同条目。' : command === 'exam_save' ? '已保存到个人真题库。' : '已移除。'
      if (direct && version === draft) {
        const practice = practiceButton({ paperId: snapshot.ids[0] })
        if (practice) status.append(practice)
      } else if (direct || command === 'exam_remove') clearSaved()
      if (changed && bank.isConnected) onChange()
    } catch (error) {
      const messages = {
        invalid: direct ? '请检查题面和考点。考点最多 8 个，每个最多 60 字。' : '请检查试卷名、公开链接、题号、考点和考查内容，或核对 JSON 字段与格式。',
        conflict: '题库已更新或同卷同题号的内容不同。请刷新题库并核对后重试。',
        file: '请选择不超过 4 MB 的 JSON 文件，每份含 1–100 条的数组。',
        capacity: '题库容量不足，请先导出并移除不需要的条目。',
      }
      status.textContent = messages[error.message] ?? '操作未确认，请刷新题库核对后重试。'
    } finally {
      lock(false)
    }
  }
  bank.ontoggle = () => { if (bank.open) update('exam_list') }
  get('refresh').onclick = () => update('exam_list')
  get('import').onclick = () => update('exam_save')
  const tags = text => text.split(/[,，、]/).map(s => s.trim()).filter(Boolean)
  paste.onsubmit = event => {
    event.preventDefault()
    const prompt = quick.querySelector('#exam-prompt').value.trim()
    const topics = tags(quick.querySelector('#exam-tags').value)
    update('exam_save', { items: [{ prompt, ...(topics.length && { topics }) }] }, true)
  }
  form.onsubmit = event => {
    event.preventDefault()
    const value = name => get(name).value.trim()
    const topics = tags(value('topics'))
    const summary = value('summary').replace(/[\r\n\t]+/g, ' ')
    update('exam_save', { items: [{ title: value('title'), url: value('url'), question: value('question'), topics, summary }] })
  }
  function prefill(topic, item) {
    if (busy) return
    if ([...form.querySelectorAll('input, textarea')].some(input => input.value) && !confirm('用此候选替换尚未保存的真题草稿？')) return
    bank.open = true
    get('title').value = item.title
    get('url').value = item.url
    get('question').value = ''
    get('topics').value = topic
    get('summary').value = item.summary
    get('question').focus()
    form.scrollIntoView({ block: 'nearest' })
  }
  return { prefill, clearSaved }
}

export function mountResearch(root, { request, excerpt, onCollected, practiceButton }) {
  root.innerHTML = `
    <summary>资料查缺 <small>核对本机资料或找考试题</small></summary>
    <div class="lib-row">
      <select id="research-purpose" aria-label="查找目标">
        <option value="reading">查知识点</option>
        <option value="exam">找考试题</option>
      </select>
      <textarea id="research-topics" rows="2" maxlength="700" aria-label="待核对的知识点"
        placeholder="每行一个知识点，最多 6 个，每个不超过 100 字"></textarea>
      <button class="plain" id="research-plan">本机核对</button>
    </div>
    <small id="research-scope"></small>
    <div id="research-status" role="status"></div>
    <div id="research-quick" hidden></div>
    <details id="research-bank" hidden></details>
    <div id="research-rows"></div>
    <button class="plain" id="research-options" hidden>查看已有候选和联网选项（仅本机）</button>`
  const get = name => root.querySelector('#research-' + name)
  const topics = get('topics'), plan = get('plan'), options = get('options')
  const purpose = get('purpose')
  const exam = () => purpose.value === 'exam'
  const scope = () => exam() ? { sources, purpose: 'exam' } : { sources }
  const rows = get('rows'), status = get('status')
  let sources = [], key, blocked = false, generation = 0, job, busy = false, courseId
  const planScope = () => exam() ? { ...scope(), personal: true, ...(courseId && { courseId }) } : scope()
  const bank = get('bank'), quick = get('quick')
  const practice = item => courseId && practiceButton?.(item)
  const { prefill, clearSaved } = mountExamBank(bank, quick, request, () => {
    if (exam() && rows.childElementCount) check(true)
  }, practice)

  function lock(value) {
    busy = value
    plan.disabled = blocked || value
    options.disabled = value
    for (const button of rows.querySelectorAll('[data-search-web], [data-collect], [data-search-direct]')) {
      button.disabled = value || button.hasAttribute('data-collected')
    }
  }

  // A changed scope invalidates every pending response, including a job
  // that started on the server before its identifier reached the browser.
  function reset() {
    generation++
    clearSaved()
    if (job) {
      clearTimeout(job.timer)
      request('research_cancel', { id: job.id }).catch(() => {})
      job = null
    }
    options.hidden = true
    rows.replaceChildren()
    status.textContent = exam() ? '先查本地真题索引、已选资料和已有候选，不联网、不调用模型。' : ''
    lock(false)
  }
  function setScope(refs, hasNote, course) {
    const next = JSON.stringify([refs, hasNote, course])
    courseId = course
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
      const result = await request('research_plan', { ...planScope(), topics: list, allowWeb })
      if (seq !== generation) return
      rows.replaceChildren(...result.rows.map(row => render(row, allowWeb)))
      // A previously recorded conflict may override even a literal match.
      options.hidden = allowWeb
      status.textContent = ''
    } catch {
      if (seq === generation) status.textContent = '未能核对，请刷新资料列表并检查知识点。'
    } finally { if (seq === generation) lock(false) }
  }

  function candidate(topic, item, pick = false) {
    const card = element('section', '', 'research-candidate')
    if (pick && item.seen) card.append(element('small', '本课已布置'))
    if (pick && item.prompt) {
      card.append(element('strong', item.title), element('small', item.reason), element('p', item.prompt), copyPrompt(item.prompt))
      const button = practice(item)
      if (button) card.append(button)
      return card
    }
    const link = paperLink(item.title, item.url)
    card.append(link, element('small', item.url), element('p', item.reason),
      element('p', (pick ? '考查内容 · ' : '候选摘要 · ') + item.summary))
    if (pick) return card
    const collect = element('button', '收录摘要', 'plain')
    collect.dataset.collect = ''
    const feedback = element('small')
    feedback.setAttribute('role', 'status')
    collect.onclick = async () => {
      if (busy) return
      lock(true)
      const seq = generation
      try {
        const { added } = await request('research_collect', { ...scope(), topic, url: item.url })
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
    if (exam()) {
      const add = element('button', '填入个人真题库', 'plain')
      add.dataset.examFill = ''
      add.onclick = () => prefill(topic, item)
      bar.append(add)
    }
    bar.append(collect, feedback)
    card.append(bar)
    return card
  }

  function render(row, allowWeb) {
    const section = element('section', '', 'research-row')
    section.dataset.research = row.status
    const heading = element('div', '', 'lib-row')
    const label = exam() && ['matched', 'partial', 'missing'].includes(row.status)
      ? '已选资料 · ' + labels[row.status] : labels[row.status]
    heading.append(element('strong', row.topic), element('small', label))
    section.append(heading)
    if (exam()) section.append(indexMatches(row))
    for (const hit of row.hits) section.append(excerpt(hit))
    if (allowWeb) {
      for (const item of row.candidates) section.append(candidate(row.topic, item))
      if (row.canSearch || exam()) searchControls(section, row.topic, row.canSearch)
    }
    return section
  }

  function indexMatches(row) {
    const block = element('div')
    function show({ picks = [], total = picks.length }, offset) {
      const bar = element('div', '', 'lib-row')
      const label = element('small', picks.length
        ? '本地题库 · ' + (offset + 1) + '–' + (offset + picks.length) + ' / ' + total
        : '本地真题索引暂无匹配。')
      bar.append(label)
      function page(text, next) {
        const button = element('button', text, 'plain')
        button.onclick = async () => {
          for (const node of bar.querySelectorAll('button')) node.disabled = true
          try {
            const { rows: [result] } = await request('research_plan', { ...planScope(), topics: [row.topic], allowWeb: true, offset: next })
            if (block.isConnected) show(result, next)
          } catch {
            label.textContent = '未能翻页，请重试。'
            for (const node of bar.querySelectorAll('button')) node.disabled = false
          }
        }
        bar.append(button)
      }
      if (offset) page('上一批', offset - 3)
      if (offset + 3 < total) page('下一批', offset + 3)
      block.replaceChildren(bar, ...picks.map(item => candidate(row.topic, item, true)))
    }
    show(row, 0)
    return block
  }

  function searchControls(section, topic, canSearch) {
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
    bar.append(query)
    if (exam()) {
      const direct = element('button', '网页搜题（不调用 Codex）', 'plain')
      direct.dataset.searchDirect = ''
      direct.onclick = () => {
        if (busy) return
        const term = publicTerm()
        if (!term) return
        const url = new URL('https://www.bing.com/search')
        url.searchParams.set('q', term + ' 考试题')
        window.open(url.href, '_blank', 'noopener,noreferrer')
      }
      bar.append(direct)
    }
    if (canSearch) bar.append(start, cancel, retry)
    section.append(bar)
    if (exam()) section.append(element('small', '点击网页搜题才会在新标签页用必应搜索公开检索词和“考试题”。'))
    if (canSearch) section.append(element('small', '点击 Codex 联网检索会将此处填写的公开检索词交给本机 Codex CLI，检索词可能被改写，可能消耗额度。'))
    section.append(state)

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
          if (exam()) {
            const { rows: [fresh] } = await request('research_plan', { ...planScope(), topics: [topic], allowWeb: true })
            if (job !== active || ticket !== active.ticket) return
            section.replaceWith(render(fresh, true))
          } else section.replaceWith(render(result.row, true))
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
    function publicTerm() {
      const term = query.value.trim()
      if (!/^[\p{L}\p{M}\p{N} .+#()（）-]+$/u.test(term) || !/\p{L}/u.test(term) ||
        /(?:[a-z\d-]+\.)+[a-z]{2,}\b|\b(?:sk-|ghp-|github-pat-|bearer\b|password\b|secret\b)|[a-z\d]{32,}/i.test(term)) {
        state.textContent = '请填写简短的公开关键词，不含网址、邮箱或凭据。'
        query.focus()
        return
      }
      state.textContent = ''
      return term
    }
    start.onclick = async () => {
      if (busy) return
      const term = publicTerm()
      if (!term) return
      const seq = generation
      query.disabled = true
      lock(true)
      state.textContent = '正在联网检索…'
      try {
        const { id } = await request('research_start', { ...scope(), topic, allowWeb: true, query: term })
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

  purpose.onchange = () => {
    reset()
    bank.hidden = quick.hidden = !exam()
    plan.textContent = exam() ? '本机找题' : '本机核对'
  }
  function findExam(topic = '', course) {
    courseId = course
    root.open = true
    purpose.value = 'exam'
    purpose.onchange()
    topics.value = topic.trim()
    topics.focus()
    if (topics.value) return check(true)
  }
  plan.onclick = () => check(exam())
  options.onclick = () => check(true)
  topics.oninput = reset
  return { setScope, findExam, dispose: reset }
}
