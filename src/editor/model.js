// @ts-check
// 編集画面の状態と、各操作がそれに何をするか。テストは DOM の無い所で回るので、
// DOM から分けて置く。

import { bar, check, draftItem, flat, flawText, folderName, moveAt, moveFolder, normalized, plain, refolder, removeFolder, renameFolder } from '../shared.js'

/**
 * @typedef {import('../../types').Bookmark} Bookmark
 * @typedef {import('../../types').Step} Step
 * ページが読み書きする下書きは items だけ。下書きの base（どのファイルの中身に続く
 * か）は mod のもので、mod は取り込むたびに、書いたファイルへ動かす。ここから書き戻す
 * と、取り込みの前に読んだ base がその動きを戻してしまう。
 * @typedef {{ items: Bookmark[] }} Draft
 * hollow の行は、ページで作ってまだ何も入れていないフォルダの場所を取る。ファイルにも
 * 下書きにも空のフォルダは書けないので、ページの中にだけある。バーの決まりの上では
 * フォルダの 1 行になり、一覧の行、下書き、検証には入らない。
 * @typedef {Bookmark & { id: number, hollow?: true }} Row
 * @typedef {{ kind: 'item', id: number } | { kind: 'folder', name: string } | null} Selected
 * @typedef {NonNullable<Selected>} Held
 * @typedef {{ folder: string | undefined, before: string | null }} Spot
 * @typedef {{
 *   rows: Row[],
 *   saved: Draft,
 *   next: number,
 *   selected: Selected,
 *   open: string[],
 *   focus: string | null,
 *   note: string | null,
 * }} State
 * @typedef {{ kind: 'item', key: string, id: number, label: string, inFolder: boolean, faults: string[], selected: boolean }
 *   | { kind: 'folder', key: string, name: string, count: number, open: boolean, faults: number, selected: boolean }} Line
 * page.js が開くストアの下書き。使う 2 つの呼び出しだけを、プラットフォームの型の形で
 * 書く（window.claude のためには window-claude.d.ts が同じ形を写している）。
 * @typedef {{
 *   get(): Promise<{ exists: boolean, data(): Record<string, unknown> | undefined }>,
 *   update(data: Record<string, unknown>): Promise<void>,
 * }} Port
 */

/**
 * @param {unknown} data
 * @returns {Draft | string}
 */
export function fromDoc(data) {
  const d = /** @type {{ items?: unknown }} */ (data ?? {})
  if (!Array.isArray(d.items)) return '下書きの形が想定と違います'
  /** @type {Bookmark[]} */
  const items = []
  for (const x of d.items) {
    const b = draftItem(x)
    if (typeof b === 'string') return '下書きの形が想定と違います'
    items.push(b)
  }
  return { items }
}

/**
 * JSON のままでなく中身で比べる。ストアはキーを並べ替えて返す。
 * @param {Draft} d
 */
export function key(d) {
  return JSON.stringify(d.items.map(b => [b.label, b.folder ?? null, b.send]))
}

/**
 * @param {Draft} draft
 * @param {string[]} [open]
 * @returns {State}
 */
export function load(draft, open = []) {
  const rows = draft.items.map((b, i) => ({ ...plain(b), id: i + 1 }))
  const names = new Set(rows.flatMap(r => (r.folder === undefined ? [] : [r.folder])))
  return { rows, saved: draft, next: rows.length + 1, selected: null, open: open.filter(n => names.has(n)), focus: null, note: null }
}

/**
 * @param {State} s
 * @returns {Draft}
 */
export function draft(s) {
  return { items: s.rows.filter(r => !r.hollow).map(({ id: _, ...b }) => plain(b)) }
}

/** @param {State} s */
export function isDirty(s) {
  return key(draft(s)) !== key(s.saved)
}

/**
 * 空のフォルダは数えない（Row を参照）。
 * @param {State | null} s
 */
export function hasUnsaved(s) {
  return s !== null && isDirty(s)
}

