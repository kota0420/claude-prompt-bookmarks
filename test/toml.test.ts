import { expect, test } from 'claude-code/testing'

import { parse } from '../src/toml/parse.ts'
import { quoteString } from '../src/toml/encode.ts'
import { TomlError } from '../src/toml/types.ts'
import { decodeUtf8 } from '../src/toml/utf8.ts'
import { HEADER } from '../src/bookmarks.ts'

test('parse の TomlError はエラーのある行の番号を持つ', () => {
  try {
    parse('a = 1\nb = = 2\n')
    throw new Error('no error')
  } catch (e) {
    expect(e instanceof TomlError && e.line).toBe(2)
  }
})

test('quoteString で書いた文字列は、parse で同じに戻る', () => {
  const samples = [
    '',
    'plain',
    'with "quotes" and \\backslash',
    'tab\there',
    'line1\nline2',
    '\nleading newline',
    'trailing newline\n',
    'ends with quotes""',
    'three """ quotes\nand more',
    'crlf\r\nline',
    'lone\rcr',
    'ctrl\u0001\u001f\u007f',
    '全角 テキスト\n二行目',
    "{braces} and ''' literals",
  ]
  for (const s of samples) {
    expect(parse(`v = ${quoteString(s)}\n`).v).toBe(s)
  }
})

test('decodeUtf8 は冗長な符号化とサロゲートのバイト列をエラーにする', () => {
  expect(decodeUtf8(new Uint8Array([0xc0, 0x80]))).toEqual({ badOffset: 0 })
  expect(decodeUtf8(new Uint8Array([0x61, 0xed, 0xa0, 0x80]))).toEqual({ badOffset: 1 })
  expect(decodeUtf8(new Uint8Array([0xe3, 0x81, 0x82]))).toEqual({ text: 'あ' })
})

function lines(...ls: string[]): string {
  return ls.join('\n') + '\n'
}

function failure(src: string): TomlError | undefined {
  try {
    parse(src)
  } catch (e) {
    if (e instanceof TomlError) return e
    throw e
  }
  return undefined
}

// 入力を並べて比べるのは、外れたときにどの入力かを出すため。
function expectRejected(srcs: string[]): void {
  for (const src of srcs) {
    expect([src, failure(src) instanceof TomlError]).toEqual([src, true])
  }
}

function expectValues(cases: [string, string][]): void {
  for (const [src, want] of cases) {
    expect([src, parse(src).v]).toEqual([src, want])
  }
}

test('parse は [[bookmark]] が複数あればファイルの順の配列で読み、コメントだけのファイルは空のテーブルになる', () => {
  const src = lines(
    '[[bookmark]]',
    'label = "レビュー"',
    'send = "/review"',
    '',
    '[[bookmark]]',
    'label = "テスト"',
    'folder = "開発"',
    'send = "テストを書いて"',
    '',
    '[[bookmark]]',
    'label = "コミット"',
    'send = "/commit"',
  )
  expect(parse(src)).toEqual({
    bookmark: [
      { label: 'レビュー', send: '/review' },
      { label: 'テスト', folder: '開発', send: 'テストを書いて' },
      { label: 'コミット', send: '/commit' },
    ],
  })
  expect(parse(HEADER + '\n')).toEqual({})
})

test('parse は基本の文字列のエスケープ（\\" \\\\ \\n \\t \\u \\U）を文字に読み替える', () => {
  expectValues([
    [String.raw`v = "say \"hi\""`, 'say "hi"'],
    [String.raw`v = "C:\\Users\\me"`, 'C:\\Users\\me'],
    [String.raw`v = "一行目\n二行目\tタブ"`, '一行目\n二行目\tタブ'],
    [String.raw`v = "\u3042\U0001F600"`, 'あ😀'],
  ])
})

test('parse はリテラル文字列の中のバックスラッシュ・二重引用符・# をそのまま読む', () => {
  expectValues([
    [String.raw`v = 'C:\Users\me\notes'`, 'C:\\Users\\me\\notes'],
    [`v = '"引用" と #12'`, '"引用" と #12'],
  ])
})

test('parse は複数行の基本文字列の、開きの直後の改行を落とし、行末の \\ で次の行の空白まで詰めて継ぐ', () => {
  expectValues([
    ['v = """\n一行目\n二行目"""', '一行目\n二行目'],
    // 閉じを次の行に置いたときの末尾の改行は parse では残す。落とすのは decode の仕事。
    ['v = """\n一行目\n"""', '一行目\n'],
    ['v = """\nこの PR を \\\n    \n    レビューして"""', 'この PR を レビューして'],
    ['v = """\n末尾に "引用""""', '末尾に "引用"'],
  ])
})

test('parse は複数行のリテラル文字列の中身を、開きの直後の改行だけ落としてそのまま読む', () => {
  expectValues([
    ["v = '''\nC:\\path \\\n  {x}\n'''", 'C:\\path \\\n  {x}\n'],
    ["v = '''\n'引用'のまま''''", "'引用'のまま'"],
  ])
})

test('parse は日本語と波括弧を含む本文をそのまま読む', () => {
  const src = lines(
    '[[bookmark]]',
    'label = "🎉 PR を見る"',
    'folder = "レビュー"',
    String.raw`send = "{issue} の PR を見て。{{ と }} と {\"a\": 1} の波括弧も読むときは変えない"`,
  )
  expect(parse(src)).toEqual({
    bookmark: [{ label: '🎉 PR を見る', folder: 'レビュー', send: '{issue} の PR を見て。{{ と }} と {"a": 1} の波括弧も読むときは変えない' }],
  })
})

