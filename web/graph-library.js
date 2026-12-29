import { mountGraph } from './graph.js'
import { catalog } from './catalog.js'
import { initOutline } from './outline.js'
import { openRecall } from './recall.js'
import { openMaterials } from './materials.js'
import { extractPdf } from './pdf.js'
import { parseJson } from '../src/parse-json.js'
import { planPath } from '../src/core/path.js'

const byId = id => document.getElementById(id)
const pretty = nodes => JSON.stringify(nodes, null, 2)
const errors = {
  conflict: '图谱已在其他窗口更新。草稿已保留，请查看最新版本并手动合并。',
  invalid: '请检查节点格式。最多 200 个节点，ID 不能重复。',
  busy: '另一窗口正在保存，请稍后再试。',
  capacity: '本机存储空间不足或图谱过大。',
  corrupt: '图谱文件校验失败，请先检查本机备份。',
}

function parseDraft(text) {
  if (text.length > 1048576) throw new Error('invalid')
  const nodes = parseJson(text)
  planPath(nodes, 'check')
  if (nodes.length !== new Set(nodes.map(node => node.id)).size) throw new Error('invalid')
  return nodes
}

// This form edits the same draft as the JSON field. Only an explicit save
// writes the graph. Stable IDs cannot be renamed through a single-node edit.
function nodeEditor(field, alert) {
  const panel = document.createElement('fieldset')
  panel.className = 'tg-node'
  panel.innerHTML = `
    <label>知识点<select id="graph-node"></select></label>
    <label>ID<input id="graph-id" maxlength="80"></label>
    <label>名称（可选）<input id="graph-label" maxlength="100"></label>
    <label>先修 ID，用逗号分隔<input id="graph-parents"></label>
    <div><small>先加入下方草稿，再保存整张图。</small>
      <button id="graph-apply" type="button" class="plain">加入草稿</button></div>`
  field.closest('label').before(panel)
  field.rows = 6
  const select = byId('graph-node'), id = byId('graph-id'), name = byId('graph-label')
  const parents = byId('graph-parents'), apply = byId('graph-apply')
  let dirty = false
  function error(text) {
    alert.textContent = text
    alert.hidden = false
  }
  function choose(node) {
    id.readOnly = !!node
    id.value = node?.id ?? ''
    name.value = node?.label ?? ''
    parents.value = node?.prerequisites?.join(', ') ?? ''
    apply.textContent = node ? '更新草稿' : '加入草稿'
    dirty = false
    field.readOnly = false
    select.disabled = false
  }
  function load() {
    choose()
    select.replaceChildren(new Option('新增知识点', ''))
    try {
      const nodes = parseDraft(field.value)
      for (const node of nodes) select.add(new Option(node.label ? node.label + ' · ' + node.id : node.id, node.id))
      select.onchange = () => choose(nodes.find(n => n.id === select.value))
    } catch {
      select.disabled = true
      error(errors.invalid)
    }
  }
  field.onchange = load
  for (const input of [id, name, parents]) {
    input.oninput = () => { dirty = true }
    input.onkeydown = event => {
      if (event.key === 'Enter' && !event.isComposing) {
        event.preventDefault()
        apply.click()
      }
    }
  }
  apply.onclick = () => {
    try {
      const draft = parseDraft(field.value)
      const key = id.value.trim()
      const entry = { id: key, prerequisites: [...new Set(parents.value.split(/[,，\s]+/).filter(Boolean))] }
      if (name.value.trim()) entry.label = name.value.trim()
      const i = draft.findIndex(node => node.id === key)
      if (i >= 0 && !select.value) return error('ID 已存在，请从知识点列表中选择后再编辑。')
      if (i < 0) draft.push(entry)
      else draft[i] = entry
      const text = pretty(draft)
      parseDraft(text)
      field.value = text
      load()
      field.scrollTop = field.scrollHeight
      alert.hidden = true
      id.focus()
    } catch {
      error('请检查草稿和知识点。ID 必须用小写字母或数字开头，只允许小写字母、数字、点号、连字符和下划线。')
    }
  }
  return { panel, load, dirty: () => dirty }
}

