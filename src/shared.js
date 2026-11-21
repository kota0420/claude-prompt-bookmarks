// @ts-check
// mod と編集画面の両方が動かす、ブックマークの値とバーの決まり。型を JSDoc に
// 書いた素の JavaScript にするのは、ページが TypeScript を動かせず、ビルドを挟むと、
// ページだけが、テストがもう確かめていない古い決まりのまま残りうるから。move は mod
// だけが使うが、呼ぶ moveAt のそばに置く。indexOfSelector も mod だけのものだが、mod
// のほかの書き換え（src/bookmarks.ts）が move と同じ見つけ方をするよう、move のそばに
// 置く。

/**
 * @typedef {import('../types').Bookmark} Bookmark
 * @typedef {import('../types').Step} Step
 */

/** @typedef {{ label: string, folder?: string }} Selector */

/** @typedef {{ kind: 'item', bookmark: Bookmark } | { kind: 'folder', name: string, items: Bookmark[] }} Entry */

const NOT_FOUND = '見つかりませんでした'

/**
 * at と first は、確かめた並びでの位置。テーブルでない項目がファイルにあると、ファイルの
 * 番号とはずれる。
 * @typedef {{ at: number } & ({ kind: 'empty', field: 'label' | 'send' | 'folder' } | { kind: 'slash' } | { kind: 'duplicate', first: number })} Flaw
 */

/**
 * 空白だけの値は空とみなす。そうしても、人の書いたものは何も失われない。
 * @param {string} text
 */
export function isBlank(text) {
  return text.trim() === ''
}

/**
 * 値は、どこから入っても（ファイル、下書き、登録欄、編集画面）この形で受け、
 * mod もこの形で書く。send の末尾の改行を落とすのは、改行で終わる send と、""" を
 * 次の行に置いて閉じた send とを見分けられないから。CR だけは改行ではないので残す。
 * folder はそのまま（folderName を参照）。
 * @template {Bookmark} T
 * @param {T} b
 * @returns {T}
 */
export function normalized(b) {
  return { ...b, label: b.label.trim(), send: b.send.replace(/(?:\r?\n)+$/, '') }
}

/**
 * @param {Bookmark} b
 * @returns {Bookmark}
 */
export function plain(b) {
  return b.folder === undefined ? { label: b.label, send: b.send } : { label: b.label, folder: b.folder, send: b.send }
}

/**
 * 読めない理由は文でなく種類で返す。文は、呼ぶ側（mod と編集画面）がそれぞれの言葉で
 * 書く。
 * @param {unknown} x
 * @returns {Bookmark | 'object' | 'text' | 'folder'}
 */
export function draftItem(x) {
  if (typeof x !== 'object' || x === null || Array.isArray(x)) return 'object'
  const b = /** @type {{ label?: unknown, send?: unknown, folder?: unknown }} */ (x)
  if (typeof b.label !== 'string' || typeof b.send !== 'string') return 'text'
  if (b.folder !== undefined && typeof b.folder !== 'string') return 'folder'
  return plain(normalized({ label: b.label, send: b.send, folder: b.folder }))
}

/**
 * @param {Bookmark[]} bookmarks
 * @returns {Entry[]}
 */
export function bar(bookmarks) {
  /** @type {Entry[]} */
  const out = []
  /** @type {Map<string, Bookmark[]>} */
  const folders = new Map()
  for (const b of bookmarks) {
    if (b.folder === undefined) {
      out.push({ kind: 'item', bookmark: b })
      continue
    }
    let items = folders.get(b.folder)
    if (!items) {
      items = []
      folders.set(b.folder, items)
      out.push({ kind: 'folder', name: b.folder, items })
    }
    items.push(b)
  }
  return out
}

/**
 * ファイルの順は変わる（フォルダごとにまとまる）が、バーの見た目は変わらない。
 * @param {Entry[]} entries
 * @returns {Bookmark[]}
 */
export function flat(entries) {
  return entries.flatMap(e => (e.kind === 'item' ? [e.bookmark] : e.items))
}

/**
 * @template T
 * @param {T[]} row
 * @param {number} at
 * @param {Step} to
 * @returns {T[] | string}
 */
function stepped(row, at, to) {
  const held = row[at]
  if (held === undefined) return NOT_FOUND
  const back = to === -1 || to === 'first'
  if (back && at === 0) return 'これより前には動かせません'
  if (!back && at === row.length - 1) return 'これより後ろには動かせません'
  const dest = to === 'first' ? 0 : to === 'last' ? row.length - 1 : at + to
  const out = row.filter((_, i) => i !== at)
  out.splice(dest, 0, held)
  return out
}

/**
 * folder が "" のものはバーとみなす（check の重複のキーと同じ）。
 * @param {Bookmark[]} list
 * @param {Selector} sel
 * @returns {number}
 */
export function indexOfSelector(list, sel) {
  return list.findIndex(b => b.label === sel.label && (b.folder ?? '') === (sel.folder ?? ''))
}

/**
 * @param {Bookmark[]} list
 * @param {Selector} sel
 * @param {Step} to
 * @returns {Bookmark[] | string}
 */
export function move(list, sel, to) {
  return moveAt(list, indexOfSelector(list, sel), to)
}

/**
 * ラベルでなく位置で選ぶ。編集画面では、同じフォルダに同じラベルが 2 つあるエラーを
 * 直すまでそのまま持ち、選んだほうを動かす。
 * @param {Bookmark[]} list
 * @param {number} i
 * @param {Step} to
 * @returns {Bookmark[] | string}
 */