test('parse はコメント・空行・= の前後の空白・見出しの括弧の内側の空白を値に入れない', () => {
  const src = lines(
    '# 先頭のコメント',
    '',
    '[[bookmark]]   # 見出しの後ろのコメント',
    '  label="詰めて書く"',
    '\tfolder   =   "空白多め"   ',
    'send = "issue #12 を見て" # 行末のコメント',
    '# 項目の間のコメント',
    '',
    '',
    '[[ bookmark ]]',
    "label = 'b'",
    'send = "x"',
  )
  expect(parse(src)).toEqual({
    bookmark: [
      { label: '詰めて書く', folder: '空白多め', send: 'issue #12 を見て' },
      { label: 'b', send: 'x' },
    ],
  })
})

test('parse は CRLF の改行のファイルを LF と同じに読み、複数行の文字列の開きと行末の \\ でも CRLF を改行として扱う', () => {
  const ls = ['# コメント', '[[bookmark]]', 'label = "a" # 行末', 'send = "b"', '', '[[bookmark]]', 'label = "c"', 'send = "d"']
  expect(parse(ls.join('\r\n') + '\r\n')).toEqual(parse(lines(...ls)))
  expect(parse('v = """\r\nこの PR を \\\r\n  レビューして"""\r\n').v).toBe('この PR を レビューして')
})

test('parse は引用符付きのキーを素のキーと同じに読み、1 行の文字列の中のタブは通す', () => {
  expect(parse(lines('[[bookmark]]', '"label" = "a"', "'send' = \"b\tc\""))).toEqual({ bookmark: [{ label: 'a', send: 'b\tc' }] })
})

test('parse は文字列でない値（真偽と整数）が混ざっても、そのテーブルを読む', () => {
  expect(parse(lines('[[bookmark]]', 'label = 12', 'send = "b"', 'pinned = true', 'order = 3'))).toEqual({
    bookmark: [{ label: 12n, send: 'b', pinned: true, order: 3n }],
  })
})

test('parse は 1 つの [[bookmark]] の中のキーの重複を、引用符の有無にかかわらずエラーにする', () => {
  expectRejected([
    lines('[[bookmark]]', 'label = "a"', 'send = "b"', 'label = "c"'),
    lines('[[bookmark]]', 'label = "a"', '"label" = "c"'),
  ])
})

test('parse は閉じていない文字列を、1 行のものも複数行のものもエラーにする', () => {
  expectRejected([
    lines('send = "閉じ忘れ', 'label = "x"'),
    'send = "閉じ忘れ',
    lines('send = """', '閉じ忘れ', 'label = "x"'),
    lines("send = '''", "引用符が二つだけ''"),
  ])
})

test('parse は定義されていないエスケープと、文字でない \\u をエラーにする', () => {
  expectRejected([
    String.raw`send = "C:\work\notes"`,
    // \U の後ろが 16 進でないので、Windows のパスの \Users もエラーにする。
    String.raw`send = "C:\Users\me"`,
    String.raw`send = "\x41"`,
    String.raw`send = "\uD800"`,
  ])
})

test('parse は 1 行の文字列の中の改行と制御文字、単独の CR をエラーにする', () => {
  expectRejected([
    lines('send = "一行目', '二行目"'),
    'send = "鳴らす\u0007"',
    "send = '消す\u007f'",
    'label = "a"\rsend = "b"',
  ])
})

test('parse は値の無い代入、= の無い行、引用符の無い文字列、ASCII でない素のキーをエラーにする', () => {
  expectRejected([
    lines('label =', 'send = "x"'),
    'label = # 後で書く',
    'label "a"',
    'label = レビュー',
    'ラベル = "a"',
  ])
})

test('parse は閉じの括弧が足りないか多いテーブルのヘッダーと、ヘッダーと同じ行のキーをエラーにする', () => {
  expectRejected([lines('[[bookmark]', 'label = "a"'), lines('[bookmark]]', 'label = "a"'), '[[bookmark]] label = "a"'])
})

test('parse は [bookmark] の二重定義と、[bookmark] と [[bookmark]] の混在をエラーにする', () => {
  expectRejected([
    lines('[bookmark]', 'label = "a"', '[bookmark]', 'label = "b"'),
    lines('[bookmark]', 'label = "a"', '[[bookmark]]', 'label = "b"'),
    lines('[[bookmark]]', 'label = "a"', '[bookmark]', 'label = "b"'),
  ])
})

test('parse は値の後ろの余計な文字をエラーにする', () => {
  expectRejected(['label = "a" "b"', 'label = "a", send = "b"', lines('send = """', '本文', '""" 余計')])
})

test('parse の TomlError の line は、CRLF の行と、複数行の文字列と行末の \\ で継いだ行も数える', () => {
  expect(failure(lines('# コメント', '[[bookmark]]', 'label = "a"', 'send = "b"', '', '[[bookmark]]', 'label = "c"', 'send = "d"', 'label = "e"'))?.line).toBe(9)
  expect(failure('[[bookmark]]\r\nlabel = "a"\r\nsend = "C:\\work"\r\n')?.line).toBe(3)
  expect(
    failure(lines('[[bookmark]]', 'label = "a"', 'send = """', '一行目 \\', '    二行目', "三行目\"\"\"", '', '[[bookmark]]', "label = '''", "b'''", String.raw`send = "\q"`))?.line,
  ).toBe(11)
})