/**
 * 別のタブが保存したか、端末の mod が新しい下書きを置いたかもしれない。上書きして
 * 保存すると、それが失われる。
 * @param {State} s
 * @param {Draft} stored
 */
export function changedElsewhere(s, stored) {
  return key(stored) !== key(s.saved)
}

/**
 * 書いたものを受け取るのは、保存の途中にした変更を、保存していないまま残すため。
 * @param {State} s
 * @param {Draft} [written]
 * @returns {State}
 */
export function markSaved(s, written = draft(s)) {
  return { ...s, saved: written, note: null }
}

/**
 * @param {State} s
 * @returns {State}
 */
export function discard(s) {
  return load(s.saved, s.open)
}

/**
 * @param {State} s
 * @returns {Map<number, string[]>}
 */
export function faults(s) {
  /** @type {Map<number, string[]>} */
  const out = new Map()
  const real = s.rows.filter(r => !r.hollow)
  for (const f of check(real)) {
    const row = real[f.at]
    if (row === undefined) continue
    out.set(row.id, [...(out.get(row.id) ?? []), flawText(f)])
  }
  return out
}

/**
 * @param {State} s
 * @returns {Line[]}
 */
export function lines(s) {
  const fs = faults(s)
  const sel = s.selected
  return bar(s.rows).flatMap(e => {
    if (e.kind === 'item') {
      const r = /** @type {Row} */ (e.bookmark)
      return [{ kind: 'item', key: lineKey({ kind: 'item', id: r.id }), id: r.id, label: r.label, inFolder: false, faults: fs.get(r.id) ?? [], selected: sel?.kind === 'item' && sel.id === r.id }]
    }
    const open = s.open.includes(e.name)
    const rows = /** @type {Row[]} */ (e.items).filter(r => !r.hollow)
    /** @type {Line[]} */
    const head = [
      {
        kind: 'folder',
        key: lineKey({ kind: 'folder', name: e.name }),
        name: e.name,
        count: rows.length,
        open,
        faults: rows.filter(r => fs.has(r.id)).length,
        selected: sel?.kind === 'folder' && sel.name === e.name,
      },
    ]
    if (!open) return head
    return [...head, ...rows.map(r => /** @type {Line} */ ({ kind: 'item', key: lineKey({ kind: 'item', id: r.id }), id: r.id, label: r.label, inFolder: true, faults: fs.get(r.id) ?? [], selected: sel?.kind === 'item' && sel.id === r.id }))]
  })
}

/**
 * @param {State} s
 */
export function folders(s) {
  return bar(s.rows).flatMap(e => (e.kind === 'folder' ? [e.name] : []))
}

/**
 * @param {State} s
 */
export function emptyFolders(s) {
  return bar(s.rows).flatMap(e => (e.kind === 'folder' && e.items.every(r => /** @type {Row} */ (r).hollow) ? [e.name] : []))
}

/**
 * @param {Row[]} rows
 * @returns {Row[]}
 */
function settle(rows) {
  const full = new Set(rows.flatMap(r => (r.hollow || r.folder === undefined ? [] : [r.folder])))
  return rows.filter(r => !r.hollow || !full.has(/** @type {string} */ (r.folder)))
}

/**
 * @param {State} s
 * @param {number} id
 */
export function row(s, id) {
  return s.rows.find(r => r.id === id)
}

/**
 * @param {State} s
 * @param {Selected} selected
 * @returns {State}
 */
export function select(s, selected) {
  return { ...s, selected, focus: selected ? lineKey(selected) : null, note: null }
}

/**
 * ページの一覧の各行、focus、Spot がこのキーで行を指し、fromLineKey が読み戻す。
 * @param {Held} sel
 */
export function lineKey(sel) {
  return sel.kind === 'item' ? `item:${sel.id}` : `folder:${sel.name}`
}

/**
 * @param {string} key
 * @returns {Held}
 */
export function fromLineKey(key) {
  return key.startsWith('item:') ? { kind: 'item', id: Number(key.slice('item:'.length)) } : { kind: 'folder', name: key.slice('folder:'.length) }
}

