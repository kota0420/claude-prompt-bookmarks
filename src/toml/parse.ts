import { TomlDateTime, TomlError, type LocalDate, type LocalTime, type TomlTable, type TomlValue } from './types.ts'

type TableKind = 'implicit' | 'header' | 'dotted' | 'inline'

type DottedKey = { parents: string[]; last: string }

// implicit は [header] の親としてだけ作られたテーブルで、後でそれ自身の [header] で 1 度だけ
// 定義できる。
class Table {
  vals = new Map<string, Node>()
  constructor(public kind: TableKind) {}

  // インラインテーブルは、中のテーブルも含めて、書いた後は閉じる。
  freeze(): void {
    this.kind = 'inline'
    for (const v of this.vals.values()) {
      if (v instanceof Table) {
        v.freeze()
      }
    }
  }
}

// [[header]] で作った配列。値として書いた配列は Node[] で、[[header]] で足せない。
class TableArray {
  constructor(public tables: Table[]) {}
}

type Node = Table | TableArray | Node[] | Exclude<TomlValue, TomlValue[] | TomlTable>

function exportNode(n: Node): TomlValue {
  if (n instanceof Table) {
    return exportTable(n)
  }
  if (n instanceof TableArray) {
    return n.tables.map(exportTable)
  }
  if (Array.isArray(n)) {
    return n.map(exportNode)
  }
  return n
}

function exportTable(t: Table): TomlTable {
  // プロトタイプを null にして、"__proto__" などのキーもふつうのキーにする。
  const out: TomlTable = Object.create(null)
  for (const [k, v] of t.vals) {
    out[k] = exportNode(v)
  }
  return out
}

class Failure {
  constructor(readonly error: TomlError) {}
}

