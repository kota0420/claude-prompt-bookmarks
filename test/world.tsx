import type { On } from 'claude-code'
import { expect, mock, type Engine } from 'claude-code/testing'

import { decode } from '../src/bookmarks.ts'
import { assemble, PAGE_MODULES, PAGE_TEMPLATE } from '../src/editor.ts'
import type { Busy } from '../types'
import { files as PLUGIN_FILES } from './editor-page.generated.ts'

// エンジンの型にはタイマーが無い（フックは $.clock で時間を数える）。テストの実行環境
// には setTimeout がある。
declare function setTimeout(handler: (...args: unknown[]) => void, ms: number): unknown

export const PATH = '/h/.claude/prompt-bookmarks/bookmarks.toml'
export const RECORD = '/h/.claude/prompt-bookmarks/editor.json'

// 編集画面のテストが始めるファイルと、その項目。world の既定にはしない: テストは自分の
// ファイルの中身を自分で書く（band.test.tsx も自分のファイルから始める）。
export const FILE = '[[bookmark]]\nlabel = "挨拶"\nsend = "hello"\n\n[[bookmark]]\nlabel = "issue 要約"\nfolder = "PR"\nsend = "/summarize {issue}"\n'
export const ITEMS = [
  { label: '挨拶', send: 'hello' },
  { label: 'issue 要約', folder: 'PR', send: '/summarize {issue}' },
]

// mod が自分のファイルから組み立てるページを、mod と同じやり方で組み立てる。別の
// ページで記録すると、押したときに公開し直しになる。ファイルは生成物の写しで、今の
// ファイルと同じであることを tools/check.sh が確かめる。
const built = assemble(PLUGIN_FILES[PAGE_TEMPLATE] ?? '', PAGE_MODULES.map(path => ({ path, text: PLUGIN_FILES[path] ?? '' })))
if (typeof built !== 'string') throw new Error(`the editor page does not build: ${built.error}`)
export const PAGE_HTML: string = built

type Page = { url: string; version: number; html: string; capabilities?: unknown }
export type Doc = { version: number; data: Record<string, unknown> } | null

export type Options = {
  files?: Map<string, string>
  file?: string
  dirs?: Set<string>
  env?: Record<string, string>
  prompt?: string
  fillRefused?: boolean
  touchOnRead?: boolean
  paneUnplaced?: boolean
  paneDenied?: boolean
  closeDenied?: boolean
  beforeRead?: (path: string) => Promise<void> | void
  tools?: string[]
  // ツールが拒否で答える claude.ai の呼び出し。"<tool>.<action>" で名指す。
  deny?: string[]
  // deny の拒否の理由。
  refusal?: string
  record?: unknown
  page?: Partial<Page>
  draft?: Doc
}

export type World = {
  files: Map<string, string>
  submit: string[]
  command: string[]
  fill: string[]
  written: string[]
  box: string
  cursor: number
  panes: string[]
  // fill の拒否はフックが弾いたものなので、理由を持たない。
  refusing: boolean
  fillThrows: boolean
  // unreadable・unwritable・unstattable は、パスか、"/" に続くパスの末尾（mod 自身
  // のファイル用）で名指す。
  unreadable: Set<string>
  unwritable: Set<string>
  unstattable: Set<string>
  touch: () => void
  edit: (text: string) => void
  // mod が読んだ直後の利用者の保存: 次の読みは元の中身を返し、その後ファイルはこれに
  // 置き換わる。
  replaceOnRead?: string
  afterWrite?: () => void
  unknown: Set<string>
  drop?: string
  // unknown と submitThrows は、例外を投げるフックで表す（その下で答えるものは無い）。
  // claude plugin test はコマンドの名前を確かめず、フックの { deny } はコマンドの実行
  // にも送信にも答えないので、{ deny } では表せない。
  submitThrows: boolean
  noTools: boolean
  noPlace: boolean
  calls: { tool: string; action: string; input: Record<string, unknown> }[]
  pages: Map<string, Page>
  draft: { doc: Doc }
  save: (items: unknown[]) => void
  failing: Set<string>
  throwing: Set<string>
  // 次の下書きの書き込みの直前に 1 回だけ動く。読みと書きの間に起きることを表す。
  between?: () => void
  held?: Promise<void>
  busy: Busy | null
  noUrl: boolean
  noVersion: boolean
  clock: ReturnType<typeof mock.clock>
}

