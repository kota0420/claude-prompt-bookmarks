// @ts-check
// ページの DOM とイベント。操作が下書きに何をするか、ストアの呼び出し、ステータスの表示は
// model.js に置く。
// 横の「選んだ項目」は、選んだものか並びの形が変わったときだけ描き直す。キーを打つ
// たびに描くと、打っているラベルや本文の欄がカーソルを失う。

import {
  addFolder,
  addRow,
  composing,
  discard,
  dropMark,
  edit,
  emptyFolders,
  faults,
  folderPress,
  folders,
  fromLineKey,
  hasUnsaved,
  keyMove,
  lines,
  moveTo,
  openDraft,
  readFailedText,
  reloadDraft,
  reloadPress,
  removeRow,
  rename,
  row,
  saveDraft,
  select,
  setFolder,
  statusOf,
  step,
  stoppedText,
  target,
  toggle,
} from './model.js'

/**
 * @typedef {import('./model.js').State} State
 * @typedef {import('./model.js').Held} Held
 * @typedef {import('./model.js').Spot} Spot
 * @typedef {import('../../types').Step} Step
 */

/** @param {string} id */
const byId = id => /** @type {HTMLElement} */ (document.getElementById(id))

/**
 * @param {string} tag
 * @param {{ text?: string, cls?: string, attrs?: Record<string, string> }} [o]
 * @param {(Node | null)[]} [kids]
 */
function el(tag, o = {}, kids = []) {
  const e = document.createElement(tag)
  if (o.text !== undefined) e.textContent = o.text
  if (o.cls) e.className = o.cls
  for (const [k, v] of Object.entries(o.attrs ?? {})) e.setAttribute(k, v)
  for (const k of kids) if (k) e.append(k)
  return e
}

/**
 * @param {string} text
 * @param {() => void} onClick
 * @param {string} [cls]
 */
function button(text, onClick, cls) {
  const b = /** @type {HTMLButtonElement} */ (el('button', { text, cls, attrs: { type: 'button' } }))
  b.addEventListener('click', onClick)
  return b
}

/** @type {State | null} */
let state = null
/** @type {import('./model.js').Port | null} */
let doc = null
let saving = false
let confirming = /** @type {'all' | 'keep' | null} */ (null)
let reloadArmed = false
let said = ''
/** @type {Held | null} */
let held = null
// ドラッグを始めたときの行。読み込み直すと id が振り直され、ドラッグ中の id が別の行を指し
// うる。
/** @type {unknown} */
let heldFrom = null

/** @param {string} text */
function say(text) {
  said = text
  drawStatus()
}

/**
 * @param {State} next
 * @param {{ detail?: boolean, focus?: 'row' }} [o]
 */
function set(next, o = {}) {
  state = next
  said = ''
  reloadArmed = false
  drawList(o.focus === 'row')
  if (o.detail) drawDetail()
  else drawFaults()
  drawStatus()
}

function drawStatus() {
  const shown = statusOf(state, { said, saving, reloadArmed })
  const status = byId('status')
  const save = /** @type {HTMLButtonElement} */ (byId('save'))
  const undo = /** @type {HTMLButtonElement} */ (byId('discard'))
  const again = /** @type {HTMLButtonElement} */ (byId('reload'))
  const add = /** @type {HTMLButtonElement} */ (byId('add'))
  const addFolderButton = /** @type {HTMLButtonElement} */ (byId('add-folder'))
  add.disabled = !shown.canAdd
  addFolderButton.disabled = !shown.canAdd
  save.disabled = !shown.canSave
  undo.disabled = !shown.canDiscard
  again.disabled = !shown.canReload
  again.textContent = shown.reload
  status.textContent = shown.text
  if (shown.tone) status.dataset.tone = shown.tone
  else delete status.dataset.tone
  byId('note').textContent = shown.note
  if (state) return
  byId('new-folder').hidden = true
  byId('list').replaceChildren(el('li', { cls: 'hint', text: shown.text }))
}

