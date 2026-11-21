import { expect, test } from 'claude-code/testing'

import { add, decode, decodeBytes, encode, hasError, HEADER, remove, sendAs, update } from '../src/bookmarks.ts'
import { branchFromHead, gitDirFromFile, valuesFromBranch } from '../src/branch.ts'
import { parentDir } from '../src/path.ts'
import { bar } from '../src/shared.js'
import { example } from './example.generated.ts'
import type { Bookmark } from '../types'

const file = `
[[bookmark]]
label = "コードレビュー"
send = "/code-review"

[[bookmark]]
label = "テストを回す"
folder = "PR"
send = """
line1
line2
"""

[[bookmark]]
label = "直置き2"
send = "x"

[[bookmark]]
label = "issue 要約"
folder = "PR"
send = "/summarize {issue}"
`

test('データファイルの先頭の決まりは、設定の場所（/config）と、コマンドで変える方法（claude plugin configure）を 1 回だけ言う', () => {
  const lines = HEADER.split('\n')
  const settings = lines.filter(l => l.includes('/config'))
  expect([settings.length, settings[0]?.includes('addButton'), settings[0]?.includes('editButton'), settings[0]?.includes('claude plugin configure <id> --values-stdin'), settings[0]?.includes('claude plugin list'), lines.some(l => l.includes('branchPattern') && !l.includes('/config'))]).toEqual([1, true, true, true, true, true])
})

test('例のファイル（bookmarks.example.toml）はエラーが無く、今の先頭の決まりのまま mod が書き直した形と同じ', () => {
  const d = decode(example)
  expect([d.problems, encode(d.bookmarks)]).toEqual([[], example])
})

test('decode はファイルの順を保ち、閉じる """ の前の改行を除く', () => {
  const d = decode(file)
  expect(d.problems).toEqual([])
  expect(d.bookmarks.map(b => b.label)).toEqual(['コードレビュー', 'テストを回す', '直置き2', 'issue 要約'])
  expect(d.bookmarks[1]!.send).toBe('line1\nline2')
  expect(d.bookmarks[0]!.folder).toBe(undefined)
})

test('bar はフォルダを、その最初のブックマークの位置に置く', () => {
  const entries = bar(decode(file).bookmarks)
  expect(entries.map(e => (e.kind === 'item' ? e.bookmark.label : `[${e.name}:${e.items.length}]`))).toEqual(['コードレビュー', '[PR:2]', '直置き2'])
})

test('decode はデータファイルの書き方のエラーを error、未知のキーを warning として報告する', () => {
  const cases: [string, string, 'error' | 'warning'][] = [
    ['x = ', '値がありません', 'error'],
    ['[[bookmark]]\nsend = "a"\n', 'label がありません', 'error'],
    ['[[bookmark]]\nlabel = "a"\n', 'send がありません', 'error'],
    ['[[bookmark]]\nlabel = "a"\nsend = ""\n', '本文が空です', 'error'],
    ['[[bookmark]]\nlabel = 1\nsend = "a"\n', 'label は文字列で書いてください', 'error'],
    ['[[bookmark]]\nlabel = "a"\nsend = "s"\nfolder = ""\n', 'フォルダ名が空です', 'error'],
    ['[[bookmark]]\nlabel = "a"\nsend = "s"\nfolder = "a/b"\n', 'フォルダは 1 段だけ', 'error'],
    ['[[bookmark]]\nlabel="x"\nfolder="F"\nsend="s"\n[[bookmark]]\nlabel="x"\nfolder="F"\nsend="t"\n', '同じフォルダに同じラベルがあります', 'error'],
    ['bookmark = 1\n', '[[bookmark]] のテーブルの配列', 'error'],
    ['[[bookmark]]\nlabel = "a"\nsend = "s"\ncolor = "red"\n', '未知のキー "color" があります', 'warning'],
    ['other = 1\n', '[[bookmark]] の外に未知のキー', 'warning'],
  ]
  for (const [src, want, severity] of cases) {
    const ps = decode(src).problems
    expect([src, ps.some(p => p.severity === severity && p.message.includes(want))]).toEqual([src, true])
  }
})

test('decodeBytes は UTF-8 でないファイルを、読めない位置を添えた日本語の文でエラーにする', () => {
  expect(decodeBytes(new Uint8Array([0x61, 0xff]))).toEqual({ bookmarks: [], problems: [{ severity: 'error', message: 'UTF-8 として読めません（先頭から 1 バイトの所）' }] })
})