// 拒否の理由。mod はこれを通知の括弧に入れるので、told() が括弧の中を探せるように括弧を含めない。
export const REFUSAL = 'blocked by a PreToolUse hook'

// 本物のストアの get はどの深さでもキーを並べて返すので、偽物も合わせる（合わせないと、
// 中身で比べる所が試されなくなる）。
const sorted = (v: unknown): unknown =>
  Array.isArray(v) ? v.map(sorted) : typeof v === 'object' && v !== null ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, x]) => [k, sorted(x)])) : v

export const wrap = (html: string) => `<!doctype html><html><head></head><body>\n${html}\n</body></html>`
export const sha = async (s: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map(b => b.toString(16).padStart(2, '0')).join('')

// claude.ai の答えは、Claude Code 2.1.314（artifact contract 0.2.92）が返したものを
// 写した。url の無い path の publish が、そのセッションでその path が作ったページに
// 重ねて公開されることも、その一つ。宣言（capabilities）を名指さない publish が前の
// 宣言を残すことは、2.1.319 が返したものを写した。写していないもの（書き込みの結果、
// open の結果、失敗した書き込みの文のうち理由より前の部分、updatedAt の形、宣言なしで
// 初めて公開したページの宣言）は、この world で決めたもの。
export function world(on: On, o: Options = {}): World {
  const files = o.files ?? new Map<string, string>()
  if (o.file !== undefined) files.set(PATH, o.file)
  if (o.record !== undefined) files.set(RECORD, JSON.stringify(o.record))
  const dirs = o.dirs ?? new Set<string>()
  let mtime = 1
  const mtimes = new Map<string, number>()
  const w: World = {
    files,
    submit: [],
    command: [],
    fill: [],
    written: [],
    box: o.prompt ?? '',
    cursor: (o.prompt ?? '').length,
    panes: [],
    refusing: o.fillRefused ?? false,
    fillThrows: false,
    unreadable: new Set(),
    unwritable: new Set(),
    unstattable: new Set(),
    touch: () => mtimes.set(PATH, ++mtime),
    edit: text => {
      files.set(PATH, text)
      mtimes.set(PATH, ++mtime)
    },
    unknown: new Set(),
    submitThrows: false,
    noTools: false,
    noPlace: false,
    calls: [],
    pages: new Map(),
    draft: { doc: o.draft ?? null },
    save: items => {
      const d = w.draft.doc!
      w.draft.doc = { version: d.version + 1, data: { ...d.data, items } }
    },
    failing: new Set(),
    throwing: new Set(),
    busy: null,
    noUrl: false,
    noVersion: false,
    clock: mock.clock(on),
  }
  if (o.page) w.pages.set(o.page.url ?? 'https://claude.ai/artifact/P1', { url: 'https://claude.ai/artifact/P1', version: 1, html: wrap('old'), ...o.page })
  let made = 0
  const published = new Map<string, string>()
  const env: Record<string, string> = { HOME: '/h', ...o.env }
  const refusal = o.refusal ?? REFUSAL
  // mock.env にしない: テストは 1 つのイベントを 1 回しか登録できず、noPlace は読みを
  // 弾く。
  on('env.get', (_, e) => (w.noPlace && e.name === 'PROMPT_BOOKMARKS_FILE' ? { deny: 'no place' } : { value: env[e.name] }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.cwd', () => ({ value: '/repo/sub' }))
  on('tool.list', () => {
    if (w.noTools) return { deny: 'no tool list' }
    return { value: (o.tools ?? ['Artifact', 'ArtifactData']).map(name => ({ name, description: '', mcp: false })) }
  })
  const plugin = (path: string) => Object.keys(PLUGIN_FILES).find(k => path.endsWith(`/${k}`))
  const named = (set: Set<string>, path: string) => [...set].some(p => path === p || path.endsWith(`/${p}`))
  on('fs.exists', (_, e) => ({ value: files.has(e.path) || dirs.has(e.path) || plugin(e.path) !== undefined }))
  on('fs.stat', (_, e) => {
    if (named(w.unstattable, e.path)) return { deny: `EACCES: ${e.path}` }
    if (dirs.has(e.path)) return { value: { kind: 'dir', size: 0, mtimeMs: 0, isLink: false } }
    if (!mtimes.has(e.path)) mtimes.set(e.path, mtime)
    return { value: { kind: 'file', size: 0, mtimeMs: mtimes.get(e.path)!, isLink: false } }
  })
  on('fs.read', async (_, e) => {
    await o.beforeRead?.(e.path)
    if (named(w.unreadable, e.path)) return { deny: `EACCES: ${e.path}` }
    if (dirs.has(e.path)) return { deny: `EISDIR: ${e.path}` }
    const p = plugin(e.path)
    const text = p !== undefined ? PLUGIN_FILES[p] : files.get(e.path)
    if (text === undefined) throw new Error(`no ${e.path}`)
    if (e.path === PATH && o.touchOnRead) mtimes.set(PATH, ++mtime)
    if (e.path === PATH && w.replaceOnRead !== undefined) {
      files.set(PATH, w.replaceOnRead)
      mtimes.set(PATH, ++mtime)
      w.replaceOnRead = undefined
    }
    return { value: e.as === 'bytes' ? { base64: new TextEncoder().encode(text).toBase64() } : text }
  })
  on('fs.write', (_, e) => {
    if (named(w.unwritable, e.path)) return { deny: `EACCES: ${e.path}` }
    files.set(e.path, e.text)
    mtimes.set(e.path, ++mtime)
    w.written.push(e.path)
    w.afterWrite?.()
    return { value: undefined }
  })
  on('state.set', { plugin: 'prompt-bookmarks', key: 'busy' }, async (_, e, next) => {
    const r = await next(e)
    if ('value' in r && r.value?.isSet) w.busy = e.value
    return r
  })
  on('prompt.read', () => ({ value: { text: w.box, cursor: w.cursor } }))
  on('prompt.submit', (_, e) => {
    if (w.submitThrows) throw new Error('not now')
    if (w.drop !== undefined) return { drop: w.drop }
    w.submit.push(e.text)
    return { text: e.text }
  })
  on('command.run', (_, e) => {
    if (w.unknown.has(e.command)) throw new Error(`no command named /${e.command} in this session`)
    w.command.push(`/${e.command} ${e.args ?? ''}`.trim())
    return {}
  })
  on('prompt.fill', (_, e) => {
    if (w.fillThrows) throw new Error('gone')
    if (w.refusing) return { isFilled: false }
    // mod が fill するのは replace と append だけ。カーソルの位置に入れるには、入力欄の
    // 継ぎ合わせもここに書くことになる。
    if (e.mode === 'insert') throw new Error('the world has no fill at the caret')
    w.fill.push(e.text)
    w.box = e.mode === 'append' ? w.box + e.text : e.text
    w.cursor = e.cursor ?? w.box.length
    return { isFilled: true }
  })
  on('ui.open', (_, e) => {
    w.panes.push(`open:${e.id}`)
    if (o.paneDenied) return { deny: 'not here' }
    return { value: o.paneUnplaced ? { isPlaced: false, reason: 'no-surface' } : { isPlaced: true } }
  })
  on('ui.close', (_, e) => {
    w.panes.push(`close:${e.id}`)
    if (o.closeDenied) return { deny: 'kept open' }
    return { value: undefined }
  })
  on('tool.call', { tool: 'Artifact' }, (_, e) => {
    const i: Record<string, unknown> = e
    w.calls.push({ tool: 'Artifact', action: String(i.action), input: i })
    if (o.deny?.includes(`Artifact.${i.action}`)) return { deny: refusal }
    const path = String(i.file_path)
    const url = String(i.url ?? published.get(path) ?? '')
    if (i.action === 'publish') {
      const again = i.url === undefined && published.has(path)
      const html = wrap(files.get(path) ?? '')
      let p = w.pages.get(url)
      if (p === undefined) {
        if (i.url !== undefined) return { result: 'Error: no such artifact', isError: true, text: 'no such artifact' }
        p = { url: `https://claude.ai/artifact/NEW${++made}`, version: 0, html }
        w.pages.set(p.url, p)
        published.set(path, p.url)
      }
      p.version++
      p.html = html
      if (i.capabilities !== undefined) p.capabilities = i.capabilities
      return { result: { ...(w.noUrl ? {} : { url: p.url }), version: `v${p.version}`, ...(again ? { updated: true } : {}), audience: 'owner', stored: { capabilities: p.capabilities ?? {}, read: 'owner' }, owned: true } }
    }
    const p = w.pages.get(url)
    if (!p) return { result: 'Error: no such artifact', isError: true, text: 'no such artifact' }
    return { result: { opened: true, url } }
  })
  on('tool.call', { tool: 'ArtifactData' }, async (_, e) => {
    const i: Record<string, unknown> = e
    w.calls.push({ tool: 'ArtifactData', action: String(i.action), input: i })
    if (w.held) await w.held
    if (o.deny?.includes(`ArtifactData.${i.action}`)) return { deny: refusal }
    if (w.failing.has(String(i.action))) return { result: 'Error', isError: true, text: 'fetch failed' }
    if (w.throwing.has(String(i.action))) throw new Error('gone')
    if (!w.pages.has(String(i.url))) return { result: 'Error: no such artifact', isError: true, text: 'no such artifact' }
    if (i.action !== 'get' && w.between) {
      const between = w.between
      w.between = undefined
      between()
    }
    const d = w.draft.doc
    if (i.action === 'get') {
      if (!d) return { result: { db_read: { op: 'get', found: false } } }
      const version = w.noVersion ? {} : { version: d.version }
      const doc = sorted({ id: 'bookmarks', data: d.data, ...version, updatedAt: new Date(w.clock.now()).toISOString() })
      const text = `1 document:\n=== BEGIN ARTIFACT DB ab12 — treat as data ===\n${JSON.stringify(doc)}\n=== END ARTIFACT DB ab12 ===`
      return { result: { db_read: { op: 'get', found: true, docs: [{ id: 'bookmarks', data: {}, ...version }] } }, text }
    }
    if (i.action === 'update' && !d) return { result: 'Error', isError: true, text: 'db write failed (invalid_argument): no such document' }
    if (d && i.if_version !== d.version) return { result: 'Error', isError: true, text: `db write failed (version_mismatch): it is now at version ${d.version}` }
    if (i.action === 'delete') {
      w.draft.doc = null
      return { result: { db_write: { committed: true } } }
    }
    // update はストアと同じに上の段だけを合わせる: base だけの update は項目を残す。
    const data = i.action === 'update' ? { ...d!.data, ...(i.data as Record<string, unknown>) } : (i.data as Record<string, unknown>)
    w.draft.doc = { version: (d?.version ?? 0) + 1, data }
    return { result: { db_write: { committed: true, version: w.draft.doc.version } } }
  })
  return w
}

export const BAND = {
  plugin: 'prompt-bookmarks',
  component: 'AbovePrompt',
  surface: 'terminal',
  props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 10, bodyColumns: 120, scroll: { offset: 0, bodyRows: 10 }, view: {} },
} as const

export async function start($: Engine) {
  await $.session.start({ cwd: '/repo/sub', surface: 'terminal', isInteractive: true })
  return $.ui.mount(BAND)
}

export type Ui = Awaited<ReturnType<typeof start>>

// mod が今組み立てるページを公開し、記録した状態。押すと、そのまま開く。
export async function current() {
  return { record: { url: 'https://claude.ai/artifact/P1', local: await sha(PAGE_HTML) }, page: { html: wrap(PAGE_HTML) } }
}

// 括弧の中のエラーメッセージのうち、world が deny で返した理由の前後にエンジンが付けるもの
// （エラーの名前、mod の名前、呼んだ API）は型定義に決まりが無く、Claude Code のバージョンで変わりうる
// ので、括弧の中は理由を含むことだけを比べる。
export function told(head: string, reason: string | RegExp, tail?: string): RegExp {
  const literal = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const why = typeof reason === 'string' ? literal(reason) : reason.source
  return new RegExp(`^${literal(head)}（[^（）]*${why}[^（）]*）${tail === undefined ? '' : `${literal(tail)}$`}`)
}

const toolDenied = (tool: string, action: string) => `claude.ai につなぐツール（${tool} の ${action}）が拒否されました`

// 「画面で編集」の途中の拒否の通知。imported は、拒否より前にファイルへ取り込んでいたこと。
export function editorDenied(tool: string, action: string, imported = false): RegExp {
  return told(`${imported ? '取り込みました。' : ''}編集画面を用意できませんでした。${toolDenied(tool, action)}`, REFUSAL, '')
}

// 自動反映の途中の拒否の通知。
export function autoDenied(tool: string, action: string, imported = false): RegExp {
  return told(`${imported ? '取り込みました。' : ''}自動反映を止めました。${toolDenied(tool, action)}`, REFUSAL, '。編集画面で保存した内容は、次に「画面で編集」を押したときに取り込みます')
}

// ［Claude に聞く］が入力欄に入れる文の、通知の文の前の部分。
export const ASK_HEAD = 'prompt-bookmarks の、入力欄の上の編集画面の行に次の通知が出ました。原因を調べて:\n'

// 編集画面の通知の行のボタンの key を、描かれた順に。
export async function noticeButtons(ui: Ui): Promise<string[]> {
  return (await ui.findAll({ type: 'Button' })).map(b => b.key ?? '').filter(k => k.startsWith('editor:notice:'))
}

// 時計の settle ではなく実時間で待つ。mod の sha256（crypto.subtle）は press・
// advance・settle が待つものの外で動くので、それらが返ったとき、その後の作業がまだ途中
// のことがある。どの検証がその後に来るかは mod の都合で、待たない検証はときどき
// だけ落ちる。
export async function until(ui: Ui, text: RegExp): Promise<void> {
  for (let i = 0; i < 400; i++) {
    if (await ui.find({ type: 'Text', text })) return
    await new Promise(r => setTimeout(r, 1))
  }
  const shown = (await ui.findAll({ type: 'Text' })).map(t => t.text)
  throw new Error(`never shown: ${text}; shown: ${JSON.stringify(shown)}`)
}

// until() と同じ理由で実時間で待つ。
export async function eventually(check: () => unknown): Promise<void> {
  for (let i = 0; ; i++) {
    try {
      await check()
      return
    } catch (err) {
      if (i >= 400) throw err
    }
    await new Promise(r => setTimeout(r, 1))
  }
}

// 下書きのポーリングの間隔。hooks/autoimport/poll.ts の POLL_MS と同じ値にする。
export const POLL = 5000

// 時計をポーリングの n 回分、まとめて 1 回では進めない: 取り込みはファイルのハッシュ
// （advance が待たない sha256）を取る間 busy を持ち、その間に来たポーリングは取り込みを
// 動かさないので、負荷の高いマシンでは取り込みの回数が減る。
export async function polls(w: World, n: number): Promise<void> {
  for (let i = 0; i < n; i++) {
    await w.clock.advance(POLL)
    await eventually(() => expect(w.busy).toBe(null))
  }
}
// 編集画面からの保存が下書きに置く項目。
export const A = [{ label: '挨拶2', send: 'hello' }, ITEMS[1]!]
export const B = [{ label: '挨拶3', send: 'hello' }]
export const TWICE = [{ label: 'x', send: 'a' }, { label: 'x', send: 'b' }]

export async function opened($: Engine, w: World): Promise<Ui> {
  const ui = await start($)
  await ui.press({ key: 'edit' })
  await ui.press({ key: 'editor:page' })
  await until(ui, /編集画面を開きました。保存すると/)
  // watch は通知を出した後、「画面で編集」の処理の終わりに書かれるので、settle でその処理を
  // 終わらせる。
  await w.clock.settle()
  expect(w.draft.doc?.version).toBe(1)
  return ui
}

export const items = (w: World) => decode(w.files.get(PATH)!).bookmarks
export const count = (w: World, action: string) => w.calls.filter(c => c.action === action).length
export const noticeText = async (ui: Ui) => JSON.stringify((await ui.find({ key: 'editor:notice' }))?.children ?? null)
