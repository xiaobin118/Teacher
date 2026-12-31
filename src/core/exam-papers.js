import { fold } from './retrieval.js'

// The year on the cover can differ from the archive directory. Link to the
// first page of the case, including any code or trace before the questions.
const midterm = ['6.S081/6.828 2019 Quiz I', 'https://pdos.csail.mit.edu/6.1810/2024/quiz/q19_1.pdf']
const final = ['6.S081/6.828 2019 Quiz II', 'https://pdos.csail.mit.edu/6.1810/2025/quiz/q19_2.pdf']
const midterm24 = ['6.1810 2024 Quiz I', 'https://pdos.csail.mit.edu/6.1810/2025/quiz/q24-1.pdf']
const systems = ['6.1810 2024 Quiz II', 'https://pdos.csail.mit.edu/6.1810/2024/quiz/q24-2.pdf']
const midterm25 = ['6.1810 2025 Quiz I', 'https://pdos.csail.mit.edu/6.1810/2025/quiz/q25-1.pdf']
const final25 = ['6.1810 2025 Quiz II', 'https://pdos.csail.mit.edu/6.1810/2025/quiz/q25-2.pdf']
const algebra = ['18.06 2010 期末', 'https://ocw.mit.edu/courses/18-06-linear-algebra-spring-2010/b799045edd80df18879088bcf872b214_MIT18_06S10_Final_Exam.pdf']

function pick([paper, url], pages, numbers, match, reason, summary, ...areas) {
  return { match, areas, title: 'MIT ' + paper + ' · 第' + numbers + '题（第' + pages + '页）',
    url: url + '#page=' + parseInt(pages, 10), reason, summary }
}

