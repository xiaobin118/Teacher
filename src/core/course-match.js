// Match a course request, not any text mentioning the identifier.
export function cs336Goal(goal) {
  return /^(?:(?:please\s+)?(?:help me (?:to )?)?(?:learn|study|start|install|resume)\s+|(?:请|帮我|带我|我想|我要)*(?:学习|学|安装|开始学习|继续学习)\s*)?(?:(?:stanford|斯坦福)\s*[-:·]?\s*)?cs[\s-]*336(?:\s*[-:：·]?\s*(?:language model(?:l)?ing from scratch|从零构建语言模型))?[.!。！]?$/i.test(goal?.trim() ?? '')
}