/** @param {boolean} focusRow */
function drawList(focusRow) {
  const s = state
  const list = byId('list')
  if (!s) return
  list.replaceChildren(
    ...lines(s).map(l => {
      if (l.kind === 'folder') {
        const b = button(`${l.open ? '▾' : '▸'} ${l.name}`, () => set(select(toggle(state ?? s, l.name), { kind: 'folder', name: l.name }), { detail: true }))
        b.className = 'line folder'
        b.dataset.key = l.key
        b.setAttribute('aria-expanded', String(l.open))
        b.setAttribute('aria-current', String(l.selected))
        b.append(el('span', { text: `${l.count} 件`, cls: 'count' }))
        if (l.faults > 0) b.append(el('span', { text: `エラー ${l.faults}`, cls: 'flag' }))
        return el('li', { attrs: { draggable: 'true' } }, [grip(), b])
      }
      const b = button('', () => set(select(state ?? s, { kind: 'item', id: l.id }), { detail: true }))
      b.className = 'line item'
      b.dataset.key = l.key
      b.setAttribute('aria-current', String(l.selected))
      b.append(el('span', { text: l.label === '' ? '（ラベルなし）' : l.label, cls: l.label === '' ? 'label empty' : 'label' }))
      if (l.faults.length > 0) b.append(el('span', { text: 'エラー', cls: 'flag' }))
      return el('li', { cls: l.inFolder ? 'inner' : undefined, attrs: { draggable: 'true' } }, [grip(), b])
    }),
  )
  if (focusRow && s.focus) /** @type {HTMLElement | null} */ (list.querySelector(`[data-key="${CSS.escape(s.focus)}"]`))?.focus()
}

// 行そのものもドラッグできる。ボタンからドラッグを始めないブラウザでは、ドラッグハンドルから
// 始める。
const grip = () => el('span', { cls: 'grip', text: '⠿', attrs: { 'aria-hidden': 'true' } })

/** @param {Element} li */
const keyOf = li => li.querySelector('[data-key]')?.getAttribute('data-key') ?? null

/**
 * 行はイベントの target でなく、ポインタの高さで決める。行と行のすき間の上では target
 * が一覧そのものになり、一覧の末尾と読めてしまう。
 * @param {DragEvent} e
 * @returns {Spot | null}
 */
function under(e) {
  const lis = [...byId('list').children]
  const li = lis.find(x => e.clientY < x.getBoundingClientRect().bottom)
  if (!li) return target(/** @type {State} */ (state), /** @type {Held} */ (held), null, 1)
  const key = keyOf(li)
  if (key === null) return null
  const r = li.getBoundingClientRect()
  return target(/** @type {State} */ (state), /** @type {Held} */ (held), key, (e.clientY - r.top) / r.height)
}

function unmark() {
  for (const x of byId('list').querySelectorAll('[data-drop]')) {
    const li = /** @type {HTMLElement} */ (x)
    delete li.dataset.drop
    delete li.dataset.inner
  }
}

/**
 * 一覧の行は lines(s) と 1 対 1（drawList がそう描く）。
 * @param {State} s
 * @param {Spot} spot
 */
function mark(s, spot) {
  unmark()
  const m = dropMark(s, spot)
  const at = m ? byId('list').children[m.at] : undefined
  if (!m || !(at instanceof HTMLElement)) return
  at.dataset.drop = m.side
  if (m.inner) at.dataset.inner = ''
}

function drawFaults() {
  const s = state
  const box = document.getElementById('faults')
  if (!s || !box || s.selected?.kind !== 'item') return
  const fs = faults(s).get(s.selected.id) ?? []
  box.replaceChildren(...fs.map(f => el('li', { text: f })))
  box.hidden = fs.length === 0
}

/** @param {Step} to */
const stepButtons = to => () => set(step(/** @type {State} */ (state), to))

