const labels = {
  independent: '独立完成', partial: '推导不完整', gap: '需补讲', assisted: '提示后完成',
  carried: '沿用前题错误', unclear: '待确认', skipped: '未作答',
}

function line(parent, tag, text) {
  const node = document.createElement(tag)
  node.textContent = text
  parent.append(node)
  return node
}

export function showDiagnosis(panel, diagnosis) {
  if (!diagnosis) return
  const section = document.createElement('section')
  section.className = 'sheet-review'
  line(section, 'strong', '上轮讲评 · 不计入测验成绩')
  if (diagnosis.retest.length) line(section, 'p', '待变式复测　' + diagnosis.retest.join('、'))
  const list = line(section, 'ol', '')
  diagnosis.items.forEach(({ skill, result }, i) => line(list, 'li', 'Q' + (i + 1) + '　' + skill + ' · ' + labels[result]))
  panel.querySelector('.flow-title').after(section)
}

// Preserve the current draft across host refreshes, including switching from
// home to the course. Never put answers into a URL, web storage or a request.
let draft
export function showWorksheet(panel, id, revision, lesson, worksheet) {
  const key = JSON.stringify([id, revision, lesson, worksheet])
  if (draft?.key !== key) draft = { key, answers: worksheet.map(() => '') }
  const { answers } = draft
  const box = line(panel, 'section', '')
  box.className = 'worksheet'
  line(box, 'strong', '综合练习 · ' + worksheet.length + ' 题')
  line(box, 'p', '可在此写思路，或把纸笔作答拍照发给 Codex。草稿只在当前页面保留，换题或刷新会清空。')
  const inputs = worksheet.map(({ prompt }, i) => {
    const label = line(box, 'label', 'Q' + (i + 1) + '　' + prompt)
    const input = line(label, 'textarea', '')
    input.rows = 2
    input.maxLength = 3000
    input.autocomplete = 'off'
    input.value = answers[i]
    input.oninput = () => {
      answers[i] = input.value
      fallback.hidden = true
      update()
    }
    return input
  })
  const copy = line(box, 'button', '复制整组作答')
  copy.type = 'button'
  copy.className = 'cta'
  const status = line(box, 'span', '')
  status.setAttribute('role', 'status')
  const fallback = line(box, 'textarea', '')
  fallback.readOnly = fallback.hidden = true
  fallback.setAttribute('aria-label', '整组作答')
  function update() {
    const count = inputs.filter(input => input.value.trim()).length
    copy.disabled = !count
    status.textContent = '已答 ' + count + ' / ' + worksheet.length
  }
  update()
  copy.onclick = async () => {
    const text = [
      '请逐题讲评我的作答，区分最早出错的一步与连带错误。针对薄弱点补讲，换情境复测，再继续下一节。',
      lesson,
      ...worksheet.map(({ prompt }, i) => 'Q' + (i + 1) + '　' + prompt + '\n我的作答　' + (inputs[i].value.trim() || '（未作答）')),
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
