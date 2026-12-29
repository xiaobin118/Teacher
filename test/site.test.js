import test from 'node:test'
import assert from 'node:assert/strict'
import { extractSite, safeSiteUrl } from '../src/site.js'

const url = 'https://course.example/term/index.html'

function checkLines({ content, units }) {
  const lines = content.split('\n')
  let last = 0
  for (const unit of units) {
    assert.ok(unit.line > last && unit.line <= unit.endLine && unit.endLine <= lines.length)
    assert.ok(lines[unit.line - 1].includes(unit.title))
    assert.ok(unit.level >= 1 && unit.level <= 6)
    assert.ok(unit.objective.length > 0 && unit.objective.length <= 280)
    last = unit.endLine
  }
}

test('schedule rows outrank staff and assignments, retaining repeated topics and links in order', () => {
  const html = `<title>Archived site</title><h1>CS &amp; ML</h1>
    <h2>Course staff</h2><table><tr><th>Name</th><th>Role</th></tr><tr><td>TA</td><td>staff</td></tr></table>
    <h2>Assignments</h2><ul><li>Implement a network</li></ul>
    <h2>Schedule</h2><table><thead><tr><th>#<th>Date<th>Description<th>Course Materials<th>Deadlines</thead>
    <tr><td>1<td>Mon<td>Models<td><a href="/lectures/?trace=lecture_01">rec</a>
    <td>Exercise <b>out</b><br><a href="a">code</a>
    <tr><td><td>Thu<td><td><td>Exercise due
    <tr><td><td>Fri<td>No class (holiday)<td><td>
    <tr><td>2<td>Mon<td>Models<td><a href="b">slides</a><td>
    <tr><td>3<td>Wed<td>Guest talk<td><td></table>`
  const result = extractSite(html, url)
  assert.deepEqual(extractSite(html, url), result)
  assert.equal(result.title, 'CS & ML')
  assert.deepEqual(result.units.map(u => u.title), ['Models', 'Models', 'Guest talk'])
  assert.deepEqual(result.units[0].links, [
    { label: 'rec', url: 'https://course.example/lectures/?trace=lecture_01' },
    { label: 'code', url: 'https://course.example/term/a' },
  ])
  assert.match(result.content, /Exercise due/)
  assert.ok(result.warnings.length)
  checkLines(result)
})

test('Chinese syllabus and learning objectives use their own columns', () => {
  const result = extractSite(`<title>算法</title><table>
    <tr><td>日期<td>主题<td>学习目标<td>课件
    <tr><td>四月<td>查找<td>解释二分查找的边界。<td><a href="../1.pdf">讲义</a></table>`, url)
  assert.equal(result.title, '算法')
  assert.equal(result.units[0].objective, '解释二分查找的边界。')
  assert.equal(result.units[0].links[0].url, 'https://course.example/1.pdf')
  checkLines(result)
})

test('headings enclose their paragraphs and resource lists without navigation or active content', () => {
  const html = `<base href="https://other.example/"><h1>课程</h1>
    <nav><h2>广告</h2></nav><div role="navigation">广告</div><div class="navbar">广告</div>
    <script>throw Error("广告")</script><style>广告</style><template>广告</template><svg>广告</svg>
    <div hidden>广告</div><p style="display: none">广告</p><aside>广告</aside>
    <h2>第一章 表示</h2><p>理解 &amp; 解释。</p><ul>
    <li><a href="doc.pdf">阅读</a><li><a href="./doc.pdf">重复</a></ul>
    <h3>第二章 推理</h3><a href="https://other.example/notes#s2"><b>课件</b></a>
    <footer>广告</footer>`
  const result = extractSite(html, url)
  assert.doesNotMatch(result.content, /广告|<[^>]+>/)
  assert.deepEqual(result.units.map(u => u.level), [2, 3])
  assert.match(result.content, /理解 & 解释。/)
  assert.match(result.units[0].objective, /^建议/)
  assert.deepEqual(result.units[0].links, [{ label: '阅读', url: 'https://course.example/term/doc.pdf' }])
  assert.equal(result.units[1].links[0].url, 'https://other.example/notes#s2')
  checkLines(result)
})