/**
 * @param {State} s
 * @param {string} name
 * @returns {State}
 */
export function toggle(s, name) {
  const open = s.open.includes(name) ? s.open.filter(n => n !== name) : [...s.open, name]
  return { ...s, open, focus: lineKey({ kind: 'folder', name }), note: null }
}

/**
 * 値を整えるのはここで、ラベルと本文の欄ではしない（打っている間はそれらの欄を描き
 * 直さないので、整えた値はそこに戻らない）。それらの欄で整えない理由は
 * hooks/band.tsx の saveForm を参照。
 * @param {State} s
 * @param {number} id
 * @param {{ label?: string, send?: string }} patch
 * @returns {State}
 */
export function edit(s, id, patch) {
  return { ...s, rows: s.rows.map(r => (r.id === id ? normalized({ ...r, ...patch }) : r)), note: null }
}

/**
 * キーが日本語入力の変換中のものか。変換を終える Enter は、名前を決める Enter では
 * ない。
 * @param {{ isComposing?: boolean, keyCode?: number }} e
 * @returns {boolean}
 */
export function composing(e) {
  return e.isComposing === true || e.keyCode === 229
}

/**
 * 決まりは端末のバーと同じ（refolder）。行が見えたままになるよう、フォルダを開く。
 * 拒否した名前は、step が拒否するときと同じく note で返す。
 * @param {State} s
 * @param {number} id
 * @param {string | undefined} folder
 * @returns {State}
 */
export function setFolder(s, id, folder) {
  const i = s.rows.findIndex(r => r.id === id)
  if (i < 0) return s
  // 行にある名前は、そこから選んだものなので、そのまま使う（folderName を参照）。
  const typed = folder === undefined || s.rows.some(r => r.folder === folder) ? { name: folder } : folderName(folder)
  if ('refused' in typed) return { ...s, focus: lineKey({ kind: 'item', id }), note: typed.refused }
  const name = typed.name
  const rows = settle(/** @type {Row[]} */ (refolder(s.rows, i, name)))
  const open = name === undefined || s.open.includes(name) ? s.open : [...s.open, name]
  return { ...s, rows, open, focus: lineKey({ kind: 'item', id }), note: null }
}

/**
 * @param {State} s
 * @returns {State}
 */
export function addRow(s) {
  const id = s.next
  return { ...s, rows: [...s.rows, { id, label: '', send: '' }], next: id + 1, selected: { kind: 'item', id }, focus: lineKey({ kind: 'item', id }), note: null }
}

/**
 * 新しいフォルダは、名前の無いフォルダを作って名前を変える形で作る。ほかのフォルダに
 * ある名前を、名前の変更と同じく拒否するため。
 * @param {State} s
 * @param {string} name
 * @returns {State | string}
 */
export function addFolder(s, name) {
  const typed = folderName(name)
  if ('refused' in typed) return typed.refused
  const id = s.next
  // 決まった仮の名前にしないのは、ファイルのフォルダにもうその名前があるかもしれない
  // から。
  let nameless = '\u0000'
  while (s.rows.some(r => r.folder === nameless)) nameless += '\u0000'
  /** @type {Row[]} */
  const rows = [...s.rows, { id, label: '', send: '', folder: nameless, hollow: true }]
  const r = renameFolder(rows, nameless, typed.name)
  if (typeof r === 'string') return r
  const made = typed.name
  return { ...s, rows: /** @type {Row[]} */ (r), next: id + 1, selected: { kind: 'folder', name: made }, focus: lineKey({ kind: 'folder', name: made }), note: null }
}

/**
 * @param {State} s
 * @param {number} id
 * @returns {State}
 */
export function removeRow(s, id) {
  return { ...s, rows: s.rows.filter(r => r.id !== id), selected: null, focus: null, note: null }
}

/**
 * 次のキーでも続けて動かせるよう、focus は動かしたものに置いたままにする。
 * @param {State} s
 * @param {Step} to
 * @returns {State}
 */