function moves() {
  return el('div', { cls: 'row', attrs: { role: 'group', 'aria-label': '並べ替え' } }, [
    button('上へ', stepButtons(-1)),
    button('下へ', stepButtons(1)),
    button('先頭へ', stepButtons('first')),
    button('末尾へ', stepButtons('last')),
  ])
}

function drawDetail() {
  const s = state
  const pane = byId('detail')
  confirming = null
  if (!s) {
    pane.replaceChildren(el('p', { cls: 'hint', text: '下書きを開くと、ここで項目を直せます。' }))
    return
  }
  if (!s.selected) {
    pane.replaceChildren(el('p', { cls: 'hint', text: '一覧から項目かフォルダを選んでください。並べ替えは、行のドラッグ、「上へ」「下へ」などのボタン、Alt+↑ / Alt+↓ で行えます。' }))
    return
  }
  if (s.selected.kind === 'folder') return drawFolder(s.selected.name)
  const r = row(s, s.selected.id)
  if (!r) {
    pane.replaceChildren()
    return
  }
  const id = r.id
  const label = /** @type {HTMLInputElement} */ (el('input', { attrs: { id: 'f-label', type: 'text', autocomplete: 'off' } }))
  label.value = r.label
  label.addEventListener('input', () => set(edit(/** @type {State} */ (state), id, { label: label.value })))
  const send = /** @type {HTMLTextAreaElement} */ (el('textarea', { attrs: { id: 'f-send', rows: '6', spellcheck: 'false' } }))
  send.value = r.send
  send.addEventListener('input', () => set(edit(/** @type {State} */ (state), id, { send: send.value })))
  const NEW = '\u0000new'
  const pick = /** @type {HTMLSelectElement} */ (el('select', { attrs: { id: 'f-folder' } }))
  pick.append(el('option', { text: 'バーに直接', attrs: { value: '' } }))
  for (const f of folders(s)) pick.append(el('option', { text: f, attrs: { value: f } }))
  pick.append(el('option', { text: '新しいフォルダ…', attrs: { value: NEW } }))
  pick.value = r.folder ?? ''
  const fresh = /** @type {HTMLInputElement} */ (el('input', { attrs: { id: 'f-new-folder', type: 'text', autocomplete: 'off', placeholder: '新しいフォルダ名' } }))
  const put = button('このフォルダへ移す', () => set(setFolder(/** @type {State} */ (state), id, fresh.value), { detail: true }))
  const freshRow = el('div', { cls: 'row' }, [fresh, put])
  freshRow.hidden = true
  fresh.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !composing(e)) put.click()
  })
  pick.addEventListener('change', () => {
    if (pick.value === NEW) {
      freshRow.hidden = false
      fresh.focus()
      return
    }
    set(setFolder(/** @type {State} */ (state), id, pick.value === '' ? undefined : pick.value), { detail: true })
  })
  const faultList = el('ul', { cls: 'faults', attrs: { id: 'faults', 'aria-live': 'polite' } })
  pane.replaceChildren(
    el('h2', { text: '項目' }),
    el('label', { text: 'ラベル', attrs: { for: 'f-label' } }),
    label,
    el('label', { text: '本文（送る文。{名前} があると、ボタンを押したときに穴埋め欄が出ます。波括弧そのものは {{ と }}。ブランチ名からプレースホルダに値を入れる設定は /config の prompt-bookmarks）', attrs: { for: 'f-send' } }),
    send,
    el('label', { text: 'フォルダ', attrs: { for: 'f-folder' } }),
    pick,
    freshRow,
    faultList,
    moves(),
    el('div', { cls: 'row' }, [button('この項目を削除', () => set(removeRow(/** @type {State} */ (state), id), { detail: true }), 'danger')]),
  )
  drawFaults()
}

