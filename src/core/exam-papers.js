import { fold } from './retrieval.js'

// The year on the cover can differ from the archive directory. Link to the
// first page of the case, including any code or trace before the questions.
const midterm = ['6.S081/6.828 2019 Quiz I', 'https://pdos.csail.mit.edu/6.1810/2024/quiz/q19_1.pdf']
const final = ['6.S081/6.828 2019 Quiz II', 'https://pdos.csail.mit.edu/6.1810/2025/quiz/q19_2.pdf']
const systems = ['6.1810 2024 Quiz II', 'https://pdos.csail.mit.edu/6.1810/2024/quiz/q24-2.pdf']
const algebra = ['18.06 2010 期末', 'https://ocw.mit.edu/courses/18-06-linear-algebra-spring-2010/b799045edd80df18879088bcf872b214_MIT18_06S10_Final_Exam.pdf']

function pick([paper, url], pages, numbers, match, reason, summary) {
  return { match, title: 'MIT ' + paper + ' · 第' + numbers + '题（第' + pages + '页）',
    url: url + '#page=' + parseInt(pages, 10), reason, summary }
}

const os = [
  pick(systems, '7–8', '6–7', /缺页|按需分页|\b(page faults?|demand paging|mmap)\b/,
    '虚拟内存与缺页计数', '读 C 程序，分别推算执行结束时的物理页占用和整个循环的缺页次数。'),
  pick(final, '2–3', '1–3', /文件系统|磁盘写入|\b(file systems?|filesystems?|journaling)\b/,
    '文件系统与日志', '从磁盘写入轨迹反推数据块的用途，需了解 xv6 的磁盘布局和日志机制。'),
  pick(final, '4–5', '4–6', /多核分配|多核内存|线程迁移|自旋锁|\b(per cpu|cpu migration|spinlocks?)\b/,
    '多核分配与锁', '分析 xv6 分配器，构造线程迁移时序，比较两种修改对正确性的影响。'),
  pick(midterm, '3', '2–3', /页表|地址映射|\b(page tables?|copyout)\b/,
    '内核页表映射', '对比两种地址范围下的映射设计，需对照当年 xv6 的地址布局。'),
  pick(midterm, '9', '10–11', /睡眠与?唤醒|丢失唤醒|进程同步|条件变量|\b(wake ?ups?|condition variables?)\b/,
    '睡眠与唤醒', '对照 xv6 控制台代码，判断改变唤醒位置后输入流程能否正确运行。'),
  pick(midterm, '10–11', '12–13', /惰性分配|延迟分配|懒分配|缺页异常|\blazy (page )?allocation\b/,
    '惰性分配与缺页异常', '根据 xv6 异常处理代码定位两次故障，说明首次修复为何还不够。'),
  pick(midterm, '12–13', '14', /写入?时复制|引用计数|\b(copy on write|reference counting)\b/,
    '写时复制与引用计数', '审查 xv6 物理页回收代码，论证去掉指定锁是否安全。'),
]

const math = [
  pick(algebra, '2', '2', /最小二乘|\bleast squares?\b/,
    '最小二乘拟合', '先拟合给定观测，再反推哪些观测会使最佳拟合曲线为零。'),
  pick(algebra, '6', '6', /特征值|特征向量|正定|正交化|\b(eigenvalues?|eigenvectors?|positive definite|gram schmidt)\b/,
    '特征值、正交化与正定性', '比较两个矩阵乘积的谱，从具体例子推广到一般矩形矩阵。'),
  pick(algebra, '8', '8', /相似矩阵|矩阵相似|对角化|\b(similar matrices|diagonali[sz]ation)\b/,
    '矩阵相似与对角化', '证明矩阵幂的收敛性质，再为可由指定矩阵对角化的矩阵空间构造基。'),
  pick(algebra, '1', '1', /零空间|核空间|行阶梯形|线性方程组|lu分解|\b(null ?space|lu decomposition|rref)\b/,
    '消元与零空间', '从矩阵分解推进到零空间的基及非齐次方程的全部解。'),
]

export function examPicks(topic) {
  const query = fold(topic).replace(/[-_\s]+/g, ' ')
  let picks = [...os, ...math].filter(item => item.match.test(query))
  // Only fall back to a survey for a broad request. An unsupported subtopic
  // like "操作系统 死锁" should leave room for a real search.
  if (!picks.length) {
    const subject = query.replace(/^(?:请)?(?:带我|帮我|我要|我想)?(?:学习|学|理解|准备|复习|找|练习|练)?/u, '').replace(/期末|期中|备考|复习|考试|历年|真题|试题|练习|综合题|难题|\b(past|exams?|finals?|midterms?|practice|questions?|problems?)\b/g, '')
      .replace(/[\s\p{P}]/gu, '')
    const area = subject.replace(/^(操作系统|operatingsystems?|os)/, '')
    const [faults, , locks, tables, wakeup, lazy, cow] = os
    if (subject && !area) picks = os
    if (area === 'xv6') picks = os.slice(1)
    if (/^(虚拟内存|虚拟存储器|virtualmemory)$/.test(area)) picks = [faults, tables, lazy]
    if (/^(并发|并发控制|concurrency)$/.test(area)) picks = [locks, wakeup, cow]
    if (area === 'cow') picks = [cow]
    if (/^(线性代数|线代|linearalgebra)$/.test(subject)) picks = math
  }
  return picks.slice(0, 3).map(({ title, url, reason, summary }) => ({ title, url, reason, summary }))
}
