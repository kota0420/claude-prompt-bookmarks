import { expect, test } from 'claude-code/testing'

import { emptyPlaceholders, fill, placeholders, notFilled, notRun, pastedMarker, separator } from '../src/rules.ts'
import { bar, isBlank, move } from '../src/shared.js'
import type { Bookmark } from '../types'

test('isBlank は空白だけの文を空とみなす', () => {
  expect([isBlank(''), isBlank(' \n\t'), isBlank(' a ')]).toEqual([true, true, false])
})

test('pastedMarker は貼り付けと画像の代わりの表記（[Pasted text #1 +30 lines]、[Image #3] など）を見つける', () => {
  expect(pastedMarker('see [Pasted text #1 +30 lines] here')).toBe('[Pasted text #1 +30 lines]')
  expect(pastedMarker('[Pasted text #12]')).toBe('[Pasted text #12]')
  expect(pastedMarker('[Image #3]')).toBe('[Image #3]')
  expect(pastedMarker('[Image] [Pasted text] #1 [link](x)')).toBe(undefined)
})

test('notRun はエンジンがコマンドが無いと言ったときは無いと言い、ほかは実行できなかったと言う', () => {
  expect(notRun('zzzq', 'HooksError: x: $.command.run: no command named /zzzq in this session')).toBe('/zzzq はこのセッションにありません（HooksError: x: $.command.run: no command named /zzzq in this session）')
  expect(notRun('a', 'command.run: called from a prompt.submit hook')).toBe('/a を実行できませんでした（command.run: called from a prompt.submit hook）')
})

test('notFilled はエンジンの理由かエラーを添え、入らなかった文を後ろに付ける', () => {
  expect(notFilled('dialog')).toBe('入力欄に入れられませんでした（ダイアログが開いています）')
  expect(notFilled(undefined, 'notes')).toBe('入力欄に入れられませんでした: notes')
  expect(notFilled('Error: gone', 'notes')).toBe('入力欄に入れられませんでした（Error: gone）: notes')
})

test('separator は入力欄が空か、空白や改行で終わるときは何も挟まず、ほかは空白を 1 つ挟む', () => {
  expect(['', 'a', 'a ', 'a\n', 'a\t', 'a\u3000', '/x'].map(separator)).toEqual(['', ' ', '', '', '', '', ' '])
})

test('emptyPlaceholders は空のままのプレースホルダを 1 回ずつ挙げ、{{ }}・{}・空白だけの波括弧はプレースホルダに数えない', () => {
  expect(emptyPlaceholders('/summarize {issue}', { issue: '12' })).toEqual([])
  expect(emptyPlaceholders('/summarize {issue}', { issue: ' ' })).toEqual(['issue'])
  expect(emptyPlaceholders('fix {target} in {issue}, then {target}', {})).toEqual(['target', 'issue'])
  expect(emptyPlaceholders('show {{issue}} as is, {} and { }', {})).toEqual([])
})

test('emptyPlaceholders は前後の空白だけが違うものを 1 つに数え、前後の空白を落とした名前を返す', () => {
  expect(emptyPlaceholders('{ issue } {issue}', {})).toEqual(['issue'])
  expect(emptyPlaceholders('{ issue } {issue}', { issue: '3' })).toEqual([])
  expect(emptyPlaceholders('{\tPR 番号 } {a}', { a: '1' })).toEqual(['PR 番号'])
})

const bm = (label: string, folder?: string): Bookmark => ({ label, folder, send: label })
const drawn = (list: Bookmark[]) => bar(list).map(e => (e.kind === 'item' ? e.bookmark.label : `[${e.name}:${e.items.map(b => b.label).join(',')}]`))

test('move の -1 / 1 はバーかフォルダの中で隣と入れ替え、バーの項目はフォルダを丸ごと越え、ほかはその場に残す', () => {
  const list = [bm('A'), bm('x', 'F'), bm('y', 'F'), bm('B')]
  const cases: [Bookmark[] | string, string[]][] = [
    [move(list, { label: 'B' }, -1), ['A', 'B', '[F:x,y]']],
    [move(list, { label: 'A' }, 1), ['[F:x,y]', 'A', 'B']],
    [move(list, { label: 'y', folder: 'F' }, -1), ['A', '[F:y,x]', 'B']],
    [move(list, { label: 'x', folder: 'F' }, 1), ['A', '[F:y,x]', 'B']],
  ]
  for (const [got, want] of cases) expect(typeof got === 'string' ? got : drawn(got)).toEqual(want)
})

