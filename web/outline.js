// Course membership is explicit. Never infer it from a personal ID prefix.
export function initOutline(catalog, openTopic) {
  const dialog = document.getElementById('outline')
  const opener = document.getElementById('outline-open')
  const crumb = document.getElementById('outline-crumb')
  const nav = dialog.querySelector('nav')
  const sections = document.getElementById('outline-sections')
  const labels = new Map(catalog.nodes.map(n => [n.id, n.label]))
  const membership = new Map()
  let current, active = catalog.courses[0]
  for (const course of catalog.courses) {
    for (const section of course.sections) {
      for (const id of section.ids) membership.set(id, { course, section })
    }
    const tab = document.createElement('button')
    tab.dataset.course = course.id
    tab.textContent = course.title
    tab.onclick = () => render(course)
    nav.append(tab)
  }
  function render(course) {
    active = course
    for (const tab of nav.children) tab.setAttribute('aria-pressed', String(tab.dataset.course === course.id))
    sections.replaceChildren()
    course.sections.forEach(({ title, ids }, i) => {
      const card = document.createElement('section')
      const heading = document.createElement('h3')
      const index = document.createElement('span')
      index.textContent = String(i + 1).padStart(2, '0')
      heading.append(index, title)
      card.append(heading)
      for (const id of ids) {
        const button = document.createElement('button')
        button.textContent = labels.get(id)
        button.dataset.topic = id
        button.title = id
        if (id === current) button.setAttribute('aria-current', 'true')
        button.onclick = () => {
          dialog.close()
          openTopic(id)
        }
        card.append(button)
      }
      sections.append(card)
    })
    sections.scrollTop = 0
  }
  opener.onclick = () => {
    render(membership.get(current)?.course ?? active)
    dialog.showModal()
    const target = sections.querySelector('[aria-current]') ?? nav.querySelector('[aria-pressed=true]')
    target.focus()
    target.scrollIntoView({ block: 'nearest' })
  }
  return id => {
    current = id
    const entry = membership.get(id)
    crumb.textContent = entry ? entry.course.title + '  /  ' + entry.section.title : '个人图谱'
    opener.disabled = false
  }
}
