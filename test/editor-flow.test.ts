import { expect, test } from 'claude-code/testing'

import {
  addFolder,
  draft,
  dropFolder,
  dropMark,
  edit,
  folderPress,
  fromLineKey,
  hasUnsaved,
  isDirty,
  keyMove,
  lineKey,
  lines,
  load,
  moveTo,
  openDraft,
  reloadDraft,
  reloadPress,
  saveDraft,
  secondPress,
  select,
  setFolder,
  statusOf,
  step,
  stoppedText,
  toggle,
  type Held,
  type Port,
  type State,
} from '../src/editor/model.js'

import type { Bookmark } from '../types'

const bm = (label: string, folder?: string, send = label): Bookmark => (folder === undefined ? { label, send } : { label, folder, send })
const DOC = { items: [bm('A'), bm('x', 'F'), bm('y', 'F'), bm('B')] }
const start = (): State => load(DOC)
const labels = (s: State) => s.rows.map(r => r.label)

const SAVED = '保存しました。数秒でファイルに反映され、端末のバーの上に「取り込みました」と出ます。出ないときは、バーの「編集」→「画面で編集」を押してください（そのときに取り込みます）'
const CHANGED = '別のタブか端末で下書きが変わりました。「読み込み直す」で今の下書きを開いてから、もう一度直してください'
const NO_DRAFT_TO_SAVE = '下書きがありません（しばらく保存が無いか、ブックマークのファイルが変わると、消えます）。端末のバーで「編集」→「画面で編集」を押してから、もう一度保存してください'
const NO_DRAFT_TO_READ = '下書きがありません（しばらく保存が無いか、ブックマークのファイルが変わると、消えます）。端末のバーで「編集」→「画面で編集」を押してから、「読み込み直す」を押してください'
const RELOAD = '読み込み直す'
const RELOAD_ARMED = 'もう一度押すと、保存していない変更を捨てて読み込み直します'
const IDLE = { said: '', saving: false, reloadArmed: false }

// fail に渡した値をそのまま reject するのは、ストアの呼び出しが code を持つエラーで
// reject するのに合わせるため。
function store(data?: Record<string, unknown>, fail: { get?: unknown; update?: unknown } = {}) {
  const writes: Record<string, unknown>[] = []
  let held = data
  const port: Port = {
    get: async () => {
      if (fail.get !== undefined) throw fail.get
      const now = held
      return now === undefined ? { exists: false, data: () => undefined } : { exists: true, data: () => now }
    },
    update: async d => {
      if (fail.update !== undefined) throw fail.update
      writes.push(d)
      held = d
    },
  }
  return { port, writes }
}

test('lineKey はフォルダ名に何が入っていても行やフォルダを指すキーを作り、fromLineKey で元に戻る', () => {
  const named: Held[] = [{ kind: 'item', id: 3 }, { kind: 'folder', name: 'PR' }, { kind: 'folder', name: ' a:b ' }, { kind: 'folder', name: 'item:1' }]
  expect(named.map(h => fromLineKey(lineKey(h)))).toEqual(named)
  expect([lineKey({ kind: 'item', id: 3 }), lineKey({ kind: 'folder', name: 'PR' })]).toEqual(['item:3', 'folder:PR'])
  expect(lines(toggle(start(), 'F')).map(l => l.key)).toEqual(['item:1', 'folder:F', 'item:2', 'item:3', 'item:4'])
})

test('編集画面のステータスの表示は変更の有無を出し、「保存」と「変更を捨てる」は変更があって保存中でないときだけ押せる', () => {
  const clean = start()
  const dirty = edit(clean, 1, { label: 'A2' })
  expect(statusOf(clean, IDLE)).toEqual({ canAdd: true, canSave: false, canDiscard: false, canReload: true, reload: RELOAD, text: '変更はありません', tone: 'clean', note: '' })
  expect(statusOf(dirty, IDLE)).toEqual({ canAdd: true, canSave: true, canDiscard: true, canReload: true, reload: RELOAD, text: '保存していない変更があります', tone: 'dirty', note: '' })
  const saving = statusOf(dirty, { said: '保存しています…', saving: true, reloadArmed: false })
  expect([saving.canSave, saving.canDiscard, saving.text, saving.tone]).toEqual([false, false, '保存しています…', 'dirty'])
  expect(statusOf(step(select(clean, { kind: 'item', id: 1 }), -1), IDLE).note).toBe('これより前には動かせません')
})

