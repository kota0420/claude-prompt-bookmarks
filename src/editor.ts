import { BOOKMARK_KEYS } from './bookmarks.ts'
import { draftItem } from './shared.js'
import type { Bookmark } from '../types'

// 編集ページに入れる順。最後のものがすぐに動くので、どれも、それを使うものより前に
// 置く。
export const PAGE_MODULES = ['src/shared.js', 'src/editor/model.js', 'src/editor/page.js'] as const
export const PAGE_TEMPLATE = 'src/editor/index.html'
export const SCRIPT_MARK = '<!-- prompt-bookmarks:script -->'

const RELATIVE_IMPORT = /^import \{[\w\s,]+\} from '\.{1,2}\/[\w./-]+'$/
const IMPORT_END = /from '[^']*'$/
const TOP_LEVEL_NAME = /^(?:export\s+)?(?:async\s+)?(?:function\*?|const|let|var|class)\s+([A-Za-z_$][\w$]*)/
const TOP_LEVEL_BINDING = /^(?:export\s+)?(?:const|let|var)\s/

// JSDoc の型（import('./x.js') と書く）に検証が引っかからないように、コメントを
// 除く。文字列の中の "//" でも、そこで行を切ってしまう。
function code(line: string): string {
  if (/^\s*(\*|\/\*|\/\/)/.test(line)) return ''
  return line.replace(/\/\*.*?\*\//g, '').replace(/\/\/.*$/, '')
}

// 括弧の中や文字列の中のカンマは、呼び出し・オブジェクト・文字列のもの。その外の
// カンマは、宣言の行で 2 つ目の名前を始める。
function bindsTwo(line: string): boolean {
  let depth = 0
  let quote = ''
  for (let i = 0; i < line.length; i++) {
    const c = line[i]
    if (c === undefined) break
    if (quote) {
      if (c === '\\') i++
      else if (c === quote) quote = ''
    } else if (c === "'" || c === '"' || c === '`') quote = c
    else if ('([{'.includes(c)) depth++
    else if (')]}'.includes(c)) depth--
    else if (c === ',' && depth === 0) return true
  }
  return false
}

// 編集ページは 1 つのファイルとして公開する（ファイルを増やすと、セッションの作業の
// 場所に置くことになる）。そのため、モジュール同士の import を取り除き、残りを 1 つの
// スコープで動かす。それで意味が変わるものは、書き換えずにエラーにする。
export function assemble(template: string, modules: { path: string; text: string }[]): string | { error: string } {
  if (template.split(SCRIPT_MARK).length !== 2) return { error: `ページのテンプレートには ${SCRIPT_MARK} が 1 つだけ要ります` }
  const declaredIn = new Map<string, string>()
  const parts: string[] = []
  for (const m of modules) {
    const body = moduleBody(m, declaredIn)
    if (typeof body !== 'string') return body
    parts.push(`// ${m.path}\n${body}`)
  }
  return template.replace(SCRIPT_MARK, () => `<script type="module">\n${parts.join('\n')}\n</script>`)
}

function moduleBody(m: { path: string; text: string }, declaredIn: Map<string, string>): string | { error: string } {
  if (/<\/script/i.test(m.text)) return { error: `${m.path}: "</script" があると、ページのスクリプトがそこで終わります` }
  const kept: string[] = []
  const lines = m.text.split('\n')
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (line === undefined) break
    if (/^import\b/.test(line)) {
      let end = i
      while (end < lines.length - 1 && !IMPORT_END.test(lines[end] ?? '')) end++
      const statement = lines.slice(i, end + 1).join('\n')
      if (!RELATIVE_IMPORT.test(statement) || /\bas\b/.test(statement)) {
        return { error: `${m.path}: 取り除ける import は "import { a, b } from './x.js'" の形だけです: ${statement}` }
      }
      i = end
      continue
    }
    const refused = lineRefusal(m.path, line)
    if (refused !== null) return refused
    const name = TOP_LEVEL_NAME.exec(line)?.[1]
    if (name !== undefined) {
      const other = declaredIn.get(name)
      if (other !== undefined) return { error: `${m.path}: "${name}" は ${other} でも宣言されています` }
      declaredIn.set(name, m.path)
    }
    kept.push(line)
  }
  return kept.join('\n')
}