export function step(s, to) {
  const sel = s.selected
  if (!sel) return s
  const r = sel.kind === 'item' ? moveAt(s.rows, s.rows.findIndex(x => x.id === sel.id), to) : moveFolder(s.rows, sel.name, to)
  if (typeof r === 'string') return { ...s, focus: lineKey(sel), note: r }
  return { ...s, rows: /** @type {Row[]} */ (r), focus: lineKey(sel), note: null }
}

/**
 * @param {State} s
 * @param {string | undefined} folder undefined はバー
 * @returns {string[]}
 */
function keysIn(s, folder) {
  const entries = bar(s.rows)
  if (folder === undefined) return entries.map(e => lineKey(e.kind === 'item' ? { kind: 'item', id: /** @type {Row} */ (e.bookmark).id } : { kind: 'folder', name: e.name }))
  const f = entries.find(e => e.kind === 'folder' && e.name === folder)
  return f?.kind === 'folder' ? /** @type {Row[]} */ (f.items).flatMap(r => (r.hollow ? [] : [lineKey({ kind: 'item', id: r.id })])) : []
}

/**
 * ドロップ先: どのフォルダか（undefined はバー）と、どの行や項目の前か（null は末尾）。
 * ドラッグ中のものを置けない所では null。フォルダはフォルダを持てないので、開いたフォルダの
 * 行の上では、ドラッグ中のフォルダはそのフォルダの後ろへ行く。
 * @param {State} s
 * @param {Held} held
 * @param {string | null} over ポインタの下の行のキー。最後の行より下では null
 * @param {number} y ポインタがその行のどの高さにあるか（0 から 1）
 * @returns {Spot | null}
 */
export function target(s, held, over, y) {
  if (over === null) return { folder: undefined, before: null }
  const upperHalf = y < 0.5
  const middleHalf = y >= 0.25 && y <= 0.75
  const top = keysIn(s, undefined)
  const at = top.indexOf(over)
  const o = fromLineKey(over)
  if (at >= 0) {
    const name = o.kind === 'folder' ? o.name : undefined
    if (name !== undefined && held.kind === 'item') {
      if (s.open.includes(name)) return upperHalf ? { folder: undefined, before: over } : { folder: name, before: keysIn(s, name)[0] ?? null }
      if (middleHalf) return { folder: name, before: null }
    }
    return { folder: undefined, before: upperHalf ? over : (top[at + 1] ?? null) }
  }
  const r = o.kind === 'item' ? row(s, o.id) : undefined
  if (!r || r.folder === undefined) return null
  if (held.kind === 'folder') return { folder: undefined, before: top[top.indexOf(lineKey({ kind: 'folder', name: r.folder })) + 1] ?? null }
  const inner = keysIn(s, r.folder)
  return { folder: r.folder, before: upperHalf ? over : (inner[inner.indexOf(over) + 1] ?? null) }
}

/**
 * 行の行き先の決まりは shared.js のものを使う。ドロップは、refolder でのフォルダの
 * 変更と、要るだけの moveAt か moveFolder の歩みにする。行は先にバーの描く順に並べる
 * （flat を参照）。そうしないと、ファイルで離れて書かれたフォルダが、最初の行が抜けた
 * ときに跳ぶ。ドラッグ中の行と一緒に消えた項目（その行だけだったフォルダ）の前にドロップするとき
 * は、行はもう元の場所にある。
 * @param {State} s
 * @param {Held} held
 * @param {Spot} spot
 * @returns {State}
 */
