import { expect, test } from 'claude-code/testing'

import {
  addFolder,
  addRow,
  changedElsewhere,
  composing,
  discard,
  draft,
  dropFolder,
  edit,
  emptyFolders,
  faults,
  folders,
  fromDoc,
  isDirty,
  lines,
  load,
  markSaved,
  moveTo,
  removeRow,
  rename,
  row,
  select,
  setFolder,
  step,
  target,
  toggle,
  type Held,
  type State,
} from '../src/editor/model.js'

import type { Bookmark } from '../types'

const bm = (label: string, folder?: string, send = label): Bookmark => (folder === undefined ? { label, send } : { label, folder, send })
const DOC = { items: [bm('A'), bm('x', 'F'), bm('y', 'F'), bm('B')] }
const drafted = (data: unknown) => {
  const d = fromDoc(data)
  if (typeof d === 'string') throw new Error(d)
  return d
}
const start = (): State => load(drafted(DOC))
const shown = (s: State) => lines(s).map(l => (l.kind === 'folder' ? `[${l.name}${l.open ? '-' : '+'}${l.count}]` : `${l.inFolder ? '  ' : ''}${l.label}`))
const idOf = (s: State, label: string) => s.rows.find(r => r.label === label)!.id

test('fromDoc は mod が書く形の items を受け（folder は無くてよい）、base は返さず、items の無い下書きや描けない項目のある下書きは拒否する', () => {
  expect(fromDoc({ items: [{ send: 's', label: 'a' }, { folder: 'F', label: 'b', send: 't' }], base: 'h' })).toEqual({
    items: [
      { label: 'a', send: 's' },
      { label: 'b', folder: 'F', send: 't' },
    ],
  })
  expect(fromDoc({ base: 'h' })).toBe('下書きの形が想定と違います')
  expect(fromDoc({ base: 'h', items: [{ label: 'a' }] })).toBe('下書きの形が想定と違います')
  expect(fromDoc({ base: 'h', items: [{ label: 'a', send: 's', folder: 3 }] })).toBe('下書きの形が想定と違います')
  expect(fromDoc(null)).toBe('下書きの形が想定と違います')
})

test('fromDoc が拒否するのは項目を描けない下書きだけで、base が無いか文字列でない下書きは受け、余計なキーと undefined の folder は落とす', () => {
  const refused = [null, 'x', 3, [], {}, { items: {} }, { items: [null] }, { items: ['x'] }, { items: [['a']] }, { items: [{ send: 's' }] }, { items: [{ label: 1, send: 's' }] }, { items: [{ label: 'a', send: 's', folder: null }] }]
  for (const data of refused) expect([data, fromDoc(data)]).toEqual([data, '下書きの形が想定と違います'])
  expect(fromDoc({ base: 1, items: [{ label: 'a', send: 's', run: 1 }], x: 1 })).toEqual({ items: [{ label: 'a', send: 's' }] })
  const d = fromDoc({ items: [{ label: 'a', send: 's', folder: undefined }] })
  expect(typeof d === 'string' ? d : d.items.map(b => Object.keys(b))).toEqual([['label', 'send']])
})

test('fromDoc と edit は、label の両端の空白と send の末尾の改行を除いた値で持つ', () => {
  const read = fromDoc({ items: [{ label: ' a\u3000', send: 'x\n\n' }] })
  expect(read).toEqual({ items: [{ label: 'a', send: 'x' }] })
  let s = start()
  const id = idOf(s, 'A')
  s = edit(s, id, { send: 'line1\r\n' })
  s = edit(s, id, { label: ' A2 ' })
  expect([row(s, id)?.label, row(s, id)?.send]).toEqual(['A2', 'line1'])
})

test('lines はバーの並びどおりに並び、フォルダの中の行は開いている間だけ出る', () => {
  let s = start()
  expect(shown(s)).toEqual(['A', '[F+2]', 'B'])
  s = toggle(s, 'F')
  expect(shown(s)).toEqual(['A', '[F-2]', '  x', '  y', 'B'])
  expect(s.focus).toBe('folder:F')
  s = select(s, { kind: 'item', id: idOf(s, 'y') })
  expect(lines(s).filter(l => l.selected).map(l => l.kind === 'item' && l.label)).toEqual(['y'])
})

