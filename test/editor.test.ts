import { expect, test } from 'claude-code/testing'

import { assemble, deniedText, draftOf, SCRIPT_MARK } from '../src/editor.ts'

const TEMPLATE = `<title>t</title>\n<main></main>\n${SCRIPT_MARK}\n`
const mod = (path: string, text: string) => ({ path, text })

test('assemble はモジュールを順に 1 つの module の script に入れ、互いの import を除く', () => {
  const html = assemble(TEMPLATE, [
    mod('src/shared.js', '// @ts-check\nexport function a() {\n  return 1\n}\n'),
    mod('src/editor/model.js', "import { a } from '../shared.js'\n\nexport const b = () => a()\n"),
    mod('src/editor/page.js', "import {\n  a,\n  b,\n} from './model.js'\n\nvoid b(a())\n"),
  ])
  expect(typeof html === 'string' ? html.split('\n') : html).toEqual([
    '<title>t</title>',
    '<main></main>',
    '<script type="module">',
    '// src/shared.js',
    '// @ts-check',
    'export function a() {',
    '  return 1',
    '}',
    '',
    '// src/editor/model.js',
    '',
    'export const b = () => a()',
    '',
    '// src/editor/page.js',
    '',
    'void b(a())',
    '',
    '</script>',
    '',
  ])
})

test('assemble は、モジュールを 1 つのスコープに入れると意味が変わる書き方をエラーにする', () => {
  const cases: [string, string][] = [
    ["import { a as b } from './x.js'\n", '"import { a, b } from \'./x.js\'" の形だけ'],
    ["import * as x from './x.js'\n", '"import { a, b } from \'./x.js\'" の形だけ'],
    ["import x from './x.js'\n", '"import { a, b } from \'./x.js\'" の形だけ'],
    ["import { a } from 'x'\n", '"import { a, b } from \'./x.js\'" の形だけ'],
    ["function f() {\n  import('./x.js')\n}\n", 'トップレベルに無い import'],
    ['export { a }\n', 'export の並びや default'],
    ['export default 1\n', 'export の並びや default'],
    ['const s = "</script>"\n', '"</script" があると'],
    ["void import('./x.js')\n", '動的な import'],
    ['const { a } = b\n', '1 つの名前だけに'],
    ['export const [a] = b\n', '1 つの名前だけに'],
    ['let a = 1, b = 2\n', '1 つの名前だけに'],
  ]
  for (const [text, why] of cases) {
    const r = assemble(TEMPLATE, [mod('src/x.js', text)])
    expect([text, typeof r === 'string' ? r : r.error.includes(why)]).toEqual([text, true])
  }
  const twice = assemble(TEMPLATE, [mod('src/a.js', 'export function f() {}\n'), mod('src/b.js', 'const f = 1\n')])
  expect(twice).toEqual({ error: 'src/b.js: "f" は src/a.js でも宣言されています' })
  expect(assemble('<main></main>', [])).toEqual({ error: `ページのテンプレートには ${SCRIPT_MARK} が 1 つだけ要ります` })
  expect(assemble(`${SCRIPT_MARK}${SCRIPT_MARK}`, [])).toEqual({ error: `ページのテンプレートには ${SCRIPT_MARK} が 1 つだけ要ります` })
})

test('assemble は呼び出し・オブジェクト・文字列の中のカンマと、コメントの中の import() を通す', () => {
  const text = [
    '/**',
    " * @typedef {import('./model.js').State} State",
    ' */',
    "const a = f(1, 2) // import('./y.js'), b",
    "const b = { x: 1, y: 'p, q' }",
    "let c = /** @type {import('./m.js').T} */ (null)",
    '',
  ].join('\n')
  expect(typeof assemble(TEMPLATE, [mod('src/x.js', text)])).toBe('string')
})

test('assemble はモジュールの中の "$" をそのまま残す', () => {
  const html = assemble(TEMPLATE, [mod('src/x.js', "const t = `$&$1${'x'}`\n")])
  expect(typeof html === 'string' && html.includes("const t = `$&$1${'x'}`")).toBe(true)
})