/** @param {string} name */
function drawFolder(name) {
  const pane = byId('detail')
  const input = /** @type {HTMLInputElement} */ (el('input', { attrs: { id: 'f-folder-name', type: 'text', autocomplete: 'off' } }))
  input.value = name
  const err = el('p', { cls: 'error', attrs: { id: 'f-folder-error', 'aria-live': 'polite' } })
  const apply = () => {
    const r = rename(/** @type {State} */ (state), name, input.value)
    if (typeof r === 'string') err.textContent = r
    else set(r, { detail: true })
  }
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !composing(e)) apply()
  })
  /** @param {'all' | 'keep'} which */
  const press = which => {
    const p = folderPress(/** @type {State} */ (state), name, confirming, which)
    if (p.next) return set(p.next, { detail: true })
    confirming = p.armed
    all.textContent = confirming === 'all' ? 'もう一度押すと、中の項目ごと削除します' : '中身ごと削除'
    keep.textContent = confirming === 'keep' ? 'もう一度押すと、中の項目をバーに戻します' : '中身をバーに戻して削除'
  }
  const all = button('中身ごと削除', () => press('all'), 'danger')
  const keep = button('中身をバーに戻して削除', () => press('keep'))
  const empty = emptyFolders(/** @type {State} */ (state)).includes(name)
  pane.replaceChildren(
    el('h2', { text: 'フォルダ' }),
    el('label', { text: 'フォルダ名', attrs: { for: 'f-folder-name' } }),
    el('div', { cls: 'row' }, [input, button('名前を変える', apply)]),
    err,
    moves(),
    ...(empty
      ? [
          el('p', { cls: 'hint', text: '空のフォルダです。項目を入れるまで保存されません。一覧の項目をこのフォルダの行へドラッグするか、項目の「フォルダ」で選んで入れてください。' }),
          el('div', { cls: 'row' }, [button('このフォルダを削除', () => press('all'), 'danger')]),
        ]
      : [el('div', { cls: 'row' }, [keep, all])]),
  )
}

async function save() {
  const s = state
  if (!s || !doc || saving) return
  saving = true
  reloadArmed = false
  say('保存しています…')
  try {
    const r = await saveDraft(doc, s)
    if (r.apply && state) state = r.apply(state)
    say(r.say)
  } finally {
    saving = false
    drawStatus()
  }
}

async function reload() {
  if (!doc || saving) return
  reloadArmed = false
  // reloadDraft は reject しない。ここで捕まえるのは読んだものを描くときの失敗で、読み
  // 取りの失敗と同じに言う。ボタンを押した所より上には、捕まえるものが無い。
  try {
    took(await reloadDraft(doc))
  } catch (e) {
    say(readFailedText(e))
  }
}

/**
 * @param {{ say?: string, apply: (cur: State | null) => State | null }} r
 */
function took(r) {
  const next = r.apply(state)
  if (next !== state) {
    if (next) set(next, { detail: true })
    else {
      state = null
      drawDetail()
    }
  }
  if (r.say !== undefined) say(r.say)
}

async function start() {
  try {
    await begin()
  } catch (e) {
    const text = stoppedText(e)
    // ステータスの表示を描けないときは、ページの先頭に言う。drawStatus はボタンを 1 つずつ
    // 取りに行き、ページにボタンが無いことも、始まりが止まる原因の 1 つ。
    try {
      say(text)
    } catch {
      document.body.prepend(el('p', { cls: 'error', text }))
    }
  }
}

