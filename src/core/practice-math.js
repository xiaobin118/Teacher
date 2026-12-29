export const mathTopics = [
  { id: 'derivative', title: '二次函数求导', subject: '数学' },
  { id: 'gradient', title: '一步梯度下降', subject: '数学' },
  { id: 'probability', title: '不放回抽样', subject: '数学' },
  { id: 'vector', title: '向量点积', subject: '数学' },
  { id: 'cache', title: '缓存地址划分', subject: '计算机基础' },
  { id: 'binary', title: '二进制转十进制', subject: '计算机基础' },
  { id: 'complexity', title: '循环执行次数', subject: '计算机基础' },
]

// The length cap bounds both recursion and the total digits in intermediate
// fractions. Keep decimals exact and consume every non-space character.
function calculate(input, numerator, denominator) {
  if (typeof input === 'number') input = String(input)
  if (typeof input !== 'string' || input.length > 120) throw new SyntaxError()
  const source = input.replace(/[０-９＋－．／＊（）＝]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replaceAll('×', '*').replaceAll('÷', '/').replaceAll('−', '-')
  const tokens = source.match(/\d+\.?\d*|\.\d+|\S/gu) ?? []
  let i = 0
  function take(symbol) {
    if (tokens[i] !== symbol) return false
    i++
    return true
  }
  function factor() {
    if (take('(')) {
      const result = sum()
      if (!take(')')) throw new SyntaxError()
      return result
    }
    if (take('-')) {
      const [n, d] = factor()
      return [-n, d]
    }
    if (take('+')) return factor()
    const token = tokens[i++]
    if (!token || !/\d/.test(token)) throw new SyntaxError()
    const [whole, fraction = ''] = token.split('.')
    return [BigInt(whole + fraction), 10n ** BigInt(fraction.length)]
  }
  function product() {
    let [n, d] = factor()
    while (tokens[i] === '*' || tokens[i] === '/') {
      const divide = tokens[i++] === '/'
      const [a, b] = factor()
      if (divide && a === 0n) throw new RangeError()
      n *= divide ? b : a
      d *= divide ? a : b
    }
    return [n, d]
  }
  function sum() {
    let [n, d] = product()
    while (tokens[i] === '+' || tokens[i] === '-') {
      const subtract = tokens[i++] === '-'
      const [a, b] = product()
      n = n * b + (subtract ? -a : a) * d
      d *= b
    }
    return [n, d]
  }
  let correct = true
  do {
    const [n, d] = sum()
    if (n * BigInt(denominator) !== BigInt(numerator) * d) correct = false
  } while (take('='))
  if (i !== tokens.length) throw new SyntaxError()
  return correct
}

function problem(prompt, hint, solution, numerator, denominator = 1) {
  return {
    prompt, hint, solution, placeholder: '输入数值、分数或四则算式',
    check(input) {
      try {
        const ok = calculate(input, numerator, denominator)
        return { ok, feedback: ok ? '答对了！' : '再检查一下列式和运算顺序。有等号时，左右两边都要成立。' }
      } catch (error) {
        return { ok: false, feedback: error instanceof RangeError ? '除数不能为零，请检查分母。'
          : '请写简短算式，只用数字、小数点、括号、等号和加减乘除。乘法要写出乘号。' }
      }
    },
  }
}

const exercises = {
  derivative(v) {
    const a = 2 + v % 5, b = 3 + v % 7, c = 1 + v % 3, x = 2 + v % 4
    return problem(
      `已知 f(x) = ${a}x² + ${b}x + ${c}，求 f′(${x})。`,
      '先对每一项求导，再代入指定的 x。常数项的导数为零。',
      `f′(x) = ${2 * a}x + ${b}。代入得 ${2 * a} × ${x} + ${b} = ${2 * a * x + b}。`,
      2 * a * x + b)
  },
  gradient(v) {
    const w = 5 + v % 7, target = 1 + v % 4, rate = v % 2 ? 8 : 4
    const gradient = 2 * (w - target), next = w - gradient / rate
    return problem(
      `损失 L(w) = (w − ${target})²，初始 w = ${w}，学习率为 1/${rate}。做一次梯度下降后，w 是多少？`,
      '先求当前位置的导数。用原参数减去学习率与导数的乘积。',
      `L′(${w}) = 2 × (${w} − ${target}) = ${gradient}。更新后 w = ${w} − ${gradient}/${rate} = ${next}。`,
      w * rate - gradient, rate)
  },
  probability(v) {
    const red = 3 + v % 5, blue = 2 + v % 7, total = red + blue
    const n = red * (red - 1), d = total * (total - 1)
    return problem(
      `袋中有 ${red} 个红球和 ${blue} 个蓝球，每次等概率随机抽一个，不放回。连续两次都抽到红球的概率是多少？可填分数，无需约分。`,
      '假设第一次已经抽到了红球，再数剩余红球和剩余球的总数。将两次的概率相乘。',
      `第一次抽到红球的概率为 ${red}/${total}，此时还剩 ${red - 1} 个红球。两次都为红球的概率 = ${red}/${total} × ${red - 1}/${total - 1} = ${n}/${d}。`,
      n, d)
  },
  vector(v) {
    const a = 2 + v % 4, b = 1 + v % 6, c = 3 + v % 5
    const d = 3 + v % 3, e = 4 + v % 7, f = 2 + v % 5
    const dot = a * d - b * e + c * f
    return problem(
      `求向量 (${a}, −${b}, ${c}) 与 (${d}, ${e}, ${f}) 的点积。`,
      '把同一位置的两个分量相乘，再将各项相加。留意负号。',
      `点积 = ${a} × ${d} − ${b} × ${e} + ${c} × ${f} = ${dot}。`, dot)
  },
  cache(v) {
    const address = v % 2 ? 48 : 32, offset = 6 - v % 3, index = 6 + v % 5
    const ways = 2 ** (1 + v % 3), bytes = 2 ** offset
    const sets = 2 ** index, capacity = bytes * ways * sets / 1024
    const tag = address - index - offset
    return problem(
      `按字节编址，地址长 ${address} 位。${ways} 路组相联缓存的数据容量为 ${capacity} KiB，块大小为 ${bytes} 字节。地址中的标记位（Tag）有多少位？`,
      '用数据容量除以块大小和路数得到组数。分别求组索引位数和块内偏移位数，然后从地址位数中扣除。',
      `组数 = ${capacity} × 1024 ÷ ${bytes} ÷ ${ways} = ${sets}，组索引占 ${index} 位。每块 ${bytes} 字节，偏移占 ${offset} 位。标记位数 = ${address} − ${index} − ${offset} = ${tag}。`,
      tag)
  },
  binary(v) {
    const value = 32 + (13 + (v % 224) * 17) % 224
    const bits = value.toString(2).padStart(8, '0')
    const weights = [...bits].flatMap((bit, i) => bit === '1' ? [2 ** (7 - i)] : [])
    return problem(
      `将无符号二进制数 ${bits} 转为十进制数。`,
      '从右向左，位权从一开始，每向左一位就翻倍。只加上值为一的位所对应的位权。',
      `取出各个非零位的位权，相加得到 ${weights.join(' + ')} = ${value}。`, value)
  },
  complexity(v) {
    const n = 6 + v % 23, count = n * (n + 1) / 2
    return problem(
      `外层循环让 i 从 1 到 ${n}（包含两端）。每一轮内层循环执行 i 次加法。总共执行多少次加法？`,
      '将每轮的次数写成等差数列。首尾配对后，用平均值乘以项数。',
      `总次数 = 1 + 2 + … + ${n} = ${n} × (${n} + 1) ÷ 2 = ${count}。`, count)
  },
}

export function mathProblem(id, variant = 0) {
  if (typeof id !== 'string' || !Object.hasOwn(exercises, id) || !Number.isSafeInteger(variant) || variant < 0) {
    throw new RangeError('请选择有效题型和非负整数题号。')
  }
  return exercises[id](variant)
}