test('draftOf は編集ページが書く items を受け、項目に余計なキーがあれば拒否する', () => {
  const items = [{ label: 'a', send: 's' }, { label: 'b', folder: 'F', send: 't' }]
  expect(draftOf({ base: 'h', items })).toEqual({ base: 'h', items })
  for (const key of ['run', 'color']) expect(draftOf({ base: 'h', items: [{ label: 'a', send: 's', [key]: true }] })).toBe(`1 番目の項目に余計なキーがあります: ${key}`)
})

test('draftOf はエラーのうち最初に見つけた 1 つを言う（下書きを見てから項目を順に見て、項目ではキーを値より先に見る）', () => {
  const item = (x: unknown) => ({ base: 'h', items: [x] })
  const cases: [unknown, string][] = [
    [null, '下書きがオブジェクトではありません'],
    ['x', '下書きがオブジェクトではありません'],
    [[], '下書きがオブジェクトではありません'],
    [{ items: [], x: 1 }, '下書きに余計なキーがあります: x'],
    [{}, '下書きに base か items がありません'],
    [{ items: [] }, '下書きに base か items がありません'],
    [{ base: 1, items: [] }, '下書きに base か items がありません'],
    [{ base: 'h', items: {} }, '下書きに base か items がありません'],
    [item(null), '1 番目の項目がオブジェクトではありません'],
    [item('x'), '1 番目の項目がオブジェクトではありません'],
    [item(['a']), '1 番目の項目がオブジェクトではありません'],
    [{ base: 'h', items: [{ label: 'a', send: 's' }, 3] }, '2 番目の項目がオブジェクトではありません'],
    [item({ run: 1 }), '1 番目の項目に余計なキーがあります: run'],
    [item({ label: 1, send: 's', folder: 3, run: 1, x: 2 }), '1 番目の項目に余計なキーがあります: run, x'],
    [item({ label: 'a' }), '1 番目の項目に文字列の label か send がありません'],
    [item({ send: 's' }), '1 番目の項目に文字列の label か send がありません'],
    [item({ label: 1, send: 's', folder: 3 }), '1 番目の項目に文字列の label か send がありません'],
    [item({ label: 'a', send: 's', folder: null }), '1 番目の項目の folder が文字列ではありません'],
    [item({ label: 'a', send: 's', folder: 3 }), '1 番目の項目の folder が文字列ではありません'],
  ]
  for (const [data, why] of cases) expect([data, draftOf(data)]).toEqual([data, why])
})

test('draftOf は folder の無い項目から、undefined で渡された folder のキーも除く', () => {
  const d = draftOf({ base: 'h', items: [{ label: 'a', send: 's', folder: undefined }, { label: 'b', send: 't' }] })
  expect(typeof d === 'string' ? d : d.items.map(b => Object.keys(b))).toEqual([
    ['label', 'send'],
    ['label', 'send'],
  ])
})

test('draftOf は label の両端の空白と send の末尾の改行を除いた items を返し、folder はそのまま返す', () => {
  expect(draftOf({ base: 'h', items: [{ label: ' a ', send: 's\r\n\n' }, { label: 'b', folder: ' F ', send: 't\r' }] })).toEqual({
    base: 'h',
    items: [
      { label: 'a', send: 's' },
      { label: 'b', folder: ' F ', send: 't\r' },
    ],
  })
})

test('deniedText はどのツールのどの操作が拒否されたかを言い、理由をそのまま括弧に入れる', () => {
  expect(deniedText({ tool: 'Artifact', action: 'publish', why: 'blocked by a hook' })).toBe('claude.ai につなぐツール（Artifact の publish）が拒否されました（blocked by a hook）')
  expect(deniedText({ tool: 'ArtifactData', action: 'set', why: 'not here' })).toBe('claude.ai につなぐツール（ArtifactData の set）が拒否されました（not here）')
})

test('deniedText は理由が空か空白だけなら、理由の括弧ごと省く', () => {
  expect(['', ' ', '\n\t'].map(why => deniedText({ tool: 'ArtifactData', action: 'get', why }))).toEqual(Array(3).fill('claude.ai につなぐツール（ArtifactData の get）が拒否されました'))
})