test('markSaved に保存した下書きを渡すと、保存の途中に加えた変更は未保存のまま残る', () => {
  let s = edit(start(), 1, { label: 'A2' })
  const written = draft(s)
  s = edit(s, 1, { label: 'A3' })
  s = markSaved(s, written)
  expect([isDirty(s), draft(s).items[0]!.label]).toEqual([true, 'A3'])
})

test('保存する下書きは items だけで、編集画面の行の id も base も含まない。編集で isDirty になり、markSaved で戻る', () => {
  let s = start()
  expect(isDirty(s)).toBe(false)
  s = edit(s, idOf(s, 'A'), { label: 'A2' })
  expect(isDirty(s)).toBe(true)
  expect(draft(s)).toEqual({ items: [{ label: 'A2', send: 'A' }, bm('x', 'F'), bm('y', 'F'), bm('B')] })
  s = markSaved(s)
  expect(isDirty(s)).toBe(false)
})

test('discard は最後に読んだか保存した状態に戻し、開いたフォルダは開いたまま保つ', () => {
  let s = toggle(start(), 'F')
  s = edit(s, idOf(s, 'x'), { send: 'changed' })
  s = discard(s)
  expect([isDirty(s), shown(s)]).toEqual([false, ['A', '[F-2]', '  x', '  y', 'B']])
})

test('changedElsewhere は items を中身で比べ、キーの順と、mod が動かす base の違いは変更とみなさない', () => {
  const s = start()
  const same = { base: 'b1', items: DOC.items.map(b => ({ send: b.send, ...(b.folder ? { folder: b.folder } : {}), label: b.label })) }
  expect(changedElsewhere(s, drafted(same))).toBe(false)
  expect(changedElsewhere(s, { items: DOC.items.slice(1) })).toBe(true)
})

test('faults は、下書きを取り込めなくするエラーを行ごとに挙げる', () => {
  let s = start()
  s = edit(s, idOf(s, 'y'), { label: 'x' })
  s = addRow(s)
  const f = faults(s)
  expect(f.get(s.rows[2]!.id)).toEqual(['同じフォルダに同じラベルがあります'])
  expect(f.get(s.rows[1]!.id)).toBe(undefined)
  expect(f.get(s.next - 1)).toEqual(['ラベルが空です', '本文が空です'])
  const slashed = load({ items: [bm('A', 'a/b'), bm('B', '  ')] })
  expect([faults(slashed).get(idOf(slashed, 'A')), faults(slashed).get(idOf(slashed, 'B'))]).toEqual([['フォルダ名に / は使えません'], ['フォルダ名が空です']])
})

test('setFolder は空か "/" を含む入力のフォルダ名を、登録欄と同じく拒否し、理由を note に出す', () => {
  const s = start()
  const id = idOf(s, 'A')
  for (const [typed, why] of [
    ['  ', 'フォルダ名を入れてください'],
    ['a/b', 'フォルダ名に / は使えません'],
  ] as const) {
    const t = setFolder(s, id, typed)
    expect([typed, t.note, t.rows, t.focus]).toEqual([typed, why, s.rows, `item:${id}`])
  }
})

test('addRow は新しい行をバーの末尾に選んだ状態で足し、removeRow でその行を消すと選択が外れる', () => {
  let s = addRow(start())
  const id = s.next - 1
  expect([shown(s), s.selected, s.focus]).toEqual([['A', '[F+2]', 'B', ''], { kind: 'item', id }, `item:${id}`])
  s = removeRow(s, id)
  expect([shown(s), s.selected]).toEqual([['A', '[F+2]', 'B'], null])
})