test('「読み込み直す」は保存中は押せず、1 回目を押した後はボタンの文が「もう一度押すと…」に変わる', () => {
  const dirty = edit(start(), 1, { label: 'A2' })
  const saving = statusOf(dirty, { said: '保存しています…', saving: true, reloadArmed: false })
  const armed = statusOf(dirty, { ...IDLE, reloadArmed: true })
  expect([saving.canReload, armed.canReload, armed.reload, statusOf(null, IDLE).canReload]).toEqual([false, true, RELOAD_ARMED, true])
})

test('編集画面のステータスの表示は取り込めないエラーの数と空のフォルダの名前を出し、空のフォルダは保存されないと言う', () => {
  let s = edit(start(), 4, { label: '', send: '' })
  const made = addFolder(s, 'G')
  if (typeof made === 'string') throw new Error(made)
  s = made
  expect(statusOf(s, IDLE).text).toBe('保存していない変更があります。エラーが 2 件あり、取り込めません（保存はできます）。空のフォルダ（G）は、項目を入れるまで保存されません')
  const saved = statusOf(s, { ...IDLE, said: SAVED })
  expect(saved.text.startsWith(`${SAVED}。エラーが`)).toBe(true)
})

test('下書きを開いていないときは「読み込み直す」のほかは押せず、ステータスの表示には編集画面が言ったことが出る', () => {
  expect(statusOf(null, { ...IDLE, said: NO_DRAFT_TO_READ })).toEqual({ canAdd: false, canSave: false, canDiscard: false, canReload: true, reload: RELOAD, text: NO_DRAFT_TO_READ, tone: null, note: '' })
})

test('openDraft は下書きのドキュメントを開き、「読み込み直す」と同じ読み方で状態を作る', async () => {
  const { port } = store(DOC)
  const r = await openDraft(async () => port)
  expect([r.port === port, r.say, r.apply(null)]).toEqual([true, undefined, start()])
  const none = await openDraft(async () => store().port)
  expect([none.say, none.apply(start())]).toEqual([NO_DRAFT_TO_READ, null])
})

test('openDraft は、下書きを読めないときや、ランタイムが約束しない形で失敗したときに、止まった理由を出す', async () => {
  const closed = await openDraft(async () => null)
  expect([closed.port, closed.say, closed.apply(null)]).toEqual([null, 'この表示では下書きを読めません。claude.ai にログインして、このページを開き直してください', null])
  const refused = await openDraft(async () => {
    throw { code: 'not_granted' }
  })
  const thrown = await openDraft(() => {
    throw new TypeError('x')
  })
  expect([refused.port, refused.say, thrown.say, thrown.apply(null)]).toEqual([
    null,
    '編集画面を起動できませんでした（not_granted）。このページを開き直してください',
    '編集画面を起動できませんでした（TypeError: x）。このページを開き直してください',
    null,
  ])
  expect(stoppedText(new TypeError('y'))).toBe('編集画面を起動できませんでした（TypeError: y）。このページを開き直してください')
})

test('saveDraft は下書きを書き、終わった時点で編集画面が持つ状態に、書いたものを保存済みとして付ける（その間の変更は未保存のまま）', async () => {
  const { port, writes } = store(DOC)
  const s = edit(start(), 1, { label: 'A2' })
  const r = await saveDraft(port, s)
  expect([r.say, writes]).toEqual([SAVED, [draft(s)]])
  if (!r.apply) throw new Error('a save that wrote gives apply')
  expect(isDirty(r.apply(s))).toBe(false)
  const later = r.apply(edit(s, 1, { label: 'A3' }))
  expect([isDirty(later), labels(later)[0], later.saved]).toEqual([true, 'A3', draft(s)])
})

test('saveDraft は、読んだ後に別のタブか端末で下書きが変わっていたら、何も書かずにそう伝える', async () => {
  const s = edit(start(), 1, { label: 'A2' })
  for (const other of [{ items: [bm('C')] }, { items: 'not a list' }]) {
    const { port, writes } = store(other)
    const r = await saveDraft(port, s)
    expect([r.say, r.apply, writes]).toEqual([CHANGED, undefined, []])
  }
})

test('saveDraft は上書きする下書きが無ければ何も書かない（ストアに無いときと、書く前に消えて update が invalid_argument で拒否するとき）', async () => {
  const s = edit(start(), 1, { label: 'A2' })
  const none = store()
  const gone = store(DOC, { update: { code: 'invalid_argument' } })
  for (const { port, writes } of [none, gone]) {
    const r = await saveDraft(port, s)
    expect([r.say, r.apply, writes]).toEqual([NO_DRAFT_TO_SAVE, undefined, []])
  }
})