export function moveAt(list, i, to) {
  const moving = list[i]
  if (moving === undefined) return NOT_FOUND
  const entries = bar(list)
  if (moving.folder === undefined) {
    const r = stepped(entries, entries.findIndex(e => e.kind === 'item' && e.bookmark === moving), to)
    return typeof r === 'string' ? r : flat(r)
  }
  const f = entries.find(e => e.kind === 'folder' && e.name === moving.folder)
  if (!f || f.kind !== 'folder') return NOT_FOUND
  const r = stepped(f.items, f.items.indexOf(moving), to)
  return typeof r === 'string' ? r : flat(entries.map(e => (e === f ? { ...f, items: r } : e)))
}

/**
 * @param {Bookmark[]} list
 * @param {string} name
 * @param {Step} to
 * @returns {Bookmark[] | string}
 */
export function moveFolder(list, name, to) {
  const entries = bar(list)
  const r = stepped(entries, entries.findIndex(e => e.kind === 'folder' && e.name === name), to)
  return typeof r === 'string' ? r : flat(r)
}

/**
 * ブックマークのあるフォルダへは、その最後のものの後ろに入れる。元の位置のままだと、
 * ファイルで前にあるそのブックマークが、フォルダをバーの前のほうへ引っぱる（フォルダ
 * は最初のブックマークの位置に出る）。
 * @param {Bookmark[]} list
 * @param {number} i
 * @param {string | undefined} folder undefined はバー
 * @returns {Bookmark[]}
 */
export function refolder(list, i, folder) {
  const old = list[i]
  if (old === undefined) return list
  const next = { ...old, folder }
  if (folder !== undefined && folder !== old.folder) {
    const rest = list.filter((_, j) => j !== i)
    const last = rest.findLastIndex(b => b.folder === folder)
    if (last >= 0) return [...rest.slice(0, last + 1), next, ...rest.slice(last + 1)]
  }
  const out = [...list]
  out[i] = next
  return out
}

/**
 * 登録欄と編集画面で打ったフォルダ名。両端の空白を落とすのは打った名前だけ。
 * ファイルには両端に空白のあるフォルダもありうるので、一覧から選んだ名前やファイルから
 * 読んだ名前まで落とすと、別のフォルダになる。
 * @param {string} typed
 * @returns {{ name: string } | { refused: string }}
 */
export function folderName(typed) {
  const name = typed.trim()
  if (name === '') return { refused: 'フォルダ名を入れてください' }
  if (name.includes('/')) return { refused: flawText({ at: 0, kind: 'slash' }) }
  return { name }
}

/**
 * ほかのフォルダの名前には変えない。頼まれずに 2 つのフォルダが 1 つになる。
 * @param {Bookmark[]} list
 * @param {string} from
 * @param {string} to
 * @returns {Bookmark[] | string}
 */
export function renameFolder(list, from, to) {
  if (!list.some(b => b.folder === from)) return NOT_FOUND
  const typed = folderName(to)
  if ('refused' in typed) return typed.refused
  const name = typed.name
  if (name !== from && list.some(b => b.folder === name)) return '同じ名前のフォルダがあります'
  return list.map(b => (b.folder === from ? { ...b, folder: name } : b))
}

/**
 * @param {Bookmark[]} list
 * @param {string} name
 * @param {boolean} keep
 * @returns {Bookmark[] | string}
 */
export function removeFolder(list, name, keep) {
  if (!list.some(b => b.folder === name)) return NOT_FOUND
  if (!keep) return list.filter(b => b.folder !== name)
  return flat(
    bar(list).flatMap(e =>
      e.kind === 'folder' && e.name === name ? e.items.map(b => /** @type {Entry} */ ({ kind: 'item', bookmark: { ...b, folder: undefined } })) : [e],
    ),
  )
}

/**
 * ほかのエラーのあるブックマークは、1 つのエラーを 2 度言わないよう、重複の検証から外す。
 * aside のもの（型の違う値があり、decode が残さない項目）も外す。値は、呼ぶ側が整えたかに
 * かかわらず、normalized の形で見る。
 * @param {Bookmark[]} items
 * @param {Set<number>} [aside]
 * @returns {Flaw[]}
 */
export function check(items, aside = new Set()) {
  /** @type {Flaw[]} */
  const flaws = []
  /** @type {Map<string, number>} */
  const seen = new Map()
  items.map(normalized).forEach((b, at) => {
    const before = flaws.length
    if (b.label === '') flaws.push({ at, kind: 'empty', field: 'label' })
    if (isBlank(b.send)) flaws.push({ at, kind: 'empty', field: 'send' })
    if (b.folder !== undefined && isBlank(b.folder)) flaws.push({ at, kind: 'empty', field: 'folder' })
    if (b.folder?.includes('/')) flaws.push({ at, kind: 'slash' })
    if (flaws.length > before || aside.has(at)) return
    const key = `${b.folder ?? ''}\u0000${b.label}`
    const first = seen.get(key)
    if (first === undefined) seen.set(key, at)
    else flaws.push({ at, kind: 'duplicate', first })
  })
  return flaws
}

/**
 * band、ファイルのエラーの一覧、編集画面で共通の文。どのブックマークかは文に入れず、
 * 呼ぶ側が言う（at と first はファイルの番号とずれることがある。Flaw を参照）。
 * @param {Flaw} f
 * @returns {string}
 */
export function flawText(f) {
  switch (f.kind) {
    case 'empty':
      return f.field === 'label' ? 'ラベルが空です' : f.field === 'send' ? '本文が空です' : 'フォルダ名が空です'
    case 'slash':
      return 'フォルダ名に / は使えません'
    case 'duplicate':
      return '同じフォルダに同じラベルがあります'
  }
}