export function moveTo(s, held, spot) {
  if (held.kind === 'folder' && spot.folder !== undefined) return s
  if (!s.rows.some(r => (held.kind === 'item' ? r.id === held.id : r.folder === held.name))) return s
  const tidy = /** @type {Row[]} */ (flat(bar(s.rows)))
  let t = select({ ...s, rows: tidy }, held)
  if (held.kind === 'item') {
    const i = tidy.findIndex(r => r.id === held.id)
    const row = tidy[i]
    if (row !== undefined && row.folder !== spot.folder) {
      const open = spot.folder === undefined || t.open.includes(spot.folder) ? t.open : [...t.open, spot.folder]
      t = { ...t, rows: settle(/** @type {Row[]} */ (refolder(tidy, i, spot.folder))), open }
    }
  }
  const keys = keysIn(t, spot.folder)
  const from = keys.indexOf(lineKey(held))
  const to = spot.before === null ? keys.length : keys.indexOf(spot.before)
  const n = from < 0 || to < 0 ? 0 : (to > from ? to - 1 : to) - from
  for (let i = 0; i < Math.abs(n); i++) t = step(t, n < 0 ? -1 : 1)
  // 何も動かなかったときはファイルの順のままにする。そうしないと下書きが変わる。
  const shape = (/** @type {Row[]} */ rows) => JSON.stringify(rows.map(r => [r.id, r.folder ?? null]))
  return shape(t.rows) === shape(tidy) ? { ...t, rows: s.rows } : t
}

/**
 * @param {State} s
 * @param {string} from
 * @param {string} to
 * @returns {State | string}
 */
export function rename(s, from, to) {
  const r = renameFolder(s.rows, from, to)
  if (typeof r === 'string') return r
  // ここでは名前を取り出すだけ。folderName が拒否するものは、renameFolder が to を
  // folderName に通して、もう拒否している。renameFolder の後に読むのは、フォルダが無い
  // ことを先に言うため。
  const typed = folderName(to)
  if ('refused' in typed) return typed.refused
  const name = typed.name
  const open = s.open.map(n => (n === from ? name : n))
  return { ...s, rows: /** @type {Row[]} */ (r), open, selected: { kind: 'folder', name }, focus: lineKey({ kind: 'folder', name }), note: null }
}

/**
 * @param {State} s
 * @param {string} name
 * @param {boolean} keep
 * @returns {State}
 */
export function dropFolder(s, name, keep) {
  // 空のフォルダは hollow の行だけで、keep で残すと、それがバーに 1 行として立つ。
  const r = removeFolder(s.rows, name, keep && s.rows.some(x => x.folder === name && !x.hollow))
  if (typeof r === 'string') return { ...s, note: r }
  return { ...s, rows: /** @type {Row[]} */ (r), open: s.open.filter(n => n !== name), selected: null, focus: null, note: null }
}

/**
 * 下書きを開いていないときは変えられるものが無いので、押しても何もしないボタンにせず、
 * 押せないボタンとして描き、一覧でわけを言う。「読み込み直す」は、保存と同じく保存の
 * 途中は待つ。書き終わる前に読むと、保存が上書きしている下書きが戻ってきて、その後の
 * 保存がそれを書き戻す。
 * @param {State | null} s
 * @param {{ said: string, saving: boolean, reloadArmed: boolean }} page said はページが
 * 最後に言った文（状態が変わると ''）
 * @returns {{
 *   canAdd: boolean, canSave: boolean, canDiscard: boolean, canReload: boolean,
 *   reload: string, text: string, tone: 'dirty' | 'clean' | null, note: string,
 * }}
 */
export function statusOf(s, page) {
  const canReload = !page.saving
  const reload = page.reloadArmed ? 'もう一度押すと、保存していない変更を捨てて読み込み直します' : '読み込み直す'
  if (!s) return { canAdd: false, canSave: false, canDiscard: false, canReload, reload, text: page.said, tone: null, note: '' }
  const dirty = isDirty(s)
  const bad = [...faults(s).values()].reduce((n, f) => n + f.length, 0)
  const parts = [page.said || (dirty ? '保存していない変更があります' : '変更はありません')]
  if (bad > 0) parts.push(`エラーが ${bad} 件あり、取り込めません（保存はできます）`)
  // 保存したかどうかにかかわらず、ある間は言う（Row を参照）。
  const empty = emptyFolders(s)
  if (empty.length > 0) parts.push(`空のフォルダ（${empty.join('、')}）は、項目を入れるまで保存されません`)
  const can = dirty && !page.saving
  return { canAdd: true, canSave: can, canDiscard: can, canReload, reload, text: parts.join('。'), tone: dirty ? 'dirty' : 'clean', note: s.note ?? '' }
}