test('saveDraft がほかの理由で失敗したときは、ストアのエラーの code を、それが無ければエラーを出す', async () => {
  const s = edit(start(), 1, { label: 'A2' })
  const said = await Promise.all([
    saveDraft(store(DOC, { get: { code: 'unavailable' } }).port, s),
    saveDraft(store(DOC, { update: { code: 'resource_exhausted' } }).port, s),
    saveDraft(store(DOC, { get: new Error('x') }).port, s),
  ])
  expect(said.map(r => [r.say, r.apply])).toEqual([
    ['保存できませんでした（unavailable）。もう一度押してください', undefined],
    ['保存できませんでした（resource_exhausted）。もう一度押してください', undefined],
    ['保存できませんでした（Error: x）。もう一度押してください', undefined],
  ])
})

test('reloadDraft はストアの下書きを読み、前も今もあるフォルダだけを開いたままにし、何も選ばない状態で始める', async () => {
  const { port } = store({ items: [bm('x', 'F'), bm('g', 'G'), bm('C')] })
  const r = await reloadDraft(port)
  expect(r.say).toBe(undefined)
  const cur = select({ ...toggle(start(), 'F'), open: ['F', 'H'] }, { kind: 'folder', name: 'F' })
  const next = r.apply(cur)
  expect([next?.open, next?.selected, next && labels(next), next && isDirty(next)]).toEqual([['F'], null, ['x', 'g', 'C'], false])
  expect(r.apply(null)?.open).toEqual([])
})

test('reloadDraft は何も変わっていなくても行を作り直し、読み直す前に始めたドラッグを後でドロップさせない', async () => {
  const cur = start()
  const next = (await reloadDraft(store(DOC).port)).apply(cur)
  expect([next?.rows === cur.rows, next?.rows]).toEqual([false, cur.rows])
})

test('reloadDraft は、ストアに下書きが無ければ状態を手放し、形の違う下書きや読み込みの失敗では状態をそのままにして理由を出す', async () => {
  const cur = start()
  const none = await reloadDraft(store().port)
  expect([none.say, none.apply(cur)]).toEqual([NO_DRAFT_TO_READ, null])
  const odd = await reloadDraft(store({ items: [{ label: 'a' }] }).port)
  expect([odd.say, odd.apply(cur) === cur]).toEqual(['下書きの形が想定と違います', true])
  const failed = await reloadDraft(store(DOC, { get: { code: 'unavailable' } }).port)
  expect([failed.say, failed.apply(cur) === cur, failed.apply(null)]).toEqual(['読み込めませんでした（unavailable）', true, null])
})

test('keyMove の Alt+↑ / Alt+↓ は選んだ行を動かし、focus のある選ばれていない行は先に選んで、そのときだけ詳細を描き直す', () => {
  const s = select(start(), { kind: 'item', id: 1 })
  const down = { altKey: true, key: 'ArrowDown' }
  const up = { altKey: true, key: 'ArrowUp' }
  const same = keyMove(s, down, 'item:1')
  expect([same && labels(same.next), same?.next.selected, same?.detail]).toEqual([['x', 'y', 'A', 'B'], { kind: 'item', id: 1 }, false])
  const other = keyMove(s, up, 'item:4')
  expect([other && labels(other.next), other?.next.selected, other?.next.focus, other?.detail]).toEqual([['A', 'B', 'x', 'y'], { kind: 'item', id: 4 }, 'item:4', true])
  const folder = keyMove(s, up, 'folder:F')
  expect([folder?.next.selected, folder?.detail]).toEqual([{ kind: 'folder', name: 'F' }, true])
  const off = keyMove(s, down, null)
  expect([off && labels(off.next), off?.detail]).toEqual([['x', 'y', 'A', 'B'], false])
  expect([keyMove(s, { altKey: false, key: 'ArrowDown' }, 'item:1'), keyMove(s, { altKey: true, key: 'ArrowLeft' }, 'item:1')]).toEqual([null, null])
})

test('folderPress でフォルダを消すには同じボタンを 2 回押し、途中でもう一方のボタンを押すと、そちらが 2 回目を待つ', () => {
  const s = select(toggle(start(), 'F'), { kind: 'folder', name: 'F' })
  const first = folderPress(s, 'F', null, 'all')
  expect(first).toEqual({ armed: 'all' })
  expect(folderPress(s, 'F', 'all', 'all')).toEqual({ armed: null, next: dropFolder(s, 'F', false) })
  const switched = folderPress(s, 'F', 'all', 'keep')
  expect(switched).toEqual({ armed: 'keep' })
  const kept = folderPress(s, 'F', 'keep', 'keep').next
  expect(kept && labels(kept)).toEqual(['A', 'x', 'y', 'B'])
})

test('folderPress で空のフォルダは、失うものが無いので 1 回押すと消える', () => {
  const made = addFolder(start(), 'G')
  if (typeof made === 'string') throw new Error(made)
  const gone = folderPress(made, 'G', null, 'all').next
  expect(gone && lines(gone).map(l => l.key)).toEqual(['item:1', 'folder:F', 'item:4'])
})

