// 改行を含む文は複数行の basic string にし、閉じの区切りを最後の文字のすぐ後に置く。
// 次の行に置くと、値の末尾に改行が足される。
export function quoteString(s: string): string {
  const multiline = s.includes('\n')
  let b = multiline ? '"""\n' : '"'
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    if (c === undefined) {
      break
    }
    const code = c.charCodeAt(0)
    if (c === '"') {
      b += '\\"'
    } else if (c === '\\') {
      b += '\\\\'
    } else if (c === '\n') {
      b += multiline ? '\n' : '\\n'
    } else if (c === '\r') {
      b += multiline && s[i + 1] === '\n' ? '\r' : '\\r'
    } else if (c === '\t') {
      b += '\t'
    } else if (code < 0x20 || code === 0x7f) {
      b += '\\u' + code.toString(16).toUpperCase().padStart(4, '0')
    } else {
      b += c
    }
  }
  return b + (multiline ? '"""' : '"')
}
