// Original Teacher notes. The order follows Stanford's Spring 2026 schedule.
// Keep the sample offline and send it through the normal review / import path.
const lessons = [
  ['分词与字节对编码', '模型看到的文本是什么？',
    '分词器把一句话切成一串 token，再把每个 token 映射为整数 ID。同一句话，切法不同，序列长度也可能不同。',
    '手算一轮 BPE',
    '从字节开始，每轮合并一对出现次数最多的相邻符号，再重新计数。试着在下面三个词中统计，注意不要跨越词边界。',
    '    low    →    l   o   w\n    low    →    l   o   w\n    lower  →    l   o   w   e   r',
    '这里 l 和 o 相邻三次，o 和 w 也相邻三次。假设遇到平局时先合并 l 和 o，三个词都会以 lo 开头。下一轮会合并哪一对？'],
  ['张量形状与计算成本', '先写形状，再写代码',
    '设输入 X 的形状为 [B, T, D]，权重 W 的形状为 [D, H]。做矩阵乘法时，最后一维 D 被求和，输出保留 B 和 T，并获得 H 个通道。',
    '若一次乘加算两次浮点运算，主项约为 2BTDH。把 T 翻倍，权重占用和输出激活的大小各会怎样变化？'],
  ['模型架构与超参数', '沿着残差路径走一遍',
    '先画出一个 Transformer 块，标记归一化、注意力、前馈网络和两次残差相加。残差相加要求两条路径的形状一致。',
    '设模型宽度等于头数乘以每头维度。固定模型宽度，分别增加头数和层数，哪些中间张量的形状或数量会改变？'],
  ['注意力变体与专家路由', '一次计算里谁参与了？',
    '局部注意力限制每个位置能访问的上下文。混合专家模型通常让路由器为每个位置挑选部分前馈网络。',
    '画出四个位置、三个专家的路由图。若所有位置都选中同一个专家，哪台设备可能先成为瓶颈？'],
  ['GPU 与 TPU', '一次矩阵乘法的旅程',
    '沿着数据搬运路径标记片外内存、片上缓存与计算单元。相同运算量下，重复从片外读取相同数据会降低吞吐。',
    '比较两种分块方案。每读入一个元素，它能参与几次乘加？'],
  ['算子与 Triton', '把中间结果留在片上',
    '逐元素加法之后紧跟激活函数。拆成两个算子时，第一个算子的输出可能要先写回显存，再由第二个算子读入。',
    '用箭头标注融合前后的读写次数。扩大分块会怎样影响寄存器压力？'],
  ['并行训练与梯度同步', '从单卡到多卡',
    '数据并行让每个副本处理不同样本，再合并梯度。若各卡有效 token 数不同，简单平均各卡平均损失会改变样本权重。',
    '两卡分别处理 2 和 8 个有效 token。怎样计算与单卡拼接后相同的平均损失？'],
  ['模型切分与流水线', '观察设备空闲时间',
    '把连续四层分给两台设备，先让一个小批次依次通过两段，再尝试交错处理多个微批次。',
    '画出前向与反向的时间线。增加微批次数会减少哪些空档，又会增加哪些开销？'],
  ['规模规律与训练预算', '固定预算如何分配？',
    '在一个简化的稠密模型中，训练计算量近似正比于参数量和训练 token 数的乘积。固定乘积仍有许多可选组合。',
    '挑三个组合，说明要记录哪些验证集指标，才能公平比较它们。'],
  ['推理与 KV 缓存', '生成下一个 token',
    '自回归生成时，历史位置的键和值可以缓存。新位置只需计算自己的查询、键和值，再对已有上下文做注意力。',
    '固定层数和每头维度。上下文长度翻倍后，KV 缓存占用和一次解码读取的数据量会怎样变化？'],
  ['规模规律与外推', '小实验能预测多远？',
    '用几组小模型的训练数据拟合损失曲线，留出最大的一组作为检验。记录预测误差，并与训练过程中的随机波动比较。',
    '若更大模型使用不同数据配比，原曲线的哪些假设需要重新验证？'],
  ['语言模型评估', '平均分掩盖了什么？',
    '把评测样本按任务和难度分组。先计算每组的准确率，再分别计算按样本数加权和各组等权的总分。',
    '构造两个模型，让它们在两种汇总方式下的排名相反。'],
  ['语料来源与数据集', '追踪一段训练文本',
    '给每份语料记录来源、使用条件、语言、采集时间和处理链。根据目标任务设计抽样方案。',
    '若一个站点有大量重复模板，直接按字节数混合数据会对词频产生什么影响？'],
  ['过滤、去重与数据混合', '给流水线排个顺序',
    '完全匹配能识别相同文档，近似匹配还能找出只改了少量文字的副本。过滤规则也可能误删短小但有信息量的样本。',
    '设计一组人工复核样本，测量过滤器的误删率，并检查评测集是否与训练集重叠。'],
  ['指令微调与偏好学习', '同一问题的两类监督',
    '指令微调可以直接学习示范回答。偏好数据通常给出同一问题下两个回答的相对次序。',
    '写一个问题和两个回答。若标注者只偏好更长的答案，模型可能学到哪条错误规律？'],
  ['可验证奖励', '检查答案还是检查过程？',
    '当输出可以用程序核对时，验证器能提供清晰的反馈。验证器只覆盖它实际检查的条件。',
    '为排序问题设计检查器。只检查结果非递减，会接受什么样的错误答案？'],
  ['多模态与对齐', '把图像连接到文本',
    '一种做法是将图像编码成一组向量，再映射到语言模型可以接收的表示空间。图像分辨率会影响序列长度。',
    '设计两幅只差一个细节的图片和同一个问题，检查模型是否真的使用了视觉信息。'],
  ['专题研讨 · 论证与验证', '听讲记录练习',
    '从嘉宾报告中选择一个可检验的主张，写下它依赖的前提、使用的证据以及一个可能的反例。',
    '把你愿意接受该主张的条件具体化。哪项新证据会让你改变判断？'],
  ['专题研讨 · 从论文到系统', '设计一个最小复现',
    '选取报告里的一个实验，列出输入、对照、指标与资源预算。只改变一个变量，先记录预期结果。',
    '如果只有一张 GPU，你会保留哪组对照，又会放弃哪些结论？'],
]