test('move はもう端のときと、見つからないブックマークで拒否する', () => {
  const list = [bm('A'), bm('x', 'F'), bm('y', 'F'), bm('B')]
  expect(move(list, { label: 'A' }, -1)).toBe('これより前には動かせません')
  expect(move(list, { label: 'B' }, 1)).toBe('これより後ろには動かせません')
  expect(move(list, { label: 'x', folder: 'F' }, -1)).toBe('これより前には動かせません')
  expect(move(list, { label: 'y', folder: 'F' }, 1)).toBe('これより後ろには動かせません')
  expect(move(list, { label: 'z' }, 1)).toBe('見つかりませんでした')
  expect(move(list, { label: 'x', folder: 'G' }, 1)).toBe('見つかりませんでした')
})

test('move はフォルダが離れて書かれたファイルでも、動かしたもののほかはバーの描き方を変えない', () => {
  const list = [bm('x', 'F'), bm('A'), bm('y', 'F')]
  expect(drawn(list)).toEqual(['[F:x,y]', 'A'])
  const up = move(list, { label: 'A' }, -1)
  expect(typeof up === 'string' ? up : [drawn(up), up.map(b => b.label)]).toEqual([['A', '[F:x,y]'], ['A', 'x', 'y']])
  const inside = move(list, { label: 'y', folder: 'F' }, -1)
  expect(typeof inside === 'string' ? inside : [drawn(inside), inside.map(b => b.label)]).toEqual([['[F:y,x]', 'A'], ['y', 'x', 'A']])
})

test('placeholders は {名前} を初めに出た順に 1 回ずつ挙げ、{{ }}・{}・空白だけの波括弧は除く', () => {
  expect(placeholders('/summarize {issue}')).toEqual(['issue'])
  expect(placeholders('{a} {b} {a} {{c}} {} { }')).toEqual(['a', 'b'])
  expect(placeholders('no placeholders')).toEqual([])
})

test('プレースホルダの名前は波括弧の中の前後の空白を落としたもので、字の種類を問わず、中の空白はそのまま残す', () => {
  expect(placeholders('{番号} {ブランチ名} {a1} {_x} {Ünïcode}')).toEqual(['番号', 'ブランチ名', 'a1', '_x', 'Ünïcode'])
  expect(placeholders('{ issue } {issue-id} {PR 番号} {"a": 1} {1} {²}')).toEqual(['issue', 'issue-id', 'PR 番号', '"a": 1', '1', '²'])
  expect(placeholders('{\t x \t} {\u3000y\u3000} { a  b }')).toEqual(['x', 'y', 'a  b'])
  expect(fill('{{番号}} {番号} }}', { 番号: '7' })).toBe('{番号} 7 }')
})

test('複数行の文では、1 行の中で閉じた波括弧だけがプレースホルダになる', () => {
  const json = '{\n  "a": {"b": 1},\n  "c": 2\n}'
  expect(placeholders(json)).toEqual(['"b": 1'])
  expect(fill(json, { '"b": 1': 'X' })).toBe('{\n  "a": X,\n  "c": 2\n}')
})

test('{}・空白だけの波括弧（タブ・全角の空白も）と、改行をまたぐ波括弧はプレースホルダにならず、文のまま残る', () => {
  const kept = ['{}', '{ }', '{\t}', '{\u3000}', '{a\nb}', '{a\r\nb}', '{a\rb}', '{a\u2028b}', '{a\u2029b}']
  expect(kept.map(placeholders)).toEqual(kept.map(() => []))
  expect(kept.map(t => fill(t, { a: 'X', b: 'Y', 'a\nb': 'Z' }))).toEqual(kept)
})

test('二重の波括弧は波括弧そのもので、プレースホルダより先に見る', () => {
  const values = { a: 'X', b: 'Y' }
  expect([fill('{{a}}', values), fill('{{a}', values), fill('{a}}', values), fill('{{{a}}}', values), fill('{a{b}', values)]).toEqual(['{a}', '{a}', 'X}', '{X}', '{aY'])
  expect([placeholders('{{a}}'), placeholders('{{a}'), placeholders('{a}}'), placeholders('{{{a}}}'), placeholders('{a{b}')]).toEqual([[], [], ['a'], ['a'], ['b']])
})

test('fill は値をプレースホルダに入れ、値が空のプレースホルダは利用者が書いたとおりの形で残す', () => {
  expect(fill('/summarize {issue}', { issue: '12' })).toBe('/summarize 12')
  expect(fill('/summarize {issue}', { issue: '' })).toBe('/summarize {issue}')
  expect(fill('{a}-{b}', { a: '1' })).toBe('1-{b}')
  expect(fill('{{a}} {a}', { a: 'x' })).toBe('{a} x')
  expect(fill('/summarize { issue }', {})).toBe('/summarize { issue }')
  expect(fill('{ issue }-{\tissue}', { issue: '' })).toBe('{ issue }-{\tissue}')
})

test('fill は前後の空白だけが違うプレースホルダの両方に同じ値を入れる', () => {
  expect(fill('{ issue } と {issue} と {issue }', { issue: '12' })).toBe('12 と 12 と 12')
})
