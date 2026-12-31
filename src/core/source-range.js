// @ts-check
// Translate the checkpoint's inclusive line range into the same UTF-16 offsets
// used by library_search without splitting a multi-megabyte book into lines.
/** @param {string} content @param {{ startLine?: number, endLine?: number }} source */
export function sourceRange(content, { startLine, endLine: last }) {
  if (!startLine) return
  const endLine = last ?? startLine
  const breaks = /\r\n?|\n/g
  let start = 0
  for (let line = 1; line <= endLine; line++) {
    if (line === startLine) start = breaks.lastIndex
    const next = breaks.exec(content)
    if (line === endLine) return { start, end: next?.index ?? content.length, line: startLine, endLine }
    if (!next) return
  }
}