function part(tag, text, className) {
  const element = document.createElement(tag)
  if (className) element.className = className
  if (text) element.textContent = text
  return element
}

// Two reversible merges from the worked example. Keep the underlying excerpt
// available for reading and quoting, independent of the current display step.
function merges(source) {
  const words = source.split('\n').map(line => line.split('→')[0].trim())
  const demo = part('figure', '', 'bpe')
  const back = part('button', '上一步'), next = part('button', '合并一次')
  back.type = next.type = 'button'
  back.id = 'bpe-prev'
  next.id = 'bpe-next'
  const caption = part('figcaption')
  const state = part('strong')
  state.setAttribute('aria-live', 'polite')
  const result = part('span', '', 'merge-result')
  caption.append(state, result, back, next)
  const rows = part('div')
  const original = part('details', '', 'bpe-source')
  original.append(part('summary', '查看原文'), part('pre', source))
  demo.append(caption, rows, original)
  let step = 0
  function draw() {
    back.disabled = step === 0
    next.disabled = step === 2
    const prefix = step + 1
    const count = words.reduce((n, word) => n + word.length - step, 0)
    result.textContent = ['', 'l + o → lo', 'lo + w → low'][step]
    state.textContent = ['初始', '第 1 轮', '第 2 轮'][step] + ' · ' + count + ' 个 token'
    rows.replaceChildren(...words.map(word => {
      const row = part('div')
      const pieces = part('span', '', 'bpe-word')
      pieces.append(part('span', word.slice(0, prefix), step ? 'merged' : ''))
      for (const token of word.slice(prefix)) pieces.append(part('span', token))
      row.append(part('code', word), part('span', '→'), pieces)
      return row
    }))
  }
  back.onclick = () => { step--; draw() }
  next.onclick = () => { step++; draw() }
  draw()
  return demo
}

function render(unitId, body) {
  return body.split('\n\n').map((block, i) => {
    if (unitId === 'u1' && block.startsWith('    ')) return merges(block.trim().replace(/\n {4}/g, '\n'))
    return part(i === 0 || (unitId === 'u1' && i === 2) ? 'h4' : 'p', block)
  })
}

const title = 'CS336 · 从零构建语言模型'
export const cs336 = {
  render, title,
  guideTitle: title + ' · Teacher 导读（2026 春）',
  source: { label: 'Stanford 官方课表', url: 'https://cs336.stanford.edu/' },
  lessons,
  content: lessons.map(([title, ...body]) => '# ' + title + '\n' + body.join('\n\n')).join('\n\n'),
}
