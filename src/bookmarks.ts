import { quoteString } from './toml/encode.ts'
import { parse } from './toml/parse.ts'
import { TomlDateTime, TomlError, type TomlTable, type TomlValue } from './toml/types.ts'
import { decodeUtf8 } from './toml/utf8.ts'
import { check, flawText, indexOfSelector, normalized, refolder, type Flaw, type Selector } from './shared.js'

import type { Bookmark, Problem } from '../types'

type Decoded = {
  bookmarks: Bookmark[]
  problems: Problem[]
}

const FORMAT_RULES = [
  '[[bookmark]] ごとに label（必須。ボタンの文字）、send（必須）、folder（任意。省略するとバーに直接置く）を書く。ほかのキーやテーブルは書かない。',
  'label・send・folder は空にしない（空白だけも空）。label の前後の空白は読むときに落とす。',
  'folder は 1 段だけで、/ は使えない。同じフォルダの中でラベルを重複させない（前後の空白だけが違うものも重複）。バーの並びはファイルの順で、フォルダは中の項目が最初に出た位置に並ぶ。',
]

const SEND_RULES = [
  'send が "/名前" で始まり、名前が英数字・-・_・: だけなら、そのスラッシュコマンドとして実行し、"/" で始まらない send は文として送る（Enter まで）。"/" で始まってもコマンドでない send（"/foo/bar と…" のようなパス）は、ボタンからは送れず、入力欄が空なら入力欄に入れるだけになる。入力欄に書きかけがあると、設定の typedText によっては、送らずに書きかけの末尾に足す（"/名前" の send も文として足す）。',
  'send に {名前} があると、押したときに名前ごとの欄が出て、埋めた文をプレースホルダの無い send と同じに送るか足す。{ と } で囲んだ所は、間に {・}・改行を含まず、空白のほかの文字があればプレースホルダ（名前は前後の空白を落としたもの）。{} と空白だけのものは文のまま。波括弧そのもの（JSON やコード）は {{ と }} と書く。',
  '{名前} の欄に今のブランチ名から値を初めから入れるには、設定の branchPattern（試験的。「ブランチ名からプレースホルダに入れる正規表現」。既定は空で、何も入れない）に、名前付きキャプチャグループ (?<名前>…) を書く（例: (?:^|/)(?<issue>\\d+)[^/]*$ は feature/123-fix の 123 を {issue} に入れる）。値は (?<名前>…) の名前として書けるプレースホルダにだけ入る（{issue-id} や {PR 番号} には入らない）。',
  'send は改行で終わらない。末尾の改行は読むときにすべて落とすので、""" は次の行で閉じてよい。改行だけの send は空と同じ。',
]

export const HEADER = [
  'prompt-bookmarks のブックマーク。',
  'バーの「＋」「編集」や、編集画面からの取り込みで書き換えると、このファイルは丸ごと書き直されます（手で書いたコメントは残りません）。',
  'Claude に頼むと、Claude がこのファイルを直接書き換えます。直すときは下の決まりに従い、この先頭のコメントは残します。',
  '設定（addButton: 「＋」のボタン、editButton: 「編集」のボタン、hotkeys: 数字キー、typedText: 書きかけがあるときの動き、branchPattern: ブランチ名からプレースホルダに入れる正規表現）は /config の prompt-bookmarks で変えられます。コマンドからは claude plugin configure <id> --values-stdin で変えられます（値は JSON で標準入力に渡します。<id> は claude plugin list で分かります）。',
  ...FORMAT_RULES,
  ...SEND_RULES,
]
  .map(l => `# ${l}`)
  .join('\n')

// ファイルの項目でも下書きの項目でも同じ。
export const BOOKMARK_KEYS = new Set(['label', 'folder', 'send'])

const RANK = { table: 0, label: 1, send: 2, folder: 3, slash: 4, keys: 5, duplicate: 6 } as const

function nth(i: number): string {
  return `${i + 1} 番目の [[bookmark]]`
}

function where(i: number, label: unknown): string {
  return typeof label === 'string' && label !== '' ? `${nth(i)}（label ${JSON.stringify(label)}）` : nth(i)
}