const os = [
  pick(systems, '7–8', '6–7', /缺页|按需分页|\b(page faults?|demand paging|mmap)\b/,
    '虚拟内存与缺页计数', '读 C 程序，分别推算执行结束时的物理页占用和整个循环的缺页次数。', 'vm'),
  pick(final, '2–3', '1–3', /文件系统|磁盘写入|\b(file systems?|filesystems?|journaling)\b/,
    '文件系统与日志', '从磁盘写入轨迹反推数据块的用途，需了解 xv6 的磁盘布局和日志机制。', 'xv6'),
  pick(final, '4–5', '4–6', /多核分配|多核内存|线程迁移|自旋锁|\b(per cpu|cpu migration|spinlocks?)\b/,
    '多核分配与锁', '分析 xv6 分配器，构造线程迁移时序，比较两种修改对正确性的影响。', 'xv6', 'concurrency'),
  pick(midterm, '3', '2–3', /页表|地址映射|\b(page tables?|copyout)\b/,
    '内核页表映射', '对比两种地址范围下的映射设计，需对照当年 xv6 的地址布局。', 'xv6', 'vm'),
  pick(midterm, '9', '10–11', /睡眠与?唤醒|丢失唤醒|进程同步|条件变量|\b(wake ?ups?|condition variables?)\b/,
    '睡眠与唤醒', '对照 xv6 控制台代码，判断改变唤醒位置后输入流程能否正确运行。', 'xv6', 'concurrency'),
  pick(midterm, '10–11', '12–13', /惰性分配|延迟分配|懒分配|缺页异常|\blazy (page )?allocation\b/,
    '惰性分配与缺页异常', '根据 xv6 异常处理代码定位两次故障，说明首次修复为何还不够。', 'xv6', 'vm'),
  pick(midterm, '12–13', '14', /写入?时复制|引用计数|\b(copy on write|reference counting)\b/,
    '写时复制与引用计数', '审查 xv6 物理页回收代码，论证去掉指定锁是否安全。', 'xv6', 'vm', 'concurrency'),
  pick(midterm25, '4–5', '4–5', /页表|地址转换|跨页|\b(page tables?|address translation|page boundar(?:y|ies))\b/,
    '多级页表与跨页访问', '用 RISC-V 地址转换图反推符合目录索引的地址，分别检查单字节和多字节访问。', 'vm'),
  pick(midterm24, '5–6', '5–6', /页表|大页|巨页|超级页|\b(page tables?|superpages?|huge pages?)\b/,
    '大页与页表开销', '读 xv6 的内核映射代码，分别计算采用普通页和大页时页目录占用的物理页数。', 'xv6', 'vm'),
  pick(midterm24, '4', '3–4', /页表|地址转换|\b(page tables?|address translation|pte)\b/,
    '页表项解码', '用 RISC-V 地址格式求索引，再从两个页表项推断先写后读的行为。', 'vm'),
  pick(midterm24, '12', '12', /写入?时复制|缺页异常|\bcopy on write\b/,
    '写时复制与页面权限', '评估一份通过现有测试的 xv6 实现，解释为何测试结果仍不足以证明其正确性。', 'xv6', 'vm'),
  pick(midterm25, '8–9', '8–9', /写入?时复制|页面大小|页大小|\b(copy on write|page sizes?)\b/,
    '写时复制与页面大小', '比较两种写入范围下改变页面大小的性能影响，解释耗时趋势。', 'xv6', 'vm'),
  pick(midterm24, '2–3', '1–2', /进程创建|进程间通信|管道|系统调用|\b(fork|pipes?|ipc|system calls?)\b/,
    '进程创建与管道通信', '追踪两个 xv6 程序的父子进程，区分调度顺序、变量副本和管道传输对输出的影响。', 'xv6', 'concurrency'),
  pick(midterm25, '2', '1', /进程创建|进程间通信|管道|系统调用|\b(fork|pipes?|ipc|system calls?)\b/,
    '共享管道的并发读写', '枚举父子进程共享 Unix 管道时可能出现的读返回值组合，核对每种组合的执行顺序。', 'concurrency'),
  pick(midterm24, '9–10', '9–10', /上下文切换|进程调度|线程调度|调度器|\b(context switch(?:es|ing)?|schedul(?:er|ing)|swtch)\b/,
    '调度器与上下文切换', '追踪 xv6 切换上下文时的参数和返回地址，判断修改调度循环的后果。', 'xv6', 'concurrency'),
  pick(midterm24, '11', '11', /自旋锁|单核同步|\bspinlocks?\b/,
    '单核环境与自旋锁', '评估单核 xv6 中省去加锁与解锁操作的提议，解释它对内核运行的影响。', 'xv6', 'concurrency'),
  pick(midterm24, '7–8', '7–8', /陷入内核|内核陷入|中断|系统调用|\b(traps?|interrupts?|ecall|system calls?)\b/,
    '系统调用与中断返回', '比较普通跳转与陷入内核的语义，再找出中断返回前程序计数器变化的情形。', 'xv6'),
  pick(midterm25, '6', '6', /陷入内核|内核陷入|中断|寄存器保存|\b(traps?|interrupts?|caller saved)\b/,
    '陷入内核与寄存器保存', '根据 xv6 程序的异常输出，分析将函数调用约定用于陷入处理的局限。', 'xv6'),
  pick(final25, '8', '5', /文件系统|磁盘读取|磁盘分配|\b(file systems?|filesystems?|disk reads?)\b/,
    '文件系统布局与磁盘读取', '在空间即将耗尽的 xv6 磁盘上创建小文件，估计内核需要读取的块数。', 'xv6'),
  pick(final25, '9–10', '6–7', /文件系统|崩溃恢复|崩溃一致性|\b(file systems?|filesystems?|journaling|ext3|crash recovery)\b/,
    'EXT3 日志与崩溃恢复', '依据 EXT3 有序模式，结合两个文件的写入顺序判断恢复后哪些磁盘状态可能出现。'),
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

const papers = [...os, ...math]

function matches(query) {
  query = query.replace(/\b(cow|copy on write) fork\b/g, 'copy on write')
  const specific = papers.filter(item => item.match.test(query))
  if (specific.length) return specific
  // Only fall back to a survey for a broad request. An unsupported subtopic
  // like "操作系统 死锁" should leave room for a real search.
  const subject = query.replace(/^(?:请)?(?:带我|帮我|我要|我想)?(?:学习|学|理解|准备|复习|找|练习|练)?/u, '')
    .replace(/期末|期中|备考|复习|考试|历年|真题|试题|练习|综合题|难题|\b(past|exams?|finals?|midterms?|practice|questions?|problems?)\b/g, '')
    .replace(/[\s\p{P}]/gu, '')
  const area = subject.replace(/^(操作系统|operatingsystems?|os)/, '')
  if (subject && !area) return os
  if (area === 'xv6') return os.filter(item => item.areas.includes('xv6'))
  if (/^(虚拟内存|虚拟存储器|virtualmemory)$/.test(area)) return os.filter(item => item.areas.includes('vm'))
  if (/^(并发|并发控制|concurrency)$/.test(area)) return os.filter(item => item.areas.includes('concurrency'))
  if (area === 'cow') return os.filter(item => item.match.test('写时复制'))
  if (/^(线性代数|线代|linearalgebra)$/.test(subject)) return math
  return []
}

export function examMatches(topic) {
  const query = fold(topic).trim()
  const selected = query ? matches(query.replace(/[-_\s]+/g, ' ')) : papers
  return selected.map(({ title, url, reason, summary }) => ({ title, url, reason, summary }))
}

export function examPicks(topic) {
  return topic.trim() ? examMatches(topic).slice(0, 3) : []
}