/**
 * @param {unknown} e
 */
function codeOf(e) {
  return typeof e === 'object' && e !== null && 'code' in e ? e.code : undefined
}

const NO_DRAFT = '下書きがありません（しばらく保存が無いか、ブックマークのファイルが変わると、消えます）。端末のバーで「編集」→「画面で編集」を押してから、'

/**
 * 先に下書きを読み、s を読んだ後に置かれたか保存された下書きは上書きしない。apply は、
 * 書いたものを保存済みとして、s でなく保存を終えた時にページが持つ状態に付ける
 * （markSaved）。
 * @param {Port} port
 * @param {State} s
 * @returns {Promise<{ say: string, apply?: (cur: State) => State }>}
 */
export async function saveDraft(port, s) {
  const gone = `${NO_DRAFT}もう一度保存してください`
  try {
    const read = await port.get()
    if (!read.exists) return { say: gone }
    const stored = fromDoc(read.data())
    if (typeof stored === 'string' || changedElsewhere(s, stored)) {
      return { say: '別のタブか端末で下書きが変わりました。「読み込み直す」で今の下書きを開いてから、もう一度直してください' }
    }
    const written = draft(s)
    await port.update(written)
    return {
      say: '保存しました。数秒でファイルに反映され、端末のバーの上に「取り込みました」と出ます。出ないときは、バーの「編集」→「画面で編集」を押してください（そのときに取り込みます）',
      apply: cur => markSaved(cur, written),
    }
  } catch (e) {
    // ドキュメントが無いと update は invalid_argument で拒否する。読んでから書くまでの間に消えた。
    const code = codeOf(e)
    return { say: code === 'invalid_argument' ? gone : `保存できませんでした（${code ?? String(e)}）。もう一度押してください` }
  }
}

/**
 * apply は、読み終えた時にページが持つ状態を受け、次に持つ状態を返す。
 * @param {Port} port
 * @returns {Promise<{ say?: string, apply: (cur: State | null) => State | null }>}
 */
export async function reloadDraft(port) {
  try {
    const read = await port.get()
    if (!read.exists) {
      // watch の終わりやファイルの変更で消えたか、置かれていない。ページが持っている
      // ものは、もう保存できる下書きではない。
      return { say: `${NO_DRAFT}「読み込み直す」を押してください`, apply: () => null }
    }
    const d = fromDoc(read.data())
    if (typeof d === 'string') return { say: d, apply: cur => cur }
    return { apply: cur => load(d, cur?.open ?? []) }
  } catch (e) {
    return { say: readFailedText(e), apply: cur => cur }
  }
}

/**
 * @param {unknown} e
 */
export function readFailedText(e) {
  return `読み込めませんでした（${codeOf(e) ?? String(e)}）`
}

/**
 * ランタイムが約束していない形でページの始まりが失敗したときの文。言わないと、ページは
 * 「下書きを読み込んでいます…」のまま止まる。
 * @param {unknown} e
 */
export function stoppedText(e) {
  return `編集画面を起動できませんでした（${codeOf(e) ?? String(e)}）。このページを開き直してください`
}

/**
 * open は、この表示で下書きを読めない（ランタイムが無い、ログインしていない）とき
 * null を返す。
 * @param {() => Promise<Port | null>} open
 * @returns {Promise<{ port: Port | null, say?: string, apply: (cur: State | null) => State | null }>}
 */
export async function openDraft(open) {
  /** @type {Port | null} */
  let port
  try {
    port = await open()
  } catch (e) {
    return { port: null, say: stoppedText(e), apply: cur => cur }
  }
  if (!port) return { port: null, say: 'この表示では下書きを読めません。claude.ai にログインして、このページを開き直してください', apply: cur => cur }
  return { port, ...(await reloadDraft(port)) }
}

