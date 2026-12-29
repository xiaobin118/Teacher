const format = new Intl.NumberFormat('zh-CN', { style: 'percent', maximumFractionDigits: 1 })

// Rounding a rare hit or miss to an endpoint would misstate the evidence.
export function percent(part, total) {
  if (!total) return '—'
  if (part > 0 && part * 1000 < total) return '<0.1%'
  if (part < total && (total - part) * 1000 < total) return '>99.9%'
  return format.format(part / total)
}