test('setFolder は既存のフォルダに入れる行をその最後の後ろに置いてフォルダを開き、それ以外は行をその場に残す', () => {
  let s = start()
  s = setFolder(s, idOf(s, 'A'), 'F')
  expect([shown(s), s.focus]).toEqual([['[F-3]', '  x', '  y', '  A', 'B'], `item:${idOf(s, 'A')}`])
  s = setFolder(s, idOf(s, 'B'), '  G ')
  expect(shown(s)).toEqual(['[F-3]', '  x', '  y', '  A', '[G-1]', '  B'])
  s = setFolder(s, idOf(s, 'x'), undefined)
  expect(shown(s)).toEqual(['x', '[F-2]', '  y', '  A', '[G-1]', '  B'])
})

test('step は選んだ行やフォルダを動かして focus を保ち、動かせないときは理由を note に出す', () => {
  let s = select(start(), { kind: 'item', id: 1 })
  s = step(s, 'last')
  expect([shown(s), s.focus, s.note]).toEqual([['[F+2]', 'B', 'A'], 'item:1', null])
  s = step(s, 1)
  expect([shown(s), s.note]).toEqual([['[F+2]', 'B', 'A'], 'これより後ろには動かせません'])
  s = select(s, { kind: 'folder', name: 'F' })
  s = step(s, 1)
  expect([shown(s), s.focus]).toEqual([['B', '[F+2]', 'A'], 'folder:F'])
  s = toggle(s, 'F')
  s = select(s, { kind: 'item', id: idOf(s, 'y') })
  s = step(s, 'first')
  expect(shown(s)).toEqual(['B', '[F-2]', '  y', '  x', 'A'])
})

test('step は同じフォルダに同じラベルの行があっても、選んだ行のほうを動かす', () => {
  let s = toggle(start(), 'F')
  s = edit(s, idOf(s, 'y'), { label: 'x', send: 'second' })
  const second = s.rows.find(r => r.send === 'second')!.id
  s = step(select(s, { kind: 'item', id: second }), -1)
  expect(lines(s).flatMap(l => (l.kind === 'item' && l.inFolder ? [s.rows.find(r => r.id === l.id)!.send] : []))).toEqual(['second', 'x'])
})

test('rename はフォルダの名前を変えて開いたまま選んだ状態に保ち、拒否するときは理由の文字列を返す', () => {
  let s = toggle(start(), 'F')
  const r = rename(s, 'F', ' G ')
  if (typeof r === 'string') throw new Error(r)
  expect([shown(r), r.selected]).toEqual([['A', '[G-2]', '  x', '  y', 'B'], { kind: 'folder', name: 'G' }])
  expect(rename(s, 'F', '')).toBe('フォルダ名を入れてください')
  s = setFolder(s, idOf(s, 'B'), 'H')
  expect(rename(s, 'F', 'H')).toBe('同じ名前のフォルダがあります')
})

test('dropFolder はフォルダを中の行ごと消すか、中の行をフォルダのあった所からバーに出す', () => {
  const s = select(toggle(start(), 'F'), { kind: 'folder', name: 'F' })
  expect(shown(dropFolder(s, 'F', false))).toEqual(['A', 'B'])
  const kept = dropFolder(s, 'F', true)
  expect([shown(kept), kept.selected, kept.open]).toEqual([['A', 'x', 'y', 'B'], null, []])
})

const item = (s: State, label: string): Held => ({ kind: 'item', id: idOf(s, label) })
const F: Held = { kind: 'folder', name: 'F' }
const END = { folder: undefined, before: null } as const
const into = (folder: string, before: string | null = null) => ({ folder, before })
const before = (key: string) => ({ folder: undefined, before: key })

test('target は行の上半分なら前、下半分なら後ろをドロップ先にし、その行のあるフォルダに入れる', () => {
  const s = toggle(start(), 'F')
  const a = item(s, 'A')
  expect(target(s, a, 'item:4', 0.4)).toEqual(before('item:4'))
  expect(target(s, a, 'item:4', 0.6)).toEqual(END)
  expect(target(s, a, 'item:2', 0.4)).toEqual(into('F', 'item:2'))
  expect(target(s, a, 'item:2', 0.6)).toEqual(into('F', 'item:3'))
  expect(target(s, a, 'item:3', 0.6)).toEqual(into('F'))
  expect(target(s, a, null, 0)).toEqual(END)
})