function isTable(v: TomlValue): v is TomlTable {
  return typeof v === 'object' && v !== null && !Array.isArray(v) && !(v instanceof TomlDateTime)
}

export function decode(text: string): Decoded {
  const { entries, problems } = parseEntries(text)
  const read = entries.map((value, i) => readEntry(value, i))
  const rows = read.flatMap(r => (r.row === null ? [] : [r.row]))
  // readEntry が確かめるのは型だけ。ほかは check に任せる。編集画面も check を使う
  // ので、書いてよいものについて、ページとファイルで食い違わない。
  const flaws = check(
    rows.map(r => r.bookmark),
    new Set(rows.flatMap((r, j) => (r.wellTyped ? [] : [j]))),
  )
  // band はファイルの最初のエラーを出すので、readEntry と check の問題を合わせて、項目の順、
  // 次に RANK の順に並べる。
  const placed = [...read.flatMap(r => r.placed), ...flawProblems(rows, flaws)].sort((x, y) => x.entry - y.entry || x.rank - y.rank)
  const flawed = new Set(flaws.map(f => f.at))
  const bookmarks = rows.flatMap((r, j) => (!r.wellTyped || flawed.has(j) ? [] : [r.bookmark]))
  return { bookmarks, problems: [...problems, ...placed.map(x => x.problem)] }
}

type Placed = { entry: number; rank: number; problem: Problem }

type Row = { entry: number; where: string; wellTyped: boolean; bookmark: Bookmark }

function parseEntries(text: string): { entries: TomlValue[]; problems: Problem[] } {
  let doc: TomlTable
  try {
    doc = parse(text)
  } catch (e) {
    return { entries: [], problems: [{ severity: 'error', message: e instanceof TomlError ? e.message : String(e) }] }
  }
  const problems = Object.keys(doc)
    .filter(k => k !== 'bookmark')
    .map((k): Problem => ({ severity: 'warning', message: `[[bookmark]] の外に未知のキー "${k}" があります` }))
  const raw = doc.bookmark
  if (raw === undefined) return { entries: [], problems }
  if (!Array.isArray(raw)) return { entries: [], problems: [...problems, { severity: 'error', message: 'bookmark は [[bookmark]] のテーブルの配列で書いてください' }] }
  return { entries: raw, problems }
}

const STAND_IN = '-'

// 値が無いか型が違う項目も、ある値は確かめる。ほかの値は通る代わりの値（STAND_IN）に
// し、重複の検証と結果からは外す。
function readEntry(value: TomlValue, i: number): { row: Row | null; placed: Placed[] } {
  if (!isTable(value)) return { row: null, placed: [{ entry: i, rank: RANK.table, problem: { severity: 'error', message: `${nth(i)} がテーブルではありません` } }] }
  const at = where(i, value.label)
  const label = stringField(value, 'label', true)
  const send = stringField(value, 'send', true)
  const folder = stringField(value, 'folder', false)
  const placed: Placed[] = []
  for (const [key, field] of [['label', label], ['send', send], ['folder', folder]] as const) {
    if (field.why !== null) placed.push({ entry: i, rank: RANK[key], problem: { severity: 'error', message: `${at}: ${field.why}` } })
  }
  for (const k of Object.keys(value)) {
    if (!BOOKMARK_KEYS.has(k)) placed.push({ entry: i, rank: RANK.keys, problem: { severity: 'warning', message: `${at}: 未知のキー "${k}" があります` } })
  }
  const wellTyped = label.why === null && send.why === null && folder.why === null
  return { row: { entry: i, where: at, wellTyped, bookmark: normalized({ label: label.value ?? STAND_IN, folder: folder.value, send: send.value ?? STAND_IN }) }, placed }
}

function stringField(table: TomlTable, key: 'label' | 'send' | 'folder', required: boolean): { value: string | undefined; why: string | null } {
  const v = table[key]
  if (v === undefined) return { value: undefined, why: required ? `${key} がありません` : null }
  if (typeof v !== 'string') return { value: undefined, why: `${key} は文字列で書いてください` }
  return { value: v, why: null }
}

