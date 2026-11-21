import { expect, test } from 'claude-code/testing'

import { decode } from '../src/bookmarks.ts'
import { bar, check, flat, flawText, folderName, move, moveAt, moveFolder, refolder, removeFolder, renameFolder, type Flaw } from '../src/shared.js'

import type { Bookmark } from '../types'

const bm = (label: string, folder?: string, send = label): Bookmark => ({ label, folder, send })
const drawn = (list: Bookmark[] | string) =>
  typeof list === 'string' ? list : bar(list).map(e => (e.kind === 'item' ? e.bookmark.label : `[${e.name}:${e.items.map(b => b.label).join(',')}]`))
const order = (list: Bookmark[] | string) => (typeof list === 'string' ? list : list.map(b => `${b.folder ?? ''}/${b.label}`))

test('flat はバーをフォルダごとにまとめて書き戻し、bar で描くと元と同じになる', () => {
  const list = [bm('x', 'F'), bm('A'), bm('y', 'F')]
  expect(order(flat(bar(list)))).toEqual(['F/x', 'F/y', '/A'])
  expect(drawn(flat(bar(list)))).toEqual(drawn(list))
})

test('move の first / last はブックマークをバーかフォルダの中の先頭・末尾に動かし、もう端なら拒否する', () => {
  const list = [bm('A'), bm('x', 'F'), bm('y', 'F'), bm('z', 'F'), bm('B')]
  expect(drawn(move(list, { label: 'B' }, 'first'))).toEqual(['B', 'A', '[F:x,y,z]'])
  expect(drawn(move(list, { label: 'A' }, 'last'))).toEqual(['[F:x,y,z]', 'B', 'A'])
  expect(drawn(move(list, { label: 'z', folder: 'F' }, 'first'))).toEqual(['A', '[F:z,x,y]', 'B'])
  expect(drawn(move(list, { label: 'x', folder: 'F' }, 'last'))).toEqual(['A', '[F:y,z,x]', 'B'])
  expect(move(list, { label: 'A' }, 'first')).toBe('これより前には動かせません')
  expect(move(list, { label: 'B' }, 'last')).toBe('これより後ろには動かせません')
  expect(move(list, { label: 'x', folder: 'F' }, 'first')).toBe('これより前には動かせません')
})

test('moveAt は同じフォルダに同じラベルがあっても、指した位置のブックマークを動かす', () => {
  const list = [bm('A'), bm('x', 'F', 'first'), bm('x', 'F', 'second')]
  const r = moveAt(list, 2, -1)
  expect(typeof r === 'string' ? r : r.map(b => b.send)).toEqual(['A', 'second', 'first'])
  expect(moveAt(list, 5, 1)).toBe('見つかりませんでした')
})

test('moveFolder はフォルダを丸ごとバーの隣の項目の向こうや端へ動かし、もう端か無いフォルダなら拒否する', () => {
  const list = [bm('A'), bm('x', 'F'), bm('y', 'F'), bm('B'), bm('p', 'G')]
  expect(drawn(moveFolder(list, 'F', -1))).toEqual(['[F:x,y]', 'A', 'B', '[G:p]'])
  expect(drawn(moveFolder(list, 'F', 1))).toEqual(['A', 'B', '[F:x,y]', '[G:p]'])
  expect(drawn(moveFolder(list, 'G', 'first'))).toEqual(['[G:p]', 'A', '[F:x,y]', 'B'])
  expect(drawn(moveFolder(list, 'F', 'last'))).toEqual(['A', 'B', '[G:p]', '[F:x,y]'])
  expect(moveFolder(list, 'G', 1)).toBe('これより後ろには動かせません')
  expect(moveFolder(list, 'H', 1)).toBe('見つかりませんでした')
})

test('refolder は既存のフォルダに入れるブックマークをその最後の後ろに置き、それ以外はその場に残す', () => {
  const list = [bm('A'), bm('B'), bm('x', 'F')]
  expect(order(refolder(list, 0, 'F'))).toEqual(['/B', 'F/x', 'F/A'])
  expect(order(refolder(list, 1, 'G'))).toEqual(['/A', 'G/B', 'F/x'])
  expect(order(refolder(list, 2, undefined))).toEqual(['/A', '/B', '/x'])
  expect(order(refolder(list, 2, 'F'))).toEqual(['/A', '/B', 'F/x'])
})