test('target で行を閉じたフォルダの見出しの真ん中にドロップすると中に入り、開いた見出しの下半分なら中の先頭に入る', () => {
  const s = start()
  const a = item(s, 'A')
  expect(target(s, a, 'folder:F', 0.2)).toEqual(before('folder:F'))
  expect(target(s, a, 'folder:F', 0.5)).toEqual(into('F'))
  expect(target(s, a, 'folder:F', 0.8)).toEqual(before('item:4'))
  const o = toggle(s, 'F')
  expect(target(o, a, 'folder:F', 0.4)).toEqual(before('folder:F'))
  expect(target(o, a, 'folder:F', 0.5)).toEqual(into('F', 'item:2'))
})

test('target でフォルダをドロップできるのはバーの項目の間だけで、開いたフォルダの中の行の上では、そのフォルダの行を越えた先になる', () => {
  const s = toggle(start(), 'F')
  expect(target(s, F, 'folder:F', 0.4)).toEqual(before('folder:F'))
  expect(target(s, F, 'folder:F', 0.5)).toEqual(before('item:4'))
  expect(target(s, F, 'item:2', 0.1)).toEqual(before('item:4'))
  expect(target(s, F, 'item:1', 0.9)).toEqual(before('folder:F'))
  const closed = start()
  expect(target(closed, F, 'folder:F', 0.5)).toEqual(before('item:4'))
  expect(target(closed, F, 'folder:F', 0.4)).toEqual(before('folder:F'))
  expect(target(closed, F, null, 1)).toEqual(END)
})

test('moveTo でバーにドロップすると、ドラッグ中のものだけが動き、それが選ばれて focus が移る', () => {
  const s = start()
  const t = moveTo(s, item(s, 'A'), END)
  expect([shown(t), t.selected, t.focus]).toEqual([['[F+2]', 'B', 'A'], item(s, 'A'), 'item:1'])
  expect(shown(moveTo(s, F, END))).toEqual(['A', 'B', '[F+2]'])
  expect(shown(moveTo(s, item(s, 'B'), before('item:1')))).toEqual(['B', 'A', '[F+2]'])
  expect(shown(moveTo(s, F, before('item:1')))).toEqual(['[F+2]', 'A', 'B'])
})

test('moveTo でドラッグ中の行のすぐ前か後ろにドロップしても、ファイルの並びも含めて何も変わらない', () => {
  const s = load({ items: [bm('x', 'F'), bm('A'), bm('y', 'F'), bm('B')] })
  for (const [held, spot] of [
    [item(s, 'A'), before('item:2')],
    [item(s, 'A'), before('item:4')],
    [F, before('item:2')],
    [item(s, 'x'), into('F', 'item:3')],
  ] as const) {
    const t = moveTo(s, held, spot)
    expect([t.rows, isDirty(t), t.selected]).toEqual([s.rows, false, held])
  }
})

test('moveTo でフォルダの中にドロップした行はそこの位置に入り、閉じていたフォルダは開く', () => {
  const s = toggle(start(), 'F')
  expect(shown(moveTo(s, item(s, 'B'), into('F', 'item:2')))).toEqual(['A', '[F-3]', '  B', '  x', '  y'])
  expect(shown(moveTo(s, item(s, 'A'), into('F', 'item:3')))).toEqual(['[F-3]', '  x', '  A', '  y', 'B'])
  expect(shown(moveTo(s, item(s, 'x'), into('F')))).toEqual(['A', '[F-2]', '  y', '  x', 'B'])
  const closed = start()
  const u = moveTo(closed, item(closed, 'A'), into('F'))
  expect([shown(u), u.open]).toEqual([['[F-3]', '  x', '  y', '  A', 'B'], ['F']])
})

test('moveTo でフォルダの外にドロップした行はバーのドロップした位置に入り、フォルダは元の場所に残る', () => {
  const s = toggle(start(), 'F')
  expect(shown(moveTo(s, item(s, 'y'), END))).toEqual(['A', '[F-1]', '  x', 'B', 'y'])
  expect(shown(moveTo(s, item(s, 'x'), before('folder:F')))).toEqual(['A', 'x', '[F-1]', '  y', 'B'])
  expect(shown(moveTo(s, item(s, 'y'), before('item:1')))).toEqual(['y', 'A', '[F-1]', '  x', 'B'])
})

