import { cs336 } from './cs336.js'
import { renderDocument } from './document.js'
import { pageBody } from './campus-model.js'
import { el, field, button, row } from './campus-ui.js'

export function readUnit({ api, t, box, panel, mounted, dismiss }, { id: unitId, title }, excerpt, example, start, onHeadings) {
  const text = field('div', 'text')
  text.tabIndex = 0
  const info = el('small')
  info.setAttribute('role', 'status')
  let previousOffset, nextOffset
  const prev = button('prev', t('← 上一页', '← Previous'), () => page(previousOffset, -1))
  const next = button('next', t('下一页 →', 'Next →'), () => page(nextOffset, 1))
  const retry = button('retry', t('重试', 'Retry'))
  const pager = row(prev, info, retry, next)
  excerpt.append(text, pager)
  async function page(offset, step) {
    prev.disabled = next.disabled = retry.hidden = true
    info.textContent = t('正在读取原文…', 'Loading text…')
    try {
      const result = await api.unit(unitId, offset)
      if (!mounted() || !panel.contains(excerpt)) return
      if (step) dismiss()
      previousOffset = result.previousOffset
      nextOffset = result.nextOffset
      const body = pageBody(result.text, title, offset)
      if (example && !offset && body.trim() === cs336.lessons[Number(unitId.slice(1)) - 1].slice(1).join('\n\n')) {
        text.replaceChildren(...cs336.render(unitId, body.trim()))
        onHeadings([])
      } else {
        text.className = 'doc-reader'
        onHeadings(renderDocument(text, body))
      }
      text.dataset.offset = offset
      pager.hidden = !offset && result.nextOffset == null
      text.scrollTop = 0
      info.textContent = t('第 ' + result.pageNumber + ' 页', 'Page ' + result.pageNumber)
      if (step) {
        text.focus({ preventScroll: true })
        text.scrollIntoView({ block: box.classList.contains('is-reading') ? 'start' : 'nearest' })
      }
    } catch {
      if (!mounted() || !panel.contains(excerpt)) return
      info.textContent = t('读取失败', 'Could not load text')
      retry.hidden = false
      retry.onclick = () => page(offset, step)
    } finally {
      prev.disabled = previousOffset == null
      next.disabled = nextOffset == null
    }
  }
  page(start, 0)
}