test('renameFolder はフォルダの全ブックマークの folder をその場で変え、ほかのフォルダと同じ名前にはしない', () => {
  const list = [bm('A'), bm('x', 'F'), bm('B'), bm('y', 'F'), bm('p', 'G')]
  expect(order(renameFolder(list, 'F', ' H '))).toEqual(['/A', 'H/x', '/B', 'H/y', 'G/p'])
  expect(order(renameFolder(list, 'F', 'F'))).toEqual(order(list))
  expect(renameFolder(list, 'F', 'G')).toBe('同じ名前のフォルダがあります')
  expect(renameFolder(list, 'F', '  ')).toBe('フォルダ名を入れてください')
  expect(renameFolder(list, 'F', 'a/b')).toBe('フォルダ名に / は使えません')
  expect(renameFolder(list, 'Z', 'H')).toBe('見つかりませんでした')
})

test('removeFolder はフォルダを中のブックマークごと消すか、中身をフォルダのあった所からバーに出す', () => {
  const list = [bm('A'), bm('x', 'F'), bm('B'), bm('y', 'F')]
  expect(order(removeFolder(list, 'F', false))).toEqual(['/A', '/B'])
  expect(drawn(removeFolder(list, 'F', true))).toEqual(['A', 'x', 'y', 'B'])
  expect(removeFolder(list, 'Z', true)).toBe('見つかりませんでした')
})

test('check は空の値、フォルダ名の "/"、同じフォルダの同じラベルを見つける', () => {
  const list = [bm('a'), bm('', 'F', 's'), bm('b', '', ''), bm('c', 'x/y'), bm('a'), bm('a', 'F'), bm('a')]
  expect(check(list)).toEqual([
    { at: 1, kind: 'empty', field: 'label' },
    { at: 2, kind: 'empty', field: 'send' },
    { at: 2, kind: 'empty', field: 'folder' },
    { at: 3, kind: 'slash' },
    { at: 4, kind: 'duplicate', first: 0 },
    { at: 6, kind: 'duplicate', first: 0 },
  ])
})

test('flawText はエラーの種類ごとに、band と編集画面で共通の日本語の文を返す', () => {
  const flaws: Flaw[] = [
    { at: 0, kind: 'empty', field: 'label' },
    { at: 0, kind: 'empty', field: 'send' },
    { at: 0, kind: 'empty', field: 'folder' },
    { at: 0, kind: 'slash' },
    { at: 1, kind: 'duplicate', first: 0 },
  ]
  expect(flaws.map(flawText)).toEqual(['ラベルが空です', '本文が空です', 'フォルダ名が空です', 'フォルダ名に / は使えません', '同じフォルダに同じラベルがあります'])
})

test('check は空白だけのラベル・本文・フォルダを空とみなし、両端の空白だけが違うラベルを同じとみなす', () => {
  expect(check([bm(' ', 'F', 's'), bm('a', 'F', ' \t\n'), bm('b', '\u3000', 's'), bm('c', 'F'), bm(' c\u3000', 'F')])).toEqual([
    { at: 0, kind: 'empty', field: 'label' },
    { at: 1, kind: 'empty', field: 'send' },
    { at: 2, kind: 'empty', field: 'folder' },
    { at: 4, kind: 'duplicate', first: 3 },
  ])
})

test('folderName は入力の両端の空白を除き、空になる名前と "/" を含む名前を拒否する', () => {
  expect([folderName(' リリース '), folderName('\u3000'), folderName('a/b')]).toEqual([
    { name: 'リリース' },
    { refused: 'フォルダ名を入れてください' },
    { refused: 'フォルダ名に / は使えません' },
  ])
})

test('check はほかのエラーのあるブックマークを、同じラベルの検証から外す', () => {
  expect(check([bm('', 'F', 's'), bm('', 'F', 's')])).toEqual([
    { at: 0, kind: 'empty', field: 'label' },
    { at: 1, kind: 'empty', field: 'label' },
  ])
})

test('decode は同じラベルの相手を、型のエラーで落とした項目も数えたファイルの中の番号で指す', () => {
  const d = decode('[[bookmark]]\nlabel = 1\nsend = "s"\n\n[[bookmark]]\nlabel = "x"\nsend = "s"\n\n[[bookmark]]\nlabel = "x"\nsend = "t"\n')
  expect(d.problems.map(p => p.message)).toEqual([
    '1 番目の [[bookmark]]: label は文字列で書いてください',
    '3 番目の [[bookmark]]（label "x"）: 同じフォルダに同じラベルがあります（2 番目の [[bookmark]] と同じ）',
  ])
  expect(d.bookmarks.map(b => b.send)).toEqual(['s'])
})