test('moveTo で、行が 1 つだけのフォルダの前にその行をドロップすると、行はフォルダのあった場所に立つ', () => {
  let s = start()
  s = toggle(setFolder(s, idOf(s, 'B'), 'G'), 'G')
  const t = moveTo(s, item(s, 'B'), target(s, item(s, 'B'), 'folder:G', 0.1)!)
  expect(shown(t)).toEqual(['A', '[F+2]', 'B'])
})

test('moveTo で行をあるフォルダから別のフォルダへ移せる', () => {
  let s = toggle(start(), 'F')
  s = toggle(setFolder(setFolder(s, idOf(s, 'A'), 'G'), idOf(s, 'B'), 'G'), 'G')
  expect(shown(moveTo(s, item(s, 'x'), into('G', 'item:4')))).toEqual(['[G-3]', '  A', '  x', '  B', '[F-1]', '  y'])
})

test('フォルダの項目がファイルで離れて書かれていても、moveTo でバーの上を動くのはドラッグ中の行だけ', () => {
  const split = load({ items: [bm('x', 'F'), bm('A'), bm('y', 'F'), bm('B')] }, ['F'])
  expect(shown(split)).toEqual(['[F-2]', '  x', '  y', 'A', 'B'])
  expect(shown(moveTo(split, item(split, 'x'), END))).toEqual(['[F-1]', '  y', 'A', 'B', 'x'])
  expect(shown(moveTo(split, item(split, 'y'), before('folder:F')))).toEqual(['y', '[F-1]', '  x', 'A', 'B'])
  const two = load({ items: [bm('g1', 'G'), bm('A'), bm('g2', 'G'), bm('f1', 'F')] })
  expect(shown(moveTo(two, item(two, 'g1'), into('F')))).toEqual(['[G+1]', 'A', '[F-2]', '  f1', '  g1'])
})

test('両端に空白のあるフォルダ名は、moveTo で行をその中へドロップしても中で動かしても、名前のまま残る', () => {
  const s = load({ items: [bm('x', ' F '), bm('y', ' F '), bm('A')] }, [' F '])
  const t = moveTo(s, item(s, 'A'), into(' F ', 'item:2'))
  expect([shown(t), [...new Set(t.rows.map(r => r.folder))]]).toEqual([['[ F -3]', '  x', '  A', '  y'], [' F ']])
  expect(shown(moveTo(s, item(s, 'y'), into(' F ', 'item:1')))).toEqual(['[ F -2]', '  y', '  x', 'A'])
})

const made = (s: State, name: string) => {
  const r = addFolder(s, name)
  if (typeof r === 'string') throw new Error(r)
  return r
}

test('addFolder で作ったフォルダは、空のままバーの末尾に選ばれた状態で立ち、下書きに入らず、保存の後も残る', () => {
  const s = start()
  const t = made(s, ' G ')
  expect([shown(t), t.selected, t.focus, emptyFolders(t), folders(t)]).toEqual([
    ['A', '[F+2]', 'B', '[G+0]'],
    { kind: 'folder', name: 'G' },
    'folder:G',
    ['G'],
    ['F', 'G'],
  ])
  expect([draft(t), isDirty(t), faults(t).size]).toEqual([draft(s), false, 0])
  const saved = markSaved(t)
  expect([shown(saved), emptyFolders(saved)]).toEqual([['A', '[F+2]', 'B', '[G+0]'], ['G']])
})

test('addFolder は新しいフォルダの名前を、rename と同じ理由で拒否する', () => {
  const s = made(start(), 'G')
  expect(addFolder(s, '  ')).toBe('フォルダ名を入れてください')
  expect(addFolder(s, 'a/b')).toBe('フォルダ名に / は使えません')
  expect(addFolder(s, 'F')).toBe('同じ名前のフォルダがあります')
  expect(addFolder(s, 'G')).toBe('同じ名前のフォルダがあります')
})

