import { HISTORY_STABLE_ID_PATTERN } from '../src/core/validation.js'

export function topicEditor({ el, request, topic, reload, changed }) {
  let current, saving = false
  function dismiss() {
    if (!current) return
    current.toggle.setAttribute('aria-expanded', 'false')
    current.panel.remove()
    current = null
  }
  return async (toggle, { courseId, quizId, number }) => {
    if (saving) return
    const collapse = current?.toggle === toggle
    dismiss()
    if (collapse) return
    const panel = el('fieldset', '', 'memory-editor')
    panel.setAttribute('aria-label', '纠正第 ' + number + ' 题的知识点')
    current = { toggle, panel }
    toggle.setAttribute('aria-expanded', 'true')
    toggle.closest('li').append(panel)
    const status = el('p', '正在读取题目…')
    status.setAttribute('role', 'status')
    const cancel = el('button', '取消', 'plain')
    cancel.type = 'button'
    cancel.dataset.topicCancel = ''
    cancel.onclick = () => { dismiss(); toggle.focus() }
    panel.append(status, cancel)
    const key = { courseId, quizId, index: number - 1, topic }
    const active = () => panel.isConnected && panel.closest('dialog')?.open
    function failed(error) {
      if (!active()) return
      const code = error?.code ?? error?.message
      if (['conflict', 'not_found', 'illegal'].includes(code)) {
        changed()
        return reload('题目记录已变化，已重新读取。请核对后再操作。')
      }
      status.textContent = code === 'invalid' ? '请换一个有效的知识点。迁移题的目标不能与来源相同。'
        : '暂时无法读取或保存，请检查本机服务后重试。'
    }
    let result
    try {
      result = await Promise.all([
        request('quiz_topic', key), request('graph_get', {}).catch(() => null),
      ])
    } catch (error) { return failed(error) }
    if (!active()) return
    const [detail, graph] = result
    if (Object.entries(key).some(([field, value]) => detail[field] !== value)) return failed(Error('conflict'))
    const { sessionId, revision, attempts, originalTopic } = detail
    const nodes = graph?.nodes ?? []
    const label = id => nodes.find(node => node.id === id)?.label || id
    const describe = id => label(id) === id ? id : label(id) + ' · ' + id
    const prompt = el('strong', detail.prompt)
    prompt.dataset.topicPrompt = ''
    const input = el('input')
    input.dataset.topicTarget = ''
    status.id = 'memory-topic-status'
    input.setAttribute('aria-describedby', status.id)
    input.autocomplete = 'off'
    input.spellcheck = false
    input.placeholder = '输入知识点名称或 ID'
    const choices = el('datalist')
    choices.id = 'memory-topic-options'
    input.setAttribute('list', choices.id)
    for (const node of nodes) if (node.id !== topic) choices.append(new Option(node.label || node.id, node.id))
    const field = el('label', '改为')
    field.append(input)
    const actions = el('div', '', 'memory-edit-actions')
    const save = el('button', '确认纠正', 'cta')
    save.type = 'button'
    save.dataset.topicSave = ''
    async function submit(target) {
      if (saving) return
      saving = panel.disabled = true
      status.textContent = '正在保存…'
      let saved
      try {
        saved = await request('quiz_topic_save', { ...key, sessionId, revision, target })
      } catch (error) { return failed(error) }
      finally { saving = panel.disabled = false }
      changed()
      if (active()) reload(target === null ? '已恢复原知识点。' : '已纠正知识点。', saved.topic, label(saved.topic))
    }
    if (originalTopic !== topic) {
      const restore = el('button', '恢复原知识点', 'plain')
      restore.type = 'button'
      restore.dataset.topicRestore = ''
      restore.onclick = () => submit(null)
      actions.append(restore)
    }
    actions.append(cancel, save)
    const source = '当前 · ' + describe(topic) + (originalTopic === topic ? '' : '　原始 · ' + describe(originalTopic))
    const focus = document.activeElement === toggle || document.activeElement === cancel
    panel.replaceChildren(prompt, el('p', source),
      el('p', '这会更改本题过去 ' + attempts + ' 次及今后所有作答的知识点归属，并更新复习计划。'),
      field, choices, status, actions)
    input.oninput = () => {
      const value = input.value.trim()
      const matches = nodes.filter(node => node.label === value)
      const direct = nodes.some(node => node.id === value)
      const target = !direct && matches.length === 1 ? matches[0].id : value
      save.disabled = true
      if (!value) status.textContent = graph ? '可从图谱选择，也可直接输入有效 ID。' : '图谱暂不可用，请输入知识点 ID。'
      else if (!direct && matches.length > 1) status.textContent = '有多个同名知识点，请用 ID 指定。'
      else if (target === topic) status.textContent = '请选择其他知识点。'
      else if (!HISTORY_STABLE_ID_PATTERN.test(target)) status.textContent = 'ID 以小写字母或数字开头，可含点、短横线、下划线，最多 80 位。'
      else {
        status.textContent = '将改为 · ' + describe(target)
        save.disabled = false
        save.onclick = () => submit(target === originalTopic ? null : target)
      }
    }
    input.oninput()
    if (focus) {
      input.focus({ preventScroll: true })
      panel.scrollIntoView({ block: 'nearest' })
    }
  }
}