function lineRefusal(path: string, line: string): { error: string } | null {
  if (/^\s*import\b/.test(line)) return { error: `${path}: トップレベルに無い import は取り除けません: ${line}` }
  if (/\bimport\s*\(/.test(code(line))) return { error: `${path}: 動的な import はページに入れられません: ${line}` }
  if (TOP_LEVEL_BINDING.test(line) && (/^(?:export\s+)?(?:const|let|var)\s+[[{]/.test(line) || bindsTwo(code(line)))) {
    return { error: `${path}: トップレベルの宣言は、名前の衝突が分かるように 1 つの名前だけにしてください: ${line}` }
  }
  if (/^\s*export\s*(\{|\*|default\b)/.test(line)) return { error: `${path}: export の並びや default は、1 つのスコープの中で衝突します: ${line}` }
  return null
}

// editor.json の中身。url は mod が作った編集ページ、local はそのために mod が
// 組み立てたページの sha256（hooks/editor.tsx の republish を参照）。
export type EditorRecord = { url: string; local: string }

export function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

export function readRecord(text: string): EditorRecord | string {
  let v: unknown
  try {
    v = JSON.parse(text)
  } catch {
    return 'JSON として読めません'
  }
  if (!isObject(v) || typeof v.url !== 'string' || typeof v.local !== 'string') return '文字列の url と local がありません'
  return { url: v.url, local: v.local }
}

export type Denial = { tool: 'Artifact' | 'ArtifactData'; action: string; why: string }

export function deniedText(d: Denial): string {
  const why = d.why.trim() === '' ? '' : `（${d.why}）`
  return `claude.ai につなぐツール（${d.tool} の ${d.action}）が拒否されました${why}`
}

// 下書きはストアの利用者ごとの場所に置く。アーティファクトの持ち主を含め、ほかの利用者は
// 読めない（組織の管理者が取得できる場合は README の注意）。正本はファイルのまま。
export const DRAFT = { collection: 'data/users/me', doc_id: 'bookmarks' } as const

// 編集ページの公開に付けるもの。db は下書きのストア、user は見ている人で、DRAFT の
// 場所に要る。
export const DECLARATION = { db: {}, user: {} }

// get の結果の文から下書きを読む。構造化された結果には、下書きの中身が入らない。
// 文の中では、同じ id の 2 つの区切り行の間に、1 行の JSON として入っている。
export function parseDraft(text: string, version: number | undefined): { data: unknown } | { refused: string } {
  const m = /^=== BEGIN ARTIFACT DB (\S+) [^\n]*\n([^\n]*)\n=== END ARTIFACT DB (\S+) ===$/m.exec(text)
  if (!m || m[2] === undefined || m[1] !== m[3]) return { refused: '読み込みの結果の、下書きがあるはずの所に下書きがありません' }
  let doc: unknown
  try {
    doc = JSON.parse(m[2])
  } catch {
    return { refused: '下書きが JSON として読めません' }
  }
  if (!isObject(doc) || doc.id !== DRAFT.doc_id || doc.version !== version) return { refused: '読み込んだ下書きが、読もうとしたものと違います' }
  return { data: doc.data }
}

// 受けるのは編集ページが書く形だけ。取り込みはこの下書きから利用者のファイルを書くの
// で、ほかの形を受けると、余計なものは黙ってファイルから落ち、足りない項目は
// ブックマークにならない。項目は書く所でなく読む所で整える（draftItem）。理由は 2 つ:
// watch の終わりと「画面で編集」も下書きをファイルと比べる。開いたままの古いページは、
// 新しいページなら書かない値を保存する。
export function draftOf(data: unknown): { base: string; items: Bookmark[] } | string {
  if (!isObject(data)) return '下書きがオブジェクトではありません'
  const extra = Object.keys(data).filter(k => k !== 'base' && k !== 'items')
  if (extra.length > 0) return `下書きに余計なキーがあります: ${extra.join(', ')}`
  if (typeof data.base !== 'string' || !Array.isArray(data.items)) return '下書きに base か items がありません'
  const items: Bookmark[] = []
  for (const [i, x] of data.items.entries()) {
    const b = draftItem(x)
    if (b === 'object') return `${i + 1} 番目の項目がオブジェクトではありません`
    const more = Object.keys(x ?? {}).filter(k => !BOOKMARK_KEYS.has(k))
    if (more.length > 0) return `${i + 1} 番目の項目に余計なキーがあります: ${more.join(', ')}`
    if (b === 'text') return `${i + 1} 番目の項目に文字列の label か send がありません`
    if (b === 'folder') return `${i + 1} 番目の項目の folder が文字列ではありません`
    items.push(b)
  }
  return { base: data.base, items }
}