test('addFolder で作るフォルダは、ファイルのフォルダが仮の名前（U+0000）を使っていても、それとは別に作られる', () => {
  const s = load({ items: [bm('x', '\u0000')] })
  const t = made(s, 'G')
  expect([shown(t), emptyFolders(t)]).toEqual([['[\u0000+1]', '[G+0]'], ['G']])
})

test('空のフォルダに setFolder か moveTo で行を入れると、フォルダの立つ場所のまま中身が入る', () => {
  let s = made(start(), 'G')
  s = step(s, 'first')
  expect(shown(s)).toEqual(['[G+0]', 'A', '[F+2]', 'B'])
  const t = setFolder(s, idOf(s, 'B'), 'G')
  expect([shown(t), emptyFolders(t), draft(t).items.map(b => `${b.folder ?? ''}/${b.label}`)]).toEqual([
    ['[G-1]', '  B', 'A', '[F+2]'],
    [],
    ['G/B', '/A', 'F/x', 'F/y'],
  ])
  const spot = target(s, item(s, 'A'), 'folder:G', 0.5)!
  expect(spot).toEqual(into('G'))
  const u = moveTo(s, item(s, 'A'), spot)
  expect([shown(u), emptyFolders(u), draft(u).items.map(b => `${b.folder ?? ''}/${b.label}`)]).toEqual([
    ['[G-1]', '  A', '[F+2]', 'B'],
    [],
    ['G/A', 'F/x', 'F/y', '/B'],
  ])
})

test('空のフォルダもほかと同じく動かす・名前を変える・消すことができ、開いた見出しの下半分にドロップすると中に入る', () => {
  const s = toggle(made(start(), 'G'), 'G')
  expect(shown(s)).toEqual(['A', '[F+2]', 'B', '[G-0]'])
  expect(target(s, item(s, 'A'), 'folder:G', 0.8)).toEqual(into('G'))
  const G: Held = { kind: 'folder', name: 'G' }
  expect(shown(moveTo(s, G, before('item:1')))).toEqual(['[G-0]', 'A', '[F+2]', 'B'])
  const r = rename(s, 'G', 'H')
  if (typeof r === 'string') throw new Error(r)
  expect([shown(r), emptyFolders(r)]).toEqual([['A', '[F+2]', 'B', '[H-0]'], ['H']])
  for (const keep of [true, false]) expect(shown(dropFolder(s, 'G', keep))).toEqual(['A', '[F+2]', 'B'])
})

test('discard で変更を捨てると、下書きに無い空のフォルダは残らない', () => {
  const s = edit(made(start(), 'G'), 1, { label: 'A2' })
  expect(emptyFolders(discard(s))).toEqual([])
})

test('setFolder は行にあるフォルダ名を両端の空白ごとそのまま使い、入力された名前は両端の空白を除く', () => {
  let s = load(drafted({ items: [{ label: 'a', folder: ' PR ', send: 's' }, { label: 'b', send: 't' }] }))
  s = setFolder(s, idOf(s, 'b'), ' PR ')
  expect(s.rows.map(r => r.folder)).toEqual([' PR ', ' PR '])
  s = setFolder(s, idOf(s, 'b'), ' PR2 ')
  expect(s.rows.find(r => r.label === 'b')?.folder).toBe('PR2')
})

test('composing は、日本語入力の変換を確定する Enter と、名前を決める Enter を見分ける', () => {
  expect([composing({ isComposing: true, keyCode: 229 }), composing({ isComposing: true, keyCode: 13 }), composing({ isComposing: false, keyCode: 229 }), composing({ isComposing: false, keyCode: 13 }), composing({})]).toEqual([true, true, true, false, false])
})

test('changedElsewhere は、別の所でフォルダだけを変えて保存された下書き（新しいフォルダへ移す、フォルダからバーへ戻す）を、変わったとみなす', () => {
  const s = start()
  expect(changedElsewhere(s, { items: [bm('A'), bm('x', 'F'), bm('y', 'F'), bm('B', 'G')] })).toBe(true)
  expect(changedElsewhere(s, { items: [bm('A'), bm('x'), bm('y', 'F'), bm('B')] })).toBe(true)
})
