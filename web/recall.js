import { planPath } from '../src/core/path.js'
import { projectGraph } from '../src/core/projection.js'

function element(tag, text, id) {
  const node = document.createElement(tag)
  if (text) node.textContent = text
  if (id) node.id = id
  return node
}

function button(id, text, run) {
  const control = element('button', text, id)
  control.type = 'button'
  control.onclick = run
  return control
}

// Include nearby concepts and fill from the same graph. Present them in a
// neutral order so the position of an option doesn't identify a direct link.
function options(plan, index, goalId) {
  const ids = new Set(plan.parents)
  for (const id of [...plan.children, ...plan.order.toReversed(), ...index.keys()]) {
    if (ids.size >= Math.max(6, plan.parents.length + 2)) break
    if (id !== goalId) ids.add(id)
  }
  return [...ids].sort()
}

function draftPicker(nodes, goalId, parents, label, submit) {
  const panel = element('details')
  panel.append(element('summary', '还有想补充的先修？'))
  const candidates = new Set()
  if (parents.length < 20) {
    for (const { id } of nodes) {
      // A safe candidate must not depend on the current goal.
      if (id !== goalId && !parents.includes(id) && planPath(nodes, id, goalId).status === 'unreachable') {
        candidates.add(id)
      }
    }
  }
  if (!candidates.size) {
    panel.append(element('p', parents.length >= 20 ? '当前目标已达到 20 个直接先修的上限。'
      : '暂无可追加的知识点。请先在个人图谱中添加新节点或检查依赖。'))
    return panel
  }
  const field = element('select', '', 'recall-parent')
  field.setAttribute('aria-label', '补充的直接先修')
  field.add(new Option('选择个人图谱中的知识点', ''))
  for (const id of candidates) field.add(new Option(label(id), id))
  const add = button('recall-draft', '加入草稿', () => {
    if (candidates.has(field.value)) submit(field.value)
  })
  add.disabled = true
  field.onchange = () => { add.disabled = !candidates.has(field.value) }
  panel.append(element('p', '仅加入编辑草稿，核对并保存后才会更改个人图谱。'), field, add)
  return panel
}

// Keep all writing and selections in the dialog. Only stable IDs pass to an
// explicit follow-up action, after the modal has released focus.
export function openRecall({ goalId, nodes, catalog, onDraft, onTransfer }) {
  const dialog = element('dialog', '', 'recall')
  dialog.setAttribute('aria-labelledby', 'recall-title')
  const header = element('header')
  const title = element('h2', '回忆直接先修', 'recall-title')
  const close = () => {
    dialog.close()
    dialog.remove()
  }
  dialog.onclose = () => dialog.remove()
  header.append(title, button('recall-close', '关闭', close))
  const main = element('div', '', 'recall-body')
  const actions = element('footer')
  dialog.append(header, main, actions)

  const index = new Map(nodes.map(node => [node.id, node]))
  const goal = index.get(goalId)
  const label = id => index.get(id)?.label ? index.get(id).label + ' · ' + id : id
  const plan = goal && projectGraph(nodes, goalId)
  const reveal = button('recall-reveal', '核对图谱', compare)
  const transfer = button('recall-transfer', '请求迁移新题', () => {
    close()
    onTransfer(goalId)
  })
  transfer.hidden = true
  transfer.disabled = !onTransfer || plan?.status !== 'ok'
  actions.append(element('small', '本次回忆不评分。关闭后清除填写内容。'), reveal, transfer)

  const answer = element('textarea', '', 'recall-answer')
  const choices = element('details', '', 'recall-options')
  if (plan?.status !== 'ok') {
    reveal.disabled = true
    main.append(element('p', goal ? '这条路线有缺失、冲突或循环，请检查依赖后再试。'
      : '当前图谱中没有这个知识点。请返回图谱重新选择目标。'))
  } else {
    main.append(element('small', (catalog ? '示例课程' : '个人图谱') + ' · ' + goalId),
      element('h3', goal.label || goalId))
    const prompt = element('label', '理解它需要先弄懂什么？试着解释每个概念在这里有什么用。')
    prompt.htmlFor = answer.id
    answer.placeholder = '写下你记得的联系，也可以先在心里想一想。'
    answer.rows = 4
    answer.maxLength = 3000
    answer.autocomplete = 'off'
    answer.spellcheck = false
    answer.autofocus = true
    const list = options(plan, index, goalId)
    const grid = element('div')
    choices.append(element('summary', '从候选知识点中选择（可选）'), grid)
    for (const id of list) {
      const item = element('label')
      const checkbox = element('input')
      checkbox.type = 'checkbox'
      checkbox.value = id
      item.append(checkbox, element('span', label(id)))
      grid.append(item)
    }
    choices.hidden = !list.length
    main.append(prompt, answer, choices)
  }

  function compare() {
    const selected = new Set([...choices.querySelectorAll(':checked')].map(input => input.value))
    const result = element('div', '', 'recall-result')
    const heading = element('h4', '图谱列出的直接先修 · ' + plan.parents.length)
    heading.tabIndex = -1
    result.append(heading)
    if (!plan.parents.length) result.append(element('p', '图谱没有为这个目标列出直接先修。你仍可以提出自己的理解。'))
    for (const id of plan.parents) {
      const entry = element('section')
      entry.dataset.prerequisite = id
      entry.append(element('strong', label(id)))
      if (selected.size) entry.append(element('small', selected.has(id) ? '已勾选' : '未勾选'))
      const explanation = catalog?.reasons?.[id + '>' + goalId]
      if (explanation) entry.append(element('p', explanation))
      result.append(entry)
    }
    const extra = [...selected].filter(id => !plan.parents.includes(id))
    if (extra.length) result.append(element('p', '你还选了' + extra.map(label).join('、') + '。图谱未将其列为直接先修。'))
    result.append(element('small', catalog?.source || '关系来自个人图谱中的先修声明。'))
    if (answer.value.trim()) result.append(element('h4', '我的解释'), element('p', answer.value.trim(), 'recall-writing'))
    if (!catalog && onDraft) result.append(draftPicker(nodes, goalId, plan.parents, label, parentId => {
      close()
      onDraft(parentId, goalId)
    }))
    main.querySelector('label').remove()
    answer.remove()
    choices.remove()
    main.append(result)
    reveal.hidden = true
    transfer.hidden = transfer.disabled
    main.scrollTop = 0
    heading.focus({ preventScroll: true })
  }

  document.body.append(dialog)
  dialog.showModal()
  return close
}
