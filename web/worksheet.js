const labels = {
  independent: '独立完成', partial: '推导不完整', gap: '需补讲', assisted: '提示后完成',
  carried: '沿用前题错误', unclear: '待确认', skipped: '未作答', unseen: '尚未学过',
}

function line(parent, tag, text) {
  const node = document.createElement(tag)
  node.textContent = text
  parent.append(node)
  return node
}

let lastReview
export function showDiagnosis(panel, activity) {
  if (!activity?.diagnosis) return
  const { diagnosis, sessionId, revision } = activity
  const section = document.createElement('section')
  section.className = 'sheet-review'
  line(section, 'strong', '上轮讲评 · 不计入测验成绩')
  if (diagnosis.retest.length) line(section, 'p', '待变式复测　' + diagnosis.retest.join('、'))
  const list = line(section, 'ol', '')
  diagnosis.items.forEach(({ skill, result }, i) => line(list, 'li', 'Q' + (i + 1) + '　' + skill + ' · ' + labels[result]))
  if (lastReview?.sessionId === sessionId && lastReview?.revision === revision) {
    const details = line(section, 'details', '')
    details.open = true
    line(details, 'summary', '逐题讲评 · 仅在本页显示')
    lastReview.items.forEach(({ comment, result }, i) => {
      if (result !== 'skipped') line(details, 'p', 'Q' + (i + 1) + '　' + comment)
    })
  }
  panel.querySelector('.flow-title').after(section)
}

// Preserve the current draft across host refreshes, including switching from
// home to the course. Only an explicit review click sends answers.
let draft
export function showWorksheet(panel, id, { sessionId, revision }, lesson, worksheet, request, refresh, papers) {
  const key = JSON.stringify([id, sessionId, revision, lesson, worksheet])
  if (draft?.key !== key) draft = { key, answers: worksheet.map(() => '') }
  const state = draft
  const { answers } = state
  const box = line(panel, 'section', '')
  box.className = 'worksheet'
  line(box, 'strong', '综合练习 · ' + worksheet.length + ' 题')
  const hostOnly = worksheet.some((item, i) => item.paperId && !papers?.[i]?.prompt)
  if (hostOnly) line(box, 'p', '请在主会话结合原卷讲评。作答可复制，刷新会清空草稿。')
  else line(box, 'p', '可直接写推导，也可在主会话发照片。点讲评会把本组题面和作答发送给本机 Codex CLI，使用模型额度。刷新会清空草稿。')
  const inputs = worksheet.map(({ prompt }, i) => {
    const paper = papers?.[i]
    if (paper?.url) {
      const link = line(box, 'a', paper.title)
      link.href = paper.url
      link.rel = 'noopener noreferrer'
      link.target = '_blank'
    } else if (worksheet[i].paperId && !paper) line(box, 'small', '题库条目已失效，请重新选题。')
    const label = line(box, 'label', 'Q' + (i + 1) + '　' + (paper?.prompt ? paper.prompt + '\n' : '') + prompt)
    const input = line(label, 'textarea', '')
    input.rows = 2
    input.maxLength = 3000
    input.autocomplete = 'off'
    input.value = answers[i]
    input.oninput = () => {
      state.message = ''
      answers[i] = input.value
      fallback.hidden = true
      update()
    }
    return input
  })
  const review = line(box, 'button', '用 Codex 讲评')
  review.hidden = hostOnly
  review.type = 'button'
  review.className = 'cta'
  const cancel = line(box, 'button', '停止')
  cancel.type = 'button'
  cancel.className = 'plain'
  const copy = line(box, 'button', '复制整组作答')
  copy.type = 'button'
  copy.className = 'plain'
  const status = line(box, 'span', '')
  status.setAttribute('role', 'status')
  const fallback = line(box, 'textarea', '')
  fallback.readOnly = fallback.hidden = true
  fallback.setAttribute('aria-label', '整组作答')
  function update() {
    const count = inputs.filter(input => input.value.trim()).length
    copy.disabled = !count
    review.disabled = !count || !!state.busy || state.message === '讲评已完成。'
    review.textContent = state.ticket && !state.busy ? '重查讲评' : '用 Codex 讲评'
    cancel.hidden = !state.ticket
    inputs.forEach(input => { input.readOnly = !!(state.busy || state.ticket) })
    status.textContent = state.message || '已答 ' + count + ' / ' + worksheet.length
  }
  state.update = update
  state.refresh = refresh
  update()
  async function check(stop) {
    const seq = state.seq = (state.seq || 0) + 1
    state.busy = true
    state.message = stop ? '正在停止…' : '正在逐题讲评…'
    state.update()
    try {
      if (!state.ticket) {
        state.ticket = await request('worksheet_review', { courseId: id, sessionId, revision, answers })
        state.update()
      }
      while (state.seq === seq) {
        const result = await request(stop ? 'worksheet_cancel' : 'worksheet_status', state.ticket)
        if (state.seq !== seq) return
        if (result.status === 'running') {
          await new Promise(resolve => setTimeout(resolve, 1200))
          continue
        }
        state.ticket = undefined
        if (result.status === 'completed') {
          lastReview = { sessionId, revision: result.revision, items: result.items }
          if (answers.some(answer => !answer.trim())) {
            state.key = JSON.stringify([id, sessionId, result.revision, lesson, worksheet])
          } else answers.fill('')
          state.message = '讲评已完成。'
          await state.refresh()
          panel.querySelector('.sheet-review')?.scrollIntoView({ block: 'nearest' })
        } else state.message = result.message
        break
      }
    } catch {
      if (state.seq === seq) state.message = state.ticket ? '连接中断，可重查讲评。' : '未能启动讲评，请检查连接。'
    } finally {
      if (state.seq === seq) {
        state.busy = false
        state.update()
      }
    }
  }
  review.onclick = () => check(false)
  cancel.onclick = () => check(true)
  copy.onclick = async () => {
    const text = [
      '请逐题讲评我的作答，区分最早出错的一步与连带错误。针对薄弱点补讲，换情境复测，再继续下一节。',
      lesson,
      ...worksheet.map(({ prompt }, i) => 'Q' + (i + 1) + '　' + (papers?.[i]?.prompt || papers?.[i]?.title || '') + ' ' + prompt + '\n我的作答　' + (inputs[i].value.trim() || '（未作答）')),
    ].join('\n\n')
    try {
      await navigator.clipboard.writeText(text)
      status.textContent = '已复制，粘贴到当前 Codex 会话即可讲评'
    } catch {
      fallback.hidden = false
      fallback.value = text
      fallback.select()
      status.textContent = '请手动复制到当前 Codex 会话'
    }
  }
}