/**
 * 一覧での Alt+↑ / Alt+↓ は、並べ替えのできる一覧のふつうの動きに合わせ、フォーカスの
 * ある行を動かす。横の「選んだ項目」に動いたものが出るよう、先に選ぶ。detail は選び
 * 直したかどうか。
 * @param {State} s
 * @param {{ altKey: boolean, key: string }} press
 * @param {string | null} focused フォーカスのある行のキー。無ければ null
 * @returns {{ next: State, detail: boolean } | null} 何も動かさないキーなら null
 */
export function keyMove(s, press, focused) {
  if (!press.altKey || (press.key !== 'ArrowUp' && press.key !== 'ArrowDown')) return null
  const chosen = focused !== null && (s.selected === null || focused !== lineKey(s.selected)) ? select(s, fromLineKey(focused)) : s
  return { next: step(chosen, press.key === 'ArrowUp' ? -1 : 1), detail: chosen !== s }
}

/**
 * @template {string} T
 * @param {T | null} armed
 * @param {T} pressed
 * @param {boolean} once 失うものが無く、1 回押せば行う
 * @returns {{ armed: T | null, fire: boolean }}
 */
export function secondPress(armed, pressed, once) {
  return once || armed === pressed ? { armed: null, fire: true } : { armed: pressed, fire: false }
}

/**
 * 保存していない変更がある間、「読み込み直す」は 2 回押させる。読み込み直すとその変更を
 * 捨てる。
 * @param {State | null} s
 * @param {boolean} armed
 * @returns {{ armed: boolean, fire: boolean }}
 */
export function reloadPress(s, armed) {
  const p = secondPress(armed ? 'reload' : null, 'reload', !hasUnsaved(s))
  return { armed: p.armed !== null, fire: p.fire }
}

/**
 * フォルダを消すには同じボタンを 2 回押させる。1 回で多くのブックマークを
 * 消しうる。中身が無ければ、失うものも戻すものも無いので、1 回で消す。
 * @param {State} s
 * @param {string} name
 * @param {'all' | 'keep' | null} armed
 * @param {'all' | 'keep'} pressed all は中の行ごと消し、keep は中の行をバーに戻す
 * @returns {{ armed: 'all' | 'keep' | null, next?: State }}
 */
export function folderPress(s, name, armed, pressed) {
  const p = secondPress(armed, pressed, emptyFolders(s).includes(name))
  return p.fire ? { armed: null, next: dropFolder(s, name, pressed === 'keep') } : { armed: p.armed }
}

/**
 * ドロップ位置の表示は、ポインタの下の行でなく、ドロップされる所に描く。ドラッグ中の
 * フォルダは、開いたフォルダの行の上ではそこにドロップされない（target を参照）。at は
 * lines(s) での行の位置。into は閉じたフォルダの見出しへの表示。inner はフォルダの行と
 * 同じだけ下げた表示。
 * @param {State} s
 * @param {Spot} spot
 * @returns {{ at: number, side: 'before' | 'after' | 'into', inner: boolean } | null}
 */
export function dropMark(s, spot) {
  const ls = lines(s)
  const indented = ls.map(l => l.kind === 'item' && l.inFolder)
  /** @param {string} key */
  const lineOf = key => ls.findIndex(l => l.key === key)
  let at = ls.length - 1
  /** @type {'before' | 'after' | 'into'} */
  let side = 'after'
  if (spot.before !== null) {
    at = lineOf(spot.before)
    side = 'before'
  } else if (spot.folder !== undefined) {
    at = lineOf(lineKey({ kind: 'folder', name: spot.folder }))
    const head = ls[at]
    if (head?.kind === 'folder' && !head.open) side = 'into'
    else while (indented[at + 1]) at++
  }
  return at < 0 ? null : { at, side, inner: spot.folder !== undefined && side !== 'into' }
}