test('decode は型の誤った値のある項目でも、空の値やフォルダ名の "/" を報告する', () => {
  const d = decode('[[bookmark]]\nlabel = ""\nsend = 1\n\n[[bookmark]]\nlabel = "x"\nfolder = "a/b"\nsend = 2\n')
  expect(d.problems.map(p => p.message)).toEqual([
    '1 番目の [[bookmark]]: ラベルが空です',
    '1 番目の [[bookmark]]: send は文字列で書いてください',
    '2 番目の [[bookmark]]（label "x"）: send は文字列で書いてください',
    '2 番目の [[bookmark]]（label "x"）: フォルダ名に / は使えません（folder "a/b"。フォルダは 1 段だけ）',
  ])
  expect(d.bookmarks).toEqual([])
})

test('decode は問題を項目の順に並べ、1 つの項目の中では検証の順に並べる', () => {
  const d = decode(
    '[[bookmark]]\nlabel = ""\nsend = "s"\n\n[[bookmark]]\nlabel = 1\nsend = "s"\n\n' +
      '[[bookmark]]\nlabel = "y"\nsend = "t"\nz = 1\n\n[[bookmark]]\nlabel = "y"\nsend = ""\nfolder = ""\nw = 1\n\n' +
      '[[bookmark]]\nlabel = "y"\nsend = "u"\nv = 1\n',
  )
  expect(d.problems.map(p => `${p.severity}: ${p.message}`)).toEqual([
    'error: 1 番目の [[bookmark]]: ラベルが空です',
    'error: 2 番目の [[bookmark]]: label は文字列で書いてください',
    'warning: 3 番目の [[bookmark]]（label "y"）: 未知のキー "z" があります',
    'error: 4 番目の [[bookmark]]（label "y"）: 本文が空です',
    'error: 4 番目の [[bookmark]]（label "y"）: フォルダ名が空です',
    'warning: 4 番目の [[bookmark]]（label "y"）: 未知のキー "w" があります',
    'warning: 5 番目の [[bookmark]]（label "y"）: 未知のキー "v" があります',
    'error: 5 番目の [[bookmark]]（label "y"）: 同じフォルダに同じラベルがあります（3 番目の [[bookmark]] と同じ）',
  ])
})

test('decode は型の違う値のある項目を、同じラベルの検証から外す', () => {
  const d = decode('[[bookmark]]\nlabel = "x"\nsend = 1\n\n[[bookmark]]\nlabel = "x"\nsend = "s"\n')
  expect(d.problems.map(p => p.message)).toEqual(['1 番目の [[bookmark]]（label "x"）: send は文字列で書いてください'])
  expect(d.bookmarks.map(b => b.label)).toEqual(['x'])
})

test('decode は空白だけのラベル・本文・フォルダをエラーにし、ラベルは両端の空白を除いて読む', () => {
  const d = decode('[[bookmark]]\nlabel = " "\nsend = "s"\n\n[[bookmark]]\nlabel = "x"\nsend = " \\t"\nfolder = "  "\n\n[[bookmark]]\nlabel = " y\u3000"\nsend = "s"\n')
  expect([d.problems.map(p => p.message), d.bookmarks]).toEqual([
    ['1 番目の [[bookmark]]（label " "）: ラベルが空です', '2 番目の [[bookmark]]（label "x"）: 本文が空です', '2 番目の [[bookmark]]（label "x"）: フォルダ名が空です'],
    [{ label: 'y', send: 's' }],
  ])
})

test('decode は send の末尾の改行を除いて読み、改行だけの send を空とみなす', () => {
  const d = decode('[[bookmark]]\nlabel = "x"\nsend = "a\\r\\n\\n"\n\n[[bookmark]]\nlabel = "y"\nsend = "\\n\\r\\n"\n')
  expect([d.bookmarks.map(b => b.send), d.problems.map(p => `${p.severity}: ${p.message}`)]).toEqual([['a'], ['error: 2 番目の [[bookmark]]（label "y"）: 本文が空です']])
})