test('top-level list items become units and nested readings stay with their parent', () => {
  const result = extractSite(`<h1>Math</h1><h2>Lectures</h2><ol>
    <li><a href="a">Vectors</a><ul><li><a href="x">notes</a></li></ul></li>
    <li>Matrices<p>Multiply matrices.</p><a href="y">practice</a></li></ol>
    <h2>Contact</h2><p><a href="/staff">Staff</a></p>`, url)
  assert.deepEqual(result.units.map(u => u.title), ['Vectors', 'Matrices'])
  assert.deepEqual(result.units.map(u => u.links.length), [2, 1])
  checkLines(result)
})

test('only public HTTP links survive, with no echoed rejected addresses in diagnostics', () => {
  const invalid = ['data:text/html,abc', 'javascript:void(0)', 'file:///x', 'mailto:foo@bar',
    'https://user:SECRET@x.com/', '//SECRET@host/', '/?a=1&access_token=SECRET',
    '/?%61pi_key=SECRET', '/?X-Amz-Signature=SECRET', '/#id_token=SECRET', '/?sEssionId=SECRET',
    '/?password=SECRET', '/?key=SECRET', '/' + 'a'.repeat(2050)]
  for (const href of invalid) assert.equal(safeSiteUrl(href, url), null, href)
  assert.equal(safeSiteUrl('relative.html'), null)
  assert.equal(safeSiteUrl('https://course.example'), 'https://course.example/')
  const result = extractSite('<h2>Week 1</h2><a href="/?token=SECRET">/?token=SECRET</a>' +
    [...invalid, '#top', url, 'notes'].map(href => `<a href="${href}">read</a>`).join(''), url)
  assert.deepEqual(result.units[0].links, [{ label: 'read', url: 'https://course.example/term/notes' }])
  assert.ok(result.warnings.length)
  assert.doesNotMatch(JSON.stringify(result), /SECRET/)
})

test('repeated h1 sections stay separate and unrelated tables do not override them', () => {
  const result = extractSite('<h1>Intro</h1><table><tr><td>1</td><td>TA</td></tr></table><h1>Inference</h1>', url)
  assert.deepEqual(result.units.map(u => u.title), ['Intro', 'Inference'])
  checkLines(result)
})

test('administrative tables stay in the source without displacing lectures', () => {
  for (const heading of ['Assignments', 'Course staff', '课程作业', '助教']) {
    const result = extractSite(`<h2>${heading}</h2>
      <table><tr><th>#<th>Description<th>Due</tr><tr><td>1<td>Report<td><a href="/task">Friday</a></table>
      <h2>Lecture 1: Introduction</h2><p>Overview</p><h2>Lecture 2: Models</h2><p>Details</p>`, url)
    assert.deepEqual(result.units.map(u => u.title), ['Lecture 1: Introduction', 'Lecture 2: Models'])
    assert.match(result.content, /Report/)
    checkLines(result)
  }
})

test('a generic description header alone does not identify a schedule', () => {
  const html = '<table><tr><th>Description<th>Due</tr><tr><td>Report<td>Friday</table>'
  const result = extractSite(html + '<h2>Lecture 1</h2><p>Overview</p>', url)
  assert.deepEqual(result.units.map(u => u.title), ['Lecture 1'])
  const schedule = extractSite('<h2>Schedule</h2>' + html, url)
  assert.deepEqual(schedule.units.map(u => u.title), ['Report'])
})

test('unknown structure warns without inventing a lesson', () => {
  for (const html of ['', '<frameset><frame></frameset>', '<script>load()</script>', '<h1>Sign in</h1><p>Please log in.</p>']) {
    const result = extractSite(html, url)
    assert.deepEqual(result.units, [])
    assert.ok(result.warnings.length)
  }
})

test('limits report omissions, preserve source text and never split surrogate pairs', () => {
  const long = 'a' + '😀'.repeat(161)
  const anchors = Array.from({ length: 32 }, (_, i) => `<a href="/${i}">${long}</a>`).join('')
  const result = extractSite(`<h1>${long}</h1><h2>${long}</h2><p>${long}</p>${anchors}` +
    '<h2>Next</h2>'.repeat(300), url)
  assert.equal(result.units.length, 300)
  assert.ok(result.content.includes(long))
  assert.equal(result.units[0].links.length, 30)
  for (const label of [result.title, result.units[0].title, result.units[0].links[0].label]) {
    assert.ok(label.length <= 160 && label.isWellFormed())
  }
  assert.match(result.warnings.join(' '), /300/)
  assert.match(result.warnings.join(' '), /30/)
  checkLines(result)
})