async function begin() {
  byId('save').addEventListener('click', () => void save())
  byId('discard').addEventListener('click', () => state && set(discard(state), { detail: true }))
  byId('reload').addEventListener('click', () => {
    const p = reloadPress(state, reloadArmed)
    reloadArmed = p.armed
    if (p.fire) void reload()
    else drawStatus()
  })
  byId('add').addEventListener('click', () => state && set(addRow(state), { detail: true }))
  const form = byId('new-folder')
  const folderName = /** @type {HTMLInputElement} */ (byId('new-folder-name'))
  const shut = () => {
    form.hidden = true
    folderName.value = ''
    byId('new-folder-error').textContent = ''
    byId('add-folder').focus()
  }
  const make = () => {
    if (!state) return
    const r = addFolder(state, folderName.value)
    if (typeof r === 'string') {
      byId('new-folder-error').textContent = r
      return
    }
    shut()
    set(r, { detail: true, focus: 'row' })
  }
  byId('add-folder').addEventListener('click', () => {
    form.hidden = false
    folderName.focus()
  })
  byId('new-folder-make').addEventListener('click', make)
  byId('new-folder-cancel').addEventListener('click', shut)
  folderName.addEventListener('keydown', e => {
    if (composing(e)) return
    if (e.key !== 'Enter' && e.key !== 'Escape') return
    // キーをここで止める。止めないと、そのときにはもうフォーカスがフォルダの行に
    // 移っていて、キーがその行を押し、フォルダが開く。
    e.preventDefault()
    if (e.key === 'Enter') make()
    else shut()
  })
  byId('list').addEventListener('keydown', e => {
    if (!state) return
    const focused = /** @type {HTMLElement} */ (e.target).closest('[data-key]')?.getAttribute('data-key') ?? null
    const moved = keyMove(state, e, focused)
    if (!moved) return
    e.preventDefault()
    set(moved.next, { focus: 'row', detail: moved.detail })
  })
  const list = byId('list')
  list.addEventListener('dragstart', e => {
    const li = e.target instanceof Element ? e.target.closest('li') : null
    const key = li ? keyOf(li) : null
    if (!state || !li || !key || !e.dataTransfer) return
    held = fromLineKey(key)
    heldFrom = state.rows
    e.dataTransfer.effectAllowed = 'move'
    // 独自の型だけを載せ、文字としては載せない。文字を打てる所やページの外にドロップ
    // しても、何も書かれない。
    e.dataTransfer.setData('application/x-prompt-bookmarks', key)
    // ブラウザが行の絵を撮った後にする。先にすると、その絵も薄くなる。
    setTimeout(() => held && li.classList.add('held'))
  })
  // ページの外からのドラッグでは held は null のままで、受けない。ブラウザのふだんの
  // 扱いに任せる。
  list.addEventListener('dragover', e => {
    if (!state || !held) return
    const spot = under(e)
    if (!spot) return unmark()
    e.preventDefault()
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
    mark(state, spot)
  })
  list.addEventListener('dragleave', e => {
    // 行から次の行へ移るときも行を離れる。ドロップ位置の表示を消すのは一覧を離れたときだけ。
    if (!(e.relatedTarget instanceof Node && list.contains(e.relatedTarget))) unmark()
  })
  list.addEventListener('drop', e => {
    if (!state || !held) return
    e.preventDefault()
    const h = held
    const spot = under(e)
    const same = heldFrom === state.rows
    held = null
    unmark()
    if (spot && same) set(moveTo(state, h, spot), { detail: true, focus: 'row' })
  })
  // ドロップした後は、再描画でドラッグ中の行が消えるので、ここには来ない。ドロップした
  // ほうで片付ける。
  list.addEventListener('dragend', () => {
    held = null
    unmark()
    for (const x of list.querySelectorAll('.held')) x.classList.remove('held')
  })
  // ブラウザが確認のダイアログを出さないこともある。ページは claude.ai のフレームの
  // 中で動き、フレームはダイアログを出させてもらえないことがある。そのときは、タブは
  // そのまま閉じる。
  window.addEventListener('beforeunload', e => {
    if (hasUnsaved(state)) e.preventDefault()
  })
  drawDetail()
  say('下書きを読み込んでいます…')
  const r = await openDraft(async () => {
    const [db, user] = await Promise.all([window.claude?.use('db'), window.claude?.use('user')])
    const me = user ? await user.id() : null
    return db && me ? db.collection(`data/users/${me}`).doc('bookmarks') : null
  })
  doc = r.port
  took(r)
}

void start()