test('「読み込み直す」は保存していない変更があれば 2 回押しが要り、変更が無いとき、空のフォルダを足しただけのとき、下書きが無いときは 1 回で読み直す', () => {
  const dirty = edit(start(), 1, { label: 'A2' })
  const first = reloadPress(dirty, false)
  expect([first, reloadPress(dirty, first.armed)]).toEqual([
    { armed: true, fire: false },
    { armed: false, fire: true },
  ])
  const made = addFolder(start(), 'G')
  if (typeof made === 'string') throw new Error(made)
  expect([reloadPress(start(), false), reloadPress(made, false), reloadPress(null, false)]).toEqual([
    { armed: false, fire: true },
    { armed: false, fire: true },
    { armed: false, fire: true },
  ])
  expect([hasUnsaved(dirty), hasUnsaved(made), hasUnsaved(null)]).toEqual([true, false, false])
})

test('secondPress は同じボタンの 2 回目で実行し、失うものが無いときは 1 回目で実行する', () => {
  expect([secondPress(null, 'a', false), secondPress('a', 'a', false), secondPress('b', 'a', false), secondPress(null, 'a', true)]).toEqual([
    { armed: 'a', fire: false },
    { armed: null, fire: true },
    { armed: 'a', fire: false },
    { armed: null, fire: true },
  ])
})

test('dropMark はドロップされる場所に表示を付ける（行の前、最後の後ろ、閉じたフォルダの見出し、開いたフォルダの行の後ろに同じ字下げで）', () => {
  const closed = start()
  expect(dropMark(closed, { folder: undefined, before: 'item:4' })).toEqual({ at: 2, side: 'before', inner: false })
  expect(dropMark(closed, { folder: undefined, before: null })).toEqual({ at: 2, side: 'after', inner: false })
  expect(dropMark(closed, { folder: 'F', before: null })).toEqual({ at: 1, side: 'into', inner: false })
  const open = toggle(start(), 'F')
  expect(dropMark(open, { folder: 'F', before: null })).toEqual({ at: 3, side: 'after', inner: true })
  expect(dropMark(open, { folder: 'F', before: 'item:3' })).toEqual({ at: 3, side: 'before', inner: true })
  expect([dropMark(open, { folder: undefined, before: 'item:9' }), dropMark(load({ items: [] }), { folder: undefined, before: null })]).toEqual([null, null])
})

test('並びもラベルも本文も変えずにフォルダだけを変えた変更（まだ項目の無いフォルダへ移す、フォルダからバーへ戻す）も、未保存の変更ありになって保存でき、保存すると変更なしに戻る', async () => {
  const s = start()
  const id = (label: string) => s.rows.find(r => r.label === label)!.id
  const made = addFolder(s, 'G')
  if (typeof made === 'string') throw new Error(made)
  const changes: [string, State, (string | undefined)[]][] = [
    ['新しい名前のフォルダへ', setFolder(s, id('B'), 'G'), [undefined, 'F', 'F', 'G']],
    ['作ったばかりの空のフォルダへ', moveTo(made, { kind: 'item', id: id('B') }, { folder: 'G', before: null }), [undefined, 'F', 'F', 'G']],
    ['フォルダからバーへ', setFolder(s, id('x'), undefined), [undefined, undefined, 'F', undefined]],
  ]
  for (const [how, t, folders] of changes) {
    const items = draft(t).items
    expect([how, items.map(b => `${b.label}:${b.send}`), items.map(b => b.folder)]).toEqual([how, ['A:A', 'x:x', 'y:y', 'B:B'], folders])
    const status = statusOf(t, IDLE)
    expect([how, isDirty(t), hasUnsaved(t), status.canSave, status.text]).toEqual([how, true, true, true, '保存していない変更があります'])
    const { port, writes } = store(DOC)
    const r = await saveDraft(port, t)
    expect([how, r.say, writes]).toEqual([how, SAVED, [draft(t)]])
    expect([how, r.apply && isDirty(r.apply(t))]).toEqual([how, false])
  }
})

test('saveDraft は、別のタブか端末でフォルダだけを変えて保存された下書きも、変わったと見分けて何も書かない', async () => {
  const s = edit(start(), 1, { label: 'A2' })
  for (const other of [{ items: [bm('A'), bm('x', 'F'), bm('y', 'F'), bm('B', 'G')] }, { items: [bm('A'), bm('x'), bm('y', 'F'), bm('B')] }]) {
    const { port, writes } = store(other)
    const r = await saveDraft(port, s)
    expect([r.say, r.apply, writes]).toEqual([CHANGED, undefined, []])
  }
})