test('decode は違うフォルダにある同じラベルをエラーにしない', () => {
  expect(hasError(decode('[[bookmark]]\nlabel="x"\nsend="s"\n[[bookmark]]\nlabel="x"\nfolder="F"\nsend="t"\n').problems)).toBe(false)
})

test('encode で書いたものは書きにくい文字を含めて decode で同じに戻り、先頭に # prompt-bookmarks が付く', () => {
  const list: Bookmark[] = [
    { label: 'plain', send: 'hello' },
    { label: 'multi', folder: 'F', send: 'a\nb with """ quotes' },
    { label: 'back\\slash "q"', send: 'c:\\path {json: 1} {{x}}' },
    { label: 'ctrl', folder: '全角', send: 'tab\tctl\u0001\r\nend' },
  ]
  const text = encode(list)
  const d = decode(text)
  expect(d.problems).toEqual([])
  expect(d.bookmarks).toEqual(list.map(b => ({ ...b, folder: b.folder })))
  expect(text.startsWith('# prompt-bookmarks')).toBe(true)
})

test('sendAs はふつうの文を submit にし、先頭の "/" の後にコマンド名があれば command にする（文の途中の "/" は submit）', () => {
  expect(sendAs('hello')).toEqual({ kind: 'submit', text: 'hello' })
  expect(sendAs('/code-review')).toEqual({ kind: 'command', command: 'code-review', args: '' })
  expect(sendAs('/tools:format --check now')).toEqual({ kind: 'command', command: 'tools:format', args: '--check now' })
  expect(sendAs('/summarize 12\nand more')).toEqual({ kind: 'command', command: 'summarize', args: '12\nand more' })
  expect(sendAs('see /code-review')).toEqual({ kind: 'submit', text: 'see /code-review' })
})

test('sendAs は Claude Code の入力欄で試した文のうち、Claude Code が文として送ったもの（/tmp を除く）を slash に、コマンドとして受けたもの（無いコマンドは拒否した）と /tmp を command にする', () => {
  const kind = (text: string) => sendAs(text).kind
  expect(
    ['/home/user/zzz-not-exist.txt を…', '/foo/bar と…', '/foo.txt と…', '//x と…', '/ x と…'].map(kind),
  ).toEqual(['slash', 'slash', 'slash', 'slash', 'slash'])
  expect(['/zzzq', '/zzz-typo-not-a-command …', '/zzz:qq と…', '/tmp と…'].map(t => sendAs(t))).toEqual([
    { kind: 'command', command: 'zzzq', args: '' },
    { kind: 'command', command: 'zzz-typo-not-a-command', args: '…' },
    { kind: 'command', command: 'zzz:qq', args: 'と…' },
    { kind: 'command', command: 'tmp', args: 'と…' },
  ])
})

test('add・update・remove はフォルダとラベルでブックマークを探し、重複するときや見つからないときは拒否する', () => {
  const list = decode(file).bookmarks
  expect(add(list, { label: '直置き2', send: 'y' })).toBe('バーの「直置き2」はもうあります')
  const added = add(list, { label: 'new', folder: 'PR', send: 'n' }) as Bookmark[]
  expect(added.length).toBe(5)

  const moved = update(added, { label: 'new', folder: 'PR' }, { newFolder: '', newLabel: 'top' }) as Bookmark[]
  expect(moved[4]).toEqual({ label: 'top', folder: undefined, send: 'n' })
  expect(update(added, { label: 'new' }, { send: 'x' })).toBe('バーの「new」が見つかりません')

  const removed = remove(moved, { label: 'テストを回す', folder: 'PR' }) as Bookmark[]
  expect(removed.map(b => b.label)).toEqual(['コードレビュー', '直置き2', 'issue 要約', 'top'])
  expect(remove(moved, { label: 'none' })).toBe('バーの「none」が見つかりません')
  expect(remove(moved, { label: 'none', folder: 'PR' })).toBe('フォルダ「PR」の「none」が見つかりません')
})

test('update でラベルが重複すると、結果を decode したときにエラーになる', () => {
  const list = decode(file).bookmarks
  const dup = update(list, { label: '直置き2' }, { newLabel: 'コードレビュー' }) as Bookmark[]
  expect(hasError(decode(encode(dup)).problems)).toBe(true)
})