function flawProblems(rows: Row[], flaws: Flaw[]): Placed[] {
  return flaws.flatMap((f): Placed[] => {
    const row = rows[f.at]
    if (row === undefined) return []
    const why = `${row.where}: ${flawText(f)}`
    if (f.kind === 'empty') return [{ entry: row.entry, rank: RANK[f.field], problem: { severity: 'error', message: why } }]
    if (f.kind === 'slash') return [{ entry: row.entry, rank: RANK.slash, problem: { severity: 'error', message: `${why}（folder ${JSON.stringify(row.bookmark.folder)}。フォルダは 1 段だけ）` } }]
    const first = rows[f.first]
    return first === undefined ? [] : [{ entry: row.entry, rank: RANK.duplicate, problem: { severity: 'error', message: `${why}（${nth(first.entry)} と同じ）` } }]
  })
}

export function decodeBytes(bytes: Uint8Array): Decoded {
  const utf8 = decodeUtf8(bytes)
  if ('badOffset' in utf8) {
    return { bookmarks: [], problems: [{ severity: 'error', message: `UTF-8 として読めません（先頭から ${utf8.badOffset} バイトの所）` }] }
  }
  return decode(utf8.text)
}

export function hasError(problems: Problem[]): boolean {
  return problems.some(p => p.severity === 'error')
}

// ファイルは丸ごと書き直す。元の文の中の位置を追ってその場で書き換えると、書き換えを
// 誤ったときに、直せないファイルが残る。
export function encode(bookmarks: Bookmark[]): string {
  const parts = [HEADER]
  for (const b of bookmarks) {
    const lines = ['[[bookmark]]', `label = ${quoteString(b.label)}`]
    if (b.folder !== undefined) lines.push(`folder = ${quoteString(b.folder)}`)
    lines.push(`send = ${quoteString(b.send)}`)
    parts.push(lines.join('\n'))
  }
  return parts.join('\n\n') + '\n'
}

// slash は、Claude Code なら文として送るが、mod には送れない文。$.prompt.submit は
// "/" で始まる文を拒否する。
type Sent = { kind: 'command'; command: string; args: string } | { kind: 'submit'; text: string } | { kind: 'slash'; text: string }

// Claude Code とは送り方が違う。Claude Code は実在するパスで始まる文（"/tmp と…"）を
// 文として送るが、ここではコマンドとして試し、無いと言う。セッションのコマンドの一覧
// では見分けられない。一覧は別名（/quit、/cost）を含まないが、別名も実行できる。
export function sendAs(text: string): Sent {
  if (!text.startsWith('/')) return { kind: 'submit', text }
  const cmd = /^\/([A-Za-z0-9_:-]+)(?:\s+([\s\S]*))?$/.exec(text)
  if (cmd && cmd[1] !== undefined) return { kind: 'command', command: cmd[1], args: cmd[2] ?? '' }
  return { kind: 'slash', text }
}

function name(sel: Selector): string {
  return sel.folder ? `フォルダ「${sel.folder}」の「${sel.label}」` : `バーの「${sel.label}」`
}

type Change = { newLabel?: string; newFolder?: string; send?: string }

// add・update・remove の結果は、書く前に、呼ぶ側が encode して確かめる。
export function add(list: Bookmark[], b: Bookmark): Bookmark[] | string {
  if (indexOfSelector(list, b) >= 0) return `${name(b)}はもうあります`
  return [...list, b]
}

export function update(list: Bookmark[], sel: Selector, ch: Change): Bookmark[] | string {
  const i = indexOfSelector(list, sel)
  const old = list[i]
  if (old === undefined) return `${name(sel)}が見つかりません`
  const out = [...list]
  out[i] = { label: ch.newLabel ?? old.label, folder: old.folder, send: ch.send ?? old.send }
  return refolder(out, i, ch.newFolder === undefined ? old.folder : ch.newFolder === '' ? undefined : ch.newFolder)
}

export function remove(list: Bookmark[], sel: Selector): Bookmark[] | string {
  const i = indexOfSelector(list, sel)
  if (i < 0) return `${name(sel)}が見つかりません`
  return list.filter((_, j) => j !== i)
}
