function render(state, event) {
  const verses = [
    ['李白', '静夜思', '举头望明□，低头思故乡。', 'moon', '“举头”与“低头”相对。视线从明月转向内心，思乡之情随之显露。'],
    ['张继', '枫桥夜泊', '姑苏城外寒山寺，夜半□声到客船。', 'bell', '“到”让远处的钟声有了方向。试想深夜船上的人为何听得如此清楚。'],
    ['杜甫', '登高', '无边落木萧萧下，不尽长□滚滚来。', 'river', '“萧萧下”写落叶，“滚滚来”写长江。两个方向把视野从眼前拉向远方。'],
  ]
  const names = { moon: '月', river: '江', bell: '钟' }
  let page = state.page ?? 0, picked = state.picked ?? ''
  if (event.id === 'next') { page = (page + 1) % verses.length; picked = '' }
  if (Object.hasOwn(names, event.id)) picked = event.id
  const [author, title, verse, key, feedback] = verses[page]
  const items = [
    { type: 'rect', x: 0, y: 0, width: 800, height: 212, fill: '#f7f7f7' },
    { type: 'circle', cx: 681, cy: 59, r: 33, fill: 'white', stroke: '#dedede' },
    { type: 'path', d: 'M0 180 L104 165 L215 177 L311 152 L422 171 L552 130 L608 152 L733 97 L800 128 L800 212 L0 212 Z', fill: '#dddddd' },
    { type: 'path', d: 'M0 190 L130 169 L244 191 L331 178 L419 190 L594 160 L651 177 L800 131 L800 212 L0 212 Z', fill: '#aaaaaa' },
    { type: 'path', d: 'M0 211 L0 184 L103 198 L250 187 L362 203 L481 185 L633 201 L800 161 L800 212 Z', fill: '#525252' },
    { type: 'text', x: 38, y: 41, size: 15, fill: '#555555', text: '唐   /   ' + author + '   ·   《' + title + '》' },
    { type: 'text', x: 38, y: 106, size: 29, fill: '#151515', text: verse.replace('□', picked ? names[key] : '□') },
  ]
  return { state: { page, picked }, blocks: [
    { type: 'heading', text: '唐诗拾字   /   0' + (page + 1) + '   ·   共三首' },
    { type: 'scene', width: 800, height: 212, items },
    { type: 'text', text: picked ? (picked === key ? '找对了。' : '你选了“' + names[picked] + '”，原句是“' + names[key] + '”。') + feedback
      : '先在心里补出缺字，再选择对应的意象。你是凭读音、画面，还是上下句的关系想起来的？' },
    picked ? { type: 'button', id: 'next', label: page === 2 ? '再读一遍' : '下一首' }
      : { type: 'group', children: Object.keys(names).map(id => ({ type: 'button', id, label: names[id] })) },
  ] }
}