const isDigit = (c: string) => c >= '0' && c <= '9'
const isBare = (c: string) => (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || isDigit(c) || c === '_' || c === '-'
const isControl = (c: string) => {
  const code = c.charCodeAt(0)
  return code < 0x20 || code === 0x7f
}
const isTokenChar = (c: string) => isBare(c) || c === '+' || c === '.' || c === ':'

export function parse(src: string): TomlTable {
  return new Parser(src).run()
}

class Parser {
  pos = 0
  line = 1
  lineStart = 0
  root = new Table('header')
  cur = this.root

  constructor(readonly src: string) {}

  run(): TomlTable {
    try {
      if (this.src.startsWith('\uFEFF')) {
        this.pos = 1
        this.lineStart = 1
      }
      while (!this.eof()) {
        this.skipSpace()
        if (this.eof()) {
          break
        }
        const c = this.peek()
        if (c === '#') {
          this.comment()
        } else if (c === '\n' || c === '\r') {
          // 改行は endOfLine が扱う
        } else if (c === '[') {
          this.tableHeader()
        } else {
          this.keyValue(this.cur)
        }
        this.endOfLine()
      }
    } catch (e) {
      if (e instanceof Failure) {
        throw e.error
      }
      throw e
    }
    return exportTable(this.root)
  }

  fail(reason: string): never {
    const col = [...this.src.slice(this.lineStart, Math.min(this.pos, this.src.length))].length + 1
    throw new Failure(new TomlError(this.line, col, reason))
  }

  eof(): boolean {
    return this.pos >= this.src.length
  }

  peek(off = 0): string {
    return this.src[this.pos + off] ?? ''
  }

  startsWith(s: string): boolean {
    return this.src.startsWith(s, this.pos)
  }

  skipSpace(): void {
    while (!this.eof() && (this.peek() === ' ' || this.peek() === '\t')) {
      this.pos++
    }
  }

  newline(): boolean {
    if (this.eof()) {
      return false
    }
    const c = this.peek()
    if (c === '\n') {
      this.pos++
    } else if (c === '\r') {
      if (this.peek(1) !== '\n') {
        this.fail('LF の続かない CR があります')
      }
      this.pos += 2
    } else {
      return false
    }
    this.line++
    this.lineStart = this.pos
    return true
  }

  endOfLine(): void {
    this.skipSpace()
    if (!this.eof() && this.peek() === '#') {
      this.comment()
    }
    if (!this.eof() && !this.newline()) {
      this.fail('行の終わりに余計な文字があります')
    }
  }

  comment(): void {
    this.pos++
    while (!this.eof()) {
      const c = this.peek()
      if (c === '\n' || (c === '\r' && this.peek(1) === '\n')) {
        return
      }
      if (isControl(c) && c !== '\t') {
        this.fail('コメントに制御文字があります')
      }
      this.pos++
    }
  }

  // 配列の中でだけ使う。
  skipBlank(): void {
    for (;;) {
      this.skipSpace()
      if (this.eof()) {
        return
      }
      if (this.peek() === '#') {
        this.comment()
        continue
      }
      if (!this.newline()) {
        return
      }
    }
  }

  key(): DottedKey {
    const parents: string[] = []
    let last = this.simpleKey()
    for (;;) {
      this.skipSpace()
      if (this.eof() || this.peek() !== '.') {
        return { parents, last }
      }
      this.pos++
      this.skipSpace()
      parents.push(last)
      last = this.simpleKey()
    }
  }

  simpleKey(): string {
    if (this.eof()) {
      this.fail('キーがありません')
    }
    if (this.peek() === '"') {
      if (this.startsWith('"""')) {
        this.fail('複数行の文字列はキーにできません')
      }
      return this.basicString()
    }
    if (this.peek() === "'") {
      if (this.startsWith("'''")) {
        this.fail('複数行の文字列はキーにできません')
      }
      return this.literalString()
    }
    const start = this.pos
    while (!this.eof() && isBare(this.peek())) {
      this.pos++
    }
    if (start === this.pos) {
      this.fail('キーがありません')
    }
    return this.src.slice(start, this.pos)
  }

  keyValue(t: Table): void {
    const keys = this.key()
    this.skipSpace()
    if (this.eof() || this.peek() !== '=') {
      this.fail('キーの後に = がありません')
    }
    this.pos++
    this.skipSpace()
    const v = this.value()
    this.assign(t, keys, v)
  }

  assign(t: Table, { parents, last }: DottedKey, v: Node): void {
    for (const k of parents) {
      const c = t.vals.get(k)
      if (c === undefined) {
        const nt = new Table('dotted')
        t.vals.set(k, nt)
        t = nt
      } else if (c instanceof Table) {
        if (c.kind === 'header' || c.kind === 'inline') {
          this.fail(`テーブル ${JSON.stringify(k)} には、ドットでつないだキーでキーを足せません`)
        }
        if (c.kind === 'implicit') {
          c.kind = 'dotted'
        }
        t = c
      } else {
        this.fail(`キー ${JSON.stringify(k)} がテーブルではありません`)
      }
    }
    if (t.vals.has(last)) {
      this.fail(`キー ${JSON.stringify(last)} が重複しています`)
    }
    t.vals.set(last, v)
  }

  tableHeader(): void {
    const array = this.startsWith('[[')
    this.pos += array ? 2 : 1
    this.skipSpace()
    const { parents, last } = this.key()
    this.skipSpace()
    const closing = array ? ']]' : ']'
    if (!this.startsWith(closing)) {
      this.fail(`テーブルのヘッダーが ${closing} で閉じていません`)
    }
    this.pos += closing.length

    let t = this.root
    for (const k of parents) {
      const c = t.vals.get(k)
      if (c === undefined) {
        const nt = new Table('implicit')
        t.vals.set(k, nt)
        t = nt
      } else if (c instanceof Table) {
        if (c.kind === 'inline') {
          this.fail(`インラインテーブル ${JSON.stringify(k)} には、後からテーブルを足せません`)
        }
        t = c
      } else if (c instanceof TableArray) {
        const latest = c.tables[c.tables.length - 1]
        if (latest === undefined) {
          this.fail(`キー ${JSON.stringify(k)} がテーブルではありません`)
        }
        t = latest
      } else {
        this.fail(`キー ${JSON.stringify(k)} がテーブルではありません`)
      }
    }
    const existing = t.vals.get(last)
    if (array) {
      const nt = new Table('header')
      if (existing === undefined) {
        t.vals.set(last, new TableArray([nt]))
      } else if (existing instanceof TableArray) {
        existing.tables.push(nt)
      } else {
        this.fail(`キー ${JSON.stringify(last)} がテーブルの配列ではありません`)
      }
      this.cur = nt
      return
    }
    if (existing === undefined) {
      const nt = new Table('header')
      t.vals.set(last, nt)
      this.cur = nt
    } else if (existing instanceof Table) {
      if (existing.kind !== 'implicit') {
        this.fail(`テーブル ${JSON.stringify(last)} はもうあります`)
      }
      existing.kind = 'header'
      this.cur = existing
    } else {
      this.fail(`キー ${JSON.stringify(last)} はもうあります`)
    }
  }

  value(): Node {
    if (this.eof()) {
      this.fail('値がありません')
    }
    switch (this.peek()) {
      case '"':
        return this.startsWith('"""') ? this.multilineBasicString() : this.basicString()
      case "'":
        return this.startsWith("'''") ? this.multilineLiteralString() : this.literalString()
      case '[':
        return this.array()
      case '{':
        return this.inlineTable()
      case 't':
        if (this.startsWith('true') && this.atDelimiter(4)) {
          this.pos += 4
          return true
        }
        break
      case 'f':
        if (this.startsWith('false') && this.atDelimiter(5)) {
          this.pos += 5
          return false
        }
        break
    }
    return this.scalarToken()
  }

  atDelimiter(off: number): boolean {
    const c = this.peek(off)
    return c === '' || ' \t,]}#\n\r'.includes(c)
  }

  scalarToken(): Node {
    const start = this.pos
    while (!this.eof() && isTokenChar(this.peek())) {
      this.pos++
    }
    let tok = this.src.slice(start, this.pos)
    // 日付の後に空白と時刻が続くものは、1 つの日時（ローカルかオフセット付き）。
    if (isDate(tok) && this.peek() === ' ' && isDigit(this.peek(1)) && isDigit(this.peek(2)) && this.peek(3) === ':') {
      this.pos++
      while (!this.eof() && isTokenChar(this.peek())) {
        this.pos++
      }
      tok = this.src.slice(start, this.pos)
    }
    if (tok === '') {
      this.pos = start
      this.fail('値がありません')
    }
    if (isDate(tok.slice(0, 10)) || (tok.length >= 3 && tok[2] === ':')) {
      const v = parseDateTime(tok)
      if (v === undefined) {
        this.pos = start
        this.fail(`${JSON.stringify(tok)} は日時として読めません`)
      }
      return v
    }
    const n = parseNumber(tok)
    if (n === undefined) {
      this.pos = start
      this.fail(`${JSON.stringify(tok)} は値として読めません`)
    }
    return n
  }

  array(): Node[] {
    this.pos++
    const out: Node[] = []
    for (;;) {
      this.skipBlank()
      if (this.eof()) {
        this.fail('配列が閉じていません')
      }
      if (this.peek() === ']') {
        this.pos++
        return out
      }
      out.push(this.value())
      this.skipBlank()
      if (this.eof()) {
        this.fail('配列が閉じていません')
      }
      if (this.peek() === ',') {
        this.pos++
      } else if (this.peek() === ']') {
        this.pos++
        return out
      } else {
        this.fail('配列の値の後に , か ] がありません')
      }
    }
  }

  inlineTable(): Table {
    this.pos++
    const t = new Table('dotted')
    this.skipSpace()
    if (!this.eof() && this.peek() === '}') {
      this.pos++
      t.freeze()
      return t
    }
    for (;;) {
      this.skipSpace()
      this.keyValue(t)
      this.skipSpace()
      if (this.eof()) {
        this.fail('インラインテーブルが閉じていません')
      }
      if (this.peek() === ',') {
        this.pos++
        this.skipSpace()
        if (!this.eof() && this.peek() === '}') {
          this.fail('インラインテーブルの最後の値の後に , は書けません')
        }
      } else if (this.peek() === '}') {
        this.pos++
        t.freeze()
        return t
      } else {
        this.fail('インラインテーブルの値の後に , か } がありません')
      }
    }
  }

  basicString(): string {
    this.pos++
    let b = ''
    for (;;) {
      if (this.eof()) {
        this.fail('文字列が閉じていません')
      }
      const c = this.peek()
      if (c === '"') {
        this.pos++
        return b
      } else if (c === '\\') {
        b += this.escape()
      } else if (c === '\n' || c === '\r') {
        this.fail('1 行の文字列の中に改行があります')
      } else if (isControl(c) && c !== '\t') {
        this.fail('文字列に制御文字があります')
      } else {
        b += c
        this.pos++
      }
    }
  }

  escape(): string {
    this.pos++
    if (this.eof()) {
      this.fail('エスケープが途中で終わっています')
    }
    const c = this.peek()
    this.pos++
    const simple: Record<string, string> = { b: '\b', t: '\t', n: '\n', f: '\f', r: '\r', '"': '"', '\\': '\\' }
    const plain = simple[c]
    if (plain !== undefined) {
      return plain
    }
    if (c === 'u' || c === 'U') {
      const n = c === 'u' ? 4 : 8
      const hex = this.src.slice(this.pos, this.pos + n)
      if (hex.length < n || !/^[0-9A-Fa-f]+$/.test(hex)) {
        this.fail('\\u の後には 4 桁、\\U の後には 8 桁の 16 進の数字を書いてください')
      }
      const cp = parseInt(hex, 16)
      if (cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) {
        this.fail('\\u・\\U のエスケープの値が文字ではありません')
      }
      this.pos += n
      return String.fromCodePoint(cp)
    }
    this.pos--
    this.fail(`\\${c} というエスケープはありません`)
  }

  // TOML は末尾に引用符を 5 つまで許すので、閉じの区切りの前の余った引用符（2 つまで）
  // は中身に入る。その数を返す。
  multilineEnd(q: string): number | undefined {
    let n = 0
    while (this.peek(n) === q) {
      n++
    }
    if (n < 3) {
      return undefined
    }
    if (n > 5) {
      this.fail('複数行の文字列の終わりの引用符が多すぎます')
    }
    this.pos += n
    return n - 3
  }

  multilineBasicString(): string {
    this.pos += 3
    this.newline()
    let b = ''
    for (;;) {
      if (this.eof()) {
        this.fail('複数行の文字列が閉じていません')
      }
      const c = this.peek()
      if (c === '"') {
        const extra = this.multilineEnd('"')
        if (extra !== undefined) {
          return b + '"'.repeat(extra)
        }
        b += c
        this.pos++
      } else if (c === '\\') {
        if (this.lineEndingBackslash()) {
          continue
        }
        b += this.escape()
      } else if (c === '\n' || c === '\r') {
        const start = this.pos
        this.newline()
        b += this.src.slice(start, this.pos)
      } else if (isControl(c) && c !== '\t') {
        this.fail('文字列に制御文字があります')
      } else {
        b += c
        this.pos++
      }
    }
  }

  lineEndingBackslash(): boolean {
    let i = this.pos + 1
    while (i < this.src.length && (this.src[i] === ' ' || this.src[i] === '\t')) {
      i++
    }
    if (i >= this.src.length || (this.src[i] !== '\n' && this.src[i] !== '\r')) {
      return false
    }
    this.pos = i
    for (;;) {
      this.skipSpace()
      if (!this.newline()) {
        return true
      }
    }
  }

  literalString(): string {
    this.pos++
    const start = this.pos
    for (;;) {
      if (this.eof()) {
        this.fail('文字列が閉じていません')
      }
      const c = this.peek()
      if (c === "'") {
        const s = this.src.slice(start, this.pos)
        this.pos++
        return s
      }
      if (c === '\n' || c === '\r') {
        this.fail('1 行の文字列の中に改行があります')
      }
      if (isControl(c) && c !== '\t') {
        this.fail('文字列に制御文字があります')
      }
      this.pos++
    }
  }

  multilineLiteralString(): string {
    this.pos += 3
    this.newline()
    let b = ''
    for (;;) {
      if (this.eof()) {
        this.fail('複数行の文字列が閉じていません')
      }
      const c = this.peek()
      if (c === "'") {
        const extra = this.multilineEnd("'")
        if (extra !== undefined) {
          return b + "'".repeat(extra)
        }
        b += c
        this.pos++
      } else if (c === '\n' || c === '\r') {
        const start = this.pos
        this.newline()
        b += this.src.slice(start, this.pos)
      } else if (isControl(c) && c !== '\t') {
        this.fail('文字列に制御文字があります')
      } else {
        b += c
        this.pos++
      }
    }
  }
}

function allDigits(s: string): boolean {
  return s !== '' && [...s].every(isDigit)
}

function isDate(s: string): boolean {
  return s.length === 10 && s[4] === '-' && s[7] === '-' && allDigits(s.slice(0, 4)) && allDigits(s.slice(5, 7)) && allDigits(s.slice(8, 10))
}

function validDigits(s: string, ok: (c: string) => boolean): boolean {
  if (s === '' || s[0] === '_' || s[s.length - 1] === '_' || s.includes('__')) {
    return false
  }
  return [...s].every(c => c === '_' || ok(c))
}

const INT64_MIN = -(2n ** 63n)
const INT64_MAX = 2n ** 63n - 1n

function parseNumber(s: string): bigint | number | undefined {
  switch (s) {
    case 'inf':
    case '+inf':
      return Infinity
    case '-inf':
      return -Infinity
    case 'nan':
    case '+nan':
    case '-nan':
      return NaN
  }
  const radix = s[1]
  if (s.length > 2 && s[0] === '0' && radix !== undefined && 'xob'.includes(radix)) {
    const digits = s.slice(2)
    const ok =
      s[1] === 'x'
        ? (c: string) => /[0-9a-fA-F]/.test(c)
        : s[1] === 'o'
          ? (c: string) => c >= '0' && c <= '7'
          : (c: string) => c === '0' || c === '1'
    if (!validDigits(digits, ok)) {
      return undefined
    }
    const n = BigInt('0' + s[1] + digits.replaceAll('_', ''))
    return n <= INT64_MAX ? n : undefined
  }
  let body = s
  if (body[0] === '+' || body[0] === '-') {
    body = body.slice(1)
  }
  const m = /[.eE]/.exec(body)
  const intPart = m ? body.slice(0, m.index) : body
  let rest = m ? body.slice(m.index) : ''
  if (!validDigits(intPart, isDigit) || (intPart.length > 1 && intPart[0] === '0')) {
    return undefined
  }
  if (rest === '') {
    const n = BigInt(s.replaceAll('_', ''))
    return n >= INT64_MIN && n <= INT64_MAX ? n : undefined
  }
  if (rest[0] === '.') {
    let frac = rest.slice(1)
    const e = /[eE]/.exec(frac)
    if (e) {
      rest = frac.slice(e.index)
      frac = frac.slice(0, e.index)
    } else {
      rest = ''
    }
    if (!validDigits(frac, isDigit)) {
      return undefined
    }
  }
  if (rest !== '') {
    let exp = rest.slice(1)
    if (exp[0] === '+' || exp[0] === '-') {
      exp = exp.slice(1)
    }
    if (!validDigits(exp, isDigit)) {
      return undefined
    }
  }
  const f = Number(s.replaceAll('_', ''))
  return Number.isNaN(f) ? undefined : f
}

function parseDateTime(s: string): TomlDateTime | undefined {
  if (isDate(s)) {
    const d = parseDate(s)
    return d && new TomlDateTime('local-date', d, undefined, undefined)
  }
  if (s.length > 10 && isDate(s.slice(0, 10))) {
    const d = parseDate(s.slice(0, 10))
    const sep = s[10]
    if (!d || sep === undefined || !'Tt '.includes(sep)) {
      return undefined
    }
    const t = parseTime(s.slice(11))
    if (!t) {
      return undefined
    }
    if (t.rest === '') {
      return new TomlDateTime('local-datetime', d, t.time, undefined)
    }
    const off = parseOffset(t.rest)
    return off === undefined ? undefined : new TomlDateTime('offset-datetime', d, t.time, off)
  }
  const t = parseTime(s)
  return t && t.rest === '' ? new TomlDateTime('local-time', undefined, t.time, undefined) : undefined
}

function daysIn(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

function parseDate(s: string): LocalDate | undefined {
  const year = Number(s.slice(0, 4))
  const month = Number(s.slice(5, 7))
  const day = Number(s.slice(8, 10))
  if (month < 1 || month > 12 || day < 1 || day > daysIn(year, month)) {
    return undefined
  }
  return { year, month, day }
}

function parseTime(s: string): { time: LocalTime; rest: string } | undefined {
  if (s.length < 8 || s[2] !== ':' || s[5] !== ':' || !allDigits(s.slice(0, 2)) || !allDigits(s.slice(3, 5)) || !allDigits(s.slice(6, 8))) {
    return undefined
  }
  const hour = Number(s.slice(0, 2))
  const minute = Number(s.slice(3, 5))
  const second = Number(s.slice(6, 8))
  // 60 はうるう秒のため（RFC 3339）。
  if (hour > 23 || minute > 59 || second > 60) {
    return undefined
  }
  let rest = s.slice(8)
  let nanosecond = 0
  if (rest[0] === '.') {
    let i = 1
    while (i < rest.length && isDigit(rest.charAt(i))) {
      i++
    }
    if (i === 1) {
      return undefined
    }
    // ナノ秒より細かい桁は切り捨てる（TOML の仕様が許す）。
    nanosecond = Number(rest.slice(1, i).slice(0, 9).padEnd(9, '0'))
    rest = rest.slice(i)
  }
  return { time: { hour, minute, second, nanosecond }, rest }
}

function parseOffset(s: string): number | undefined {
  if (s === 'Z' || s === 'z') {
    return 0
  }
  if (s.length !== 6 || (s[0] !== '+' && s[0] !== '-') || s[3] !== ':' || !allDigits(s.slice(1, 3)) || !allDigits(s.slice(4, 6))) {
    return undefined
  }
  const h = Number(s.slice(1, 3))
  const m = Number(s.slice(4, 6))
  if (h > 23 || m > 59) {
    return undefined
  }
  return (s[0] === '-' ? -1 : 1) * (h * 60 + m)
}
