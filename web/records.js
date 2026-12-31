const kinds = {
  quiz: ['测验作答', '个题集', '包括只用过提示的题集。清除作答、提示、看过哪些题的记录和知识点更正，保留原题。再次作答按首次计算，跨课复习和统计可能变化。'],
  checkpoint: ['续学检查点', '个检查点', '清除上次讲解、未决问题、来源引用和续学短词。作答和章节进度保持不变。'],
  ratings: ['题目评价', '条评价', '只清除你对题目质量的评价，保留原题、作答和成绩。'],
  experiments: ['实验观察', '个实验', '只清除已保存的观察与预测计数，保留实验本身。'],
}

function download(data, { courseId, kind }) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }))
  link.download = 'teacher-' + courseId + '-' + kind + '.json'
  try { link.click() } finally { setTimeout(() => URL.revokeObjectURL(link.href), 1000) }
}

export function openRecords({ request, onCleared }) {
  const dialog = document.createElement('dialog')
  dialog.id = 'records'
  dialog.className = 'desk-dialog'
  dialog.setAttribute('aria-labelledby', 'records-title')
  dialog.innerHTML = `
    <header><h2 id="records-title">管理学习记录</h2><button class="plain" data-records-close>关闭</button></header>
    <p>每次只处理一门课程的一类记录。课程、资料、笔记和其他类别的记录都会保留。</p>
    <label>课程<select id="records-course" disabled><option value="">请选择课程</option></select></label>
    <label>记录类型<select id="records-kind"><option value="">请选择记录类型</option></select></label>
    <section hidden>
      <strong id="records-count"></strong>
      <p data-records-scope></p>
    </section>
    <p>导出精简 JSON，不含讲解原文、问题原文和题目答案。文件含个人学习记录，请妥善保管。</p>
    <div class="records-actions">
      <button class="plain" data-records-export disabled>导出 JSON</button>
      <button class="plain" data-records-clear disabled>清除所选记录…</button>
    </div>
    <section data-records-check hidden>
      <strong>清除后无法恢复，导出文件也不能用于还原</strong>
      <p data-records-detail></p>
      <div class="records-actions">
        <button class="plain" data-records-cancel>取消</button>
        <button class="cta" data-records-confirm>确认清除</button>
      </div>
    </section>
    <footer><span role="status" data-records-status></span>
      <button class="plain" data-records-retry hidden>重新读取</button></footer>`
  const get = name => dialog.querySelector('[data-records-' + name + ']')
  const course = dialog.querySelector('#records-course'), kind = dialog.querySelector('#records-kind')
  const status = get('status'), retry = get('retry'), check = get('check')
  const count = dialog.querySelector('#records-count'), actions = dialog.querySelector('.records-actions')
  const clear = get('clear'), save = get('export'), close = get('close')
  for (const [key, [name]] of Object.entries(kinds)) kind.add(new Option(name, key))
  let snapshot, ticket = 0, busy = false

  function buttons() {
    clear.disabled = save.disabled = busy || !snapshot?.count
    course.disabled = kind.disabled = busy || !check.hidden
    get('cancel').disabled = get('confirm').disabled = busy
    close.disabled = busy
  }
  function confirmStep(show) {
    check.hidden = !show
    actions.hidden = show
    buttons()
  }
  async function loadCourses() {
    course.disabled = kind.disabled = true
    status.textContent = '正在读取课程…'
    retry.hidden = true
    try {
      const rows = await request('dashboard')
      if (!dialog.open) return
      for (const row of rows) course.add(new Option(row.goal + ' · ' + row.courseId, row.courseId))
      status.textContent = rows.length ? '' : '暂无课程。'
      if (rows.length) {
        buttons()
        course.focus()
      }
    } catch {
      status.textContent = '无法读取本机课程。'
      retry.hidden = false
      retry.onclick = loadCourses
    }
  }
  async function preview(notice = '') {
    const id = ++ticket
    const courseId = course.value, key = kind.value
    snapshot = undefined
    confirmStep(false)
    count.parentElement.hidden = retry.hidden = true
    status.textContent = notice
    if (!courseId || !key) return
    status.textContent = notice || '正在核对记录…'
    try {
      const row = await request('records_preview', { courseId, kind: key })
      if (!dialog.open || id !== ticket) return
      if (row.courseId !== courseId || row.kind !== key || !row.token || !Number.isInteger(row.count) || row.count < 0) throw Error('invalid')
      snapshot = row
      count.textContent = kinds[key][0] + ' · ' + row.count + ' ' + kinds[key][1]
      get('scope').textContent = kinds[key][2]
      count.parentElement.hidden = false
      status.textContent = notice || (row.count ? '' : '本课程没有这类记录。')
      buttons()
    } catch {
      if (id !== ticket || !dialog.open) return
      status.textContent = notice + '无法读取当前范围，请重新核对。'
      retry.hidden = false
      retry.onclick = () => preview()
    }
  }
  async function execute(remove) {
    if (busy || !snapshot?.count || (remove && check.hidden) || (!remove && !check.hidden)) return
    const { courseId, kind, token } = snapshot
    busy = true
    buttons()
    status.textContent = remove ? '正在清除…' : '正在导出…'
    let notice
    try {
      if (remove) {
        const { cleared } = await request('records_clear', { courseId, kind, token, confirmed: true })
        notice = '已清除' + kinds[kind][0] + ' · ' + cleared + ' ' + kinds[kind][1] + '。'
      } else {
        const data = await request('records_export', { courseId, kind, token })
        if (data.courseId !== courseId || data.kind !== kind || data.count !== snapshot.count) throw Error('conflict')
        download(data, snapshot)
        status.textContent = '已发起下载，请在浏览器中查看。'
      }
    } catch (error) {
      if ((error.code ?? error.message) === 'conflict') notice = '记录已变化，请核对最新范围后再操作。'
      else if (remove) notice = '未能确认清除结果。请核对最新记录。'
      else status.textContent = '导出失败，请重试。'
    } finally {
      busy = false
      buttons()
    }
    if (notice) {
      preview(notice)
      if (remove) onCleared()
      course.focus()
    }
  }
  course.onchange = kind.onchange = () => preview()
  clear.onclick = () => {
    get('detail').textContent = course.selectedOptions[0].text + ' · ' + count.textContent + '。仅清除以上范围。'
    status.textContent = ''
    confirmStep(true)
    get('cancel').focus()
  }
  get('cancel').onclick = () => { confirmStep(false); clear.focus() }
  get('confirm').onclick = () => execute(true)
  save.onclick = () => execute(false)
  close.onclick = () => dialog.close()
  dialog.oncancel = event => {
    if (busy || !check.hidden) event.preventDefault()
    if (!busy && !check.hidden) get('cancel').click()
  }
  dialog.onclose = () => dialog.remove()
  document.body.append(dialog)
  dialog.showModal()
  loadCourses()
}