export function initGraph({ request, onLearn, onTransfer, onMemory, example }) {
  const source = byId('source'), edit = byId('edit'), sample = byId('sample')
  const dialog = byId('editor'), form = byId('graph-form'), field = form.elements.nodes
  const alert = form.querySelector('[role=alert]'), save = form.querySelector('.cta')
  const cancel = form.querySelector('[data-close]')
  const editor = nodeEditor(field, alert)
  const toolbar = document.createElement('div')
  toolbar.className = 'tg-library'
  toolbar.innerHTML = '<button id="graph-refresh" class="plain" type="button">刷新图谱</button>'
  edit.before(toolbar)
  toolbar.append(edit)
  const refresh = byId('graph-refresh')
  const materials = document.createElement('button')
  materials.id = 'materials-open'
  materials.className = 'plain'
  materials.textContent = '导入教材'
  materials.onclick = () => {
    ticket++
    refresh.disabled = false
    openMaterials({ request, extractPdf, onSaved(data) {
      ticket++
      render(data)
      release?.select(data.sources.at(-1).id)
    } })
  }
  toolbar.prepend(materials)
  const panel = document.createElement('section')
  panel.className = 'tg-compare'
  panel.hidden = true
  panel.innerHTML = `<button id="graph-latest" class="plain" type="button">查看最新版本</button>
    <div hidden><label>本机最新版本<textarea rows="6" readonly></textarea></label>
      <small>请复制所需改动到上方草稿。确认合并后，下一次保存会用草稿完整替换此版本。</small>
      <button type="button" class="plain" id="graph-reviewed">已核对草稿，允许保存</button></div>`
  alert.after(panel)
  const latest = byId('graph-latest'), reviewed = byId('graph-reviewed'), comparison = panel.querySelector('div')
  let current, release, base, version, saving = false, ticket = 0
  edit.disabled = true
  source.setAttribute('aria-live', 'polite')
  const personal = byId('graph-personal')
  const root = byId('graph-root')
  let browsing = false
  byId('map-navigation').hidden = !example
  sample.hidden = !example
  const breadcrumb = example && initOutline(catalog, id => {
    if (browsing) release.select(id)
    else mount(true, id)
    root.querySelector('.tg-field').focus()
  })
  personal.onclick = () => {
    mount(false)
    byId('outline-open').focus()
  }

  function describe() {
    const { revision, nodes } = current
    source.textContent = browsing ? '示例课程 · 只读 · ' + catalog.nodes.length + ' 个知识点'
      : '自定义图谱 · 版本 ' + revision + ' · ' + nodes.length + ' 个节点'
    personal.hidden = !browsing || !revision
    edit.hidden = browsing && !!revision
    edit.textContent = revision ? '编辑图谱数据' : '新建个人图谱'
    edit.disabled = false
  }

  function mount(reference, initialGoal = 'os.tlb') {
    release?.()
    browsing = reference
    describe()
    if (!reference) breadcrumb?.(null)
    const snapshot = current
    const nodes = reference ? catalog.nodes : snapshot.nodes
    const onRecall = goalId => openRecall({
      goalId, nodes, catalog: reference ? catalog : undefined,
      onTransfer: id => onTransfer(id, nodes.find(n => n.id === id)?.label ?? id, reference),
      onDraft(parentId, id) {
        if (reference || current.revision !== snapshot.revision || browsing) {
          source.textContent = '图谱已切换，请重新核对关系。'
          return
        }
        edit.click()
        field.value = pretty(nodes.map(n => n.id === id
          ? { ...n, prerequisites: [...(n.prerequisites ?? []), parentId] } : n))
        editor.load()
        byId('graph-node').value = id
        byId('graph-node').dispatchEvent(new Event('change'))
        byId('graph-parents').focus()
      },
    })
    release = mountGraph(root, reference ? {
      onRecall,
      nodes: catalog.nodes, catalog, initialGoal, onSelect: breadcrumb,
      onLearn: (id, label) => onLearn(id, label, true),
    } : { nodes, onLearn, onRecall, onMemory, sources: snapshot.sources })
    updateReview()
  }

  let readTicket = 0
  async function updateReview() {
    if (browsing || !release) return
    const target = release, epoch = ++readTicket
    const items = await request('review_queue').then(data => data.items, () => null)
    if (epoch === readTicket && target === release) target.setReview(items)
  }

  function render(data) {
    if (current?.revision === data.revision) return describe()
    current = data
    mount(Boolean(example) && !data.revision)
  }

  async function show(focus) {
    if (saving || dialog.open) return
    const id = ++ticket
    refresh.disabled = true
    try {
      const data = await request('graph_get')
      if (id !== ticket) return
      const previous = release
      render(data)
      if (focus) {
        if (!data.nodes.some(node => node.id === focus)) {
          source.textContent = '个人图谱已更新，找不到该知识点。'
          return
        }
        if (browsing) mount(false)
        release.select(focus)
      }
      if (previous === release) updateReview()
    } catch (error) {
      if (id === ticket) source.textContent = (current ? '保留上次视图 · ' : '') +
        (errors[error.message] || '读取失败，请重试')
    } finally {
      if (id === ticket) refresh.disabled = false
    }
  }

  refresh.onclick = () => show()
  edit.onclick = () => {
    // A read that was started before editing must not silently rebase a draft.
    ticket++
    refresh.disabled = false
    base = current.revision
    field.value = pretty(current.nodes)
    editor.load()
    panel.hidden = comparison.hidden = alert.hidden = true
    save.disabled = latest.disabled = false
    dialog.showModal()
  }
  sample.onclick = () => {
    field.value = pretty(example)
    editor.load()
  }
  dialog.oncancel = event => { if (saving) event.preventDefault() }

  latest.onclick = async () => {
    const id = ++ticket
    latest.disabled = true
    comparison.hidden = true
    try {
      const data = await request('graph_get')
      if (id !== ticket || !dialog.open) return
      version = data.revision
      comparison.querySelector('textarea').value = pretty(data.nodes)
      comparison.hidden = false
      alert.textContent = '当前草稿基于版本 ' + base + '，本机最新版本为 ' + version + '。'
      render(data)
    } catch {
      if (id === ticket) alert.textContent = '读取最新版本失败，草稿仍在，请重试。'
    } finally {
      if (id === ticket) latest.disabled = false
    }
  }
  reviewed.onclick = () => {
    base = version
    panel.hidden = alert.hidden = true
    save.disabled = false
    field.focus()
  }

  form.onsubmit = async event => {
    event.preventDefault()
    if (saving || save.disabled) return
    if (editor.dirty()) {
      alert.hidden = false
      alert.textContent = '请先将知识点加入草稿或切换知识点放弃修改。'
      return
    }
    alert.hidden = true
    saving = true
    editor.panel.disabled = field.readOnly = sample.disabled = save.disabled = cancel.disabled = true
    try {
      const nodes = parseDraft(field.value)
      if (current.nodes.length && Array.isArray(nodes) && !nodes.length &&
        !confirm('清空本机图谱？已有课程不受影响。')) return
      const saved = await request('graph_save', { revision: base, nodes })
      render(saved)
      dialog.close()
    } catch (error) {
      alert.textContent = errors[error.message] || '无法确认是否已保存，请刷新后核对本机版本。'
      alert.hidden = false
      panel.hidden = error.message !== 'conflict'
    } finally {
      saving = editor.panel.disabled = field.readOnly = sample.disabled = cancel.disabled = false
      save.disabled = !panel.hidden
    }
  }
  return { show }
}