test('ブランチ名は HEAD から読み、worktree の gitdir もたどり、branchPattern の名前付きキャプチャグループだけが値になる（設定の説明の例を含む）', () => {
  expect(branchFromHead('ref: refs/heads/feature/123-fix\n')).toBe('feature/123-fix')
  expect(branchFromHead('4f2c0e0d9b\n')).toBe(undefined)
  // .claude-plugin/plugin.json の branchPattern の説明と、src/bookmarks.ts の
  // SEND_RULES に載せている例。
  const example = /(?:^|\/)(?<issue>\d+)[^/]*$/
  const values = (branch: string, pattern: RegExp) => Object.fromEntries(valuesFromBranch(branch, pattern))
  expect(values('feature/123-fix', example)).toEqual({ issue: '123' })
  expect(values('45-top', example)).toEqual({ issue: '45' })
  expect(values('a/b/7c', example)).toEqual({ issue: '7' })
  expect(values('release/v2', example)).toEqual({})
  expect(values('feature/123/abc', example)).toEqual({})
  expect(values('main', example)).toEqual({})
  expect(values('user/ABC-77-fix', /ABC-(?<n>\d+)/)).toEqual({ n: '77' })
  expect(values('user/77-fix', /\d+/)).toEqual({})
  expect(values('user/77-fix', /(\d+)/)).toEqual({})
  expect(values('user/#77-fix', /ABC-(?<a>\d+)|#(?<b>\d+)/)).toEqual({ b: '77' })
  expect(values('ユーザー/12-修正', /^(?<名前>[^/]+)\/(?<番号>\d+)/)).toEqual({ 名前: 'ユーザー', 番号: '12' })
  expect(valuesFromBranch('x', /(?<constructor>y)?x/).get('toString')).toBe(undefined)
  expect(gitDirFromFile('gitdir: /repo/.git/worktrees/wt\n', '/wt')).toBe('/repo/.git/worktrees/wt')
  expect(gitDirFromFile('gitdir: ../repo/.git/worktrees/wt\n', '/x/wt')).toBe('/x/wt/../repo/.git/worktrees/wt')
  expect(gitDirFromFile('nonsense', '/x')).toBe(undefined)
  expect(parentDir('/a/b')).toBe('/a')
  expect(parentDir('/a')).toBe('/')
  expect(parentDir('/')).toBe(undefined)
})

test('update で既存のフォルダに移したブックマークはその最後の後ろに入り、ほかの移し方ではその場に残る', () => {
  const b = (label: string, folder?: string): Bookmark => ({ label, folder, send: label })
  const order = (r: Bookmark[] | string) => (typeof r === 'string' ? r : r.map(x => `${x.folder ?? ''}/${x.label}`))
  expect(order(update([b('A'), b('B'), b('x', 'F')], { label: 'A' }, { newFolder: 'F' }))).toEqual(['/B', 'F/x', 'F/A'])
  expect(order(update([b('x', 'F'), b('y', 'G'), b('z', 'F')], { label: 'y', folder: 'G' }, { newFolder: 'F' }))).toEqual(['F/x', 'F/z', 'F/y'])
  expect(order(update([b('A'), b('B')], { label: 'A' }, { newFolder: 'G' }))).toEqual(['G/A', '/B'])
  expect(order(update([b('x', 'F'), b('y', 'F')], { label: 'x', folder: 'F' }, { newFolder: '' }))).toEqual(['/x', 'F/y'])
  expect(order(update([b('x', 'F'), b('y', 'F')], { label: 'x', folder: 'F' }, { newLabel: 'w' }))).toEqual(['F/w', 'F/y'])
})

test('decode は folder の型が違う項目（folder = 1）をエラーとして挙げ、ブックマークとしては返さない', () => {
  const d = decode(`${file}\n[[bookmark]]\nlabel = "数のフォルダ"\nfolder = 1\nsend = "s"\n`)
  expect([d.problems.some(p => p.severity === 'error' && /folder|フォルダ/.test(p.message)), d.bookmarks.map(b => b.label)]).toEqual([true, ['コードレビュー', 'テストを回す', '直置き2', 'issue 要約']])
})

test('add は、バーやフォルダの先頭のブックマークと同じ場所・同じラベルも、2 番目以降と同じ文で拒否する', () => {
  const list = decode(file).bookmarks
  expect(add(list, { label: 'コードレビュー', send: 'y' })).toBe('バーの「コードレビュー」はもうあります')
  const second = add(list, { label: 'issue 要約', folder: 'PR', send: 'y' })
  expect([typeof second, add(list, { label: 'テストを回す', folder: 'PR', send: 'y' })]).toEqual(['string', String(second).replace('issue 要約', 'テストを回す')])
})
