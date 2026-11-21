import { expect, test, type Engine } from 'claude-code/testing'

import { decode, HEADER } from '../src/bookmarks.ts'
import { PATH, start, told, world, type World } from './world.tsx'

const FILE = `
[[bookmark]]
label = "コードレビュー"
send = "/code-review"

[[bookmark]]
label = "挨拶"
send = "hello"

[[bookmark]]
label = "テストを回す"
folder = "PR"
send = "run unit tests"

[[bookmark]]
label = "issue 要約"
folder = "PR"
send = "/summarize {issue}"
`

// 登録欄の中の欄の key には開いた時が入る（hooks/band.tsx の fieldKey）ので、
// 名前で探す。
async function field(ui: Awaited<ReturnType<typeof start>>, name: string): Promise<string> {
  const all = await ui.findAll({ type: 'Input' })
  return all.find(x => x.key?.startsWith(`form:${name}:`))?.key ?? `form:${name}:(none)`
}

const cannotSave = expect.stringMatching(told('保存できませんでした', `EACCES: ${PATH}`, ''))
const cannotRead = expect.stringMatching(told(`prompt-bookmarks: ${PATH} を読めません`, `EACCES: ${PATH}`, ''))

const labels = (files: Map<string, string>) => decode(files.get(PATH) ?? '').bookmarks.map(b => `${b.folder ?? ''}/${b.label}`)

test('バーは直下の項目とフォルダを出し、数字キーの設定では、押して開いたフォルダの中身に 1 からの数字が付き、もう一度押すと閉じる', { options: { hotkeys: 'digits' } }, async ($, on) => {
  world(on, { files: new Map([[PATH, FILE]]) })
  const ui = await start($)
  expect((await ui.find({ type: 'Button', key: 'item:コードレビュー' }))?.text).toContain('コードレビュー')
  expect((await ui.find({ type: 'Button', key: 'folder:PR' }))?.text).toContain('📁 PR ▾')
  expect(await ui.find({ type: 'Button', key: 'open:PR:テストを回す' })).toBe(undefined)
  await ui.press({ key: 'folder:PR' })
  expect((await ui.find({ type: 'Button', key: 'folder:PR' }))?.text).toContain('📂 PR ▴')
  const first = await ui.find({ type: 'Button', key: 'open:PR:テストを回す' })
  expect([first?.text, first?.props.hotkey, first?.props.plain]).toEqual(['テストを回す', '1', true])
  expect((await ui.find({ type: 'Button', key: 'open:PR:issue 要約' }))?.props.hotkey).toBe('2')
  await ui.press({ key: 'folder:PR' })
  expect(await ui.find({ type: 'Button', key: 'open:PR:テストを回す' })).toBe(undefined)
  await ui.unmount()
})

test('既定の設定では、開いたフォルダの中身に数字キーが付かず、ボタンとして描かれる', async ($, on) => {
  world(on, { files: new Map([[PATH, FILE]]) })
  const ui = await start($)
  await ui.press({ key: 'folder:PR' })
  const first = await ui.find({ type: 'Button', key: 'open:PR:テストを回す' })
  expect([first?.props.hotkey, first?.props.plain]).toEqual([undefined, undefined])
  await ui.unmount()
})

test('プレースホルダのあるボタンはラベルの後ろに薄い「…」をラベルと別の子として出し、プレースホルダの無いボタンには出さない', { options: { hotkeys: 'digits' } }, async ($, on) => {
  world(on, { files: new Map([[PATH, FILE]]) })
  const ui = await start($)
  expect((await ui.find({ type: 'Button', key: 'item:挨拶' }))?.text).toBe('挨拶')
  await ui.press({ key: 'folder:PR' })
  expect((await ui.find({ type: 'Text', text: '…' }))?.props.dimColor).toBe(true)
  const marked = await ui.find({ type: 'Button', key: 'open:PR:issue 要約' })
  expect([marked?.text, marked?.props.label, marked?.props.hotkey]).toEqual(['issue 要約…', 'issue 要約', '2'])
  expect((await ui.find({ type: 'Button', key: 'open:PR:テストを回す' }))?.text).toBe('テストを回す')
  await ui.unmount()
})

test('バーのボタンを押すと、文は送り、コマンドは実行し、開いていたフォルダを閉じる', async ($, on) => {
  const calls = world(on, { files: new Map([[PATH, FILE]]) })
  const ui = await start($)
  await ui.press({ key: 'item:挨拶' })
  await ui.press({ key: 'item:コードレビュー' })
  await ui.press({ key: 'folder:PR' })
  await ui.press({ key: 'open:PR:テストを回す' })
  expect(calls.submit).toEqual(['hello', 'run unit tests'])
  expect(calls.command).toEqual(['/code-review'])
  expect(await ui.find({ type: 'Button', key: 'open:PR:テストを回す' })).toBe(undefined)
  await ui.unmount()
})

test('書きかけがあるときに押すと、ボタンの文を末尾に足し（書きかけが空白で終わらないときだけ間に空白を入れる）、何も送らない', async ($, on) => {
  const calls = world(on, { files: new Map([[PATH, FILE]]) })
  const ui = await start($)
  for (const [typed, want] of [
    ['about the diff', 'about the diff hello'],
    ['about the diff ', 'about the diff hello'],
    ['about the diff\n', 'about the diff\nhello'],
    ['差分について\u3000', '差分について\u3000hello'],
    ['/summarize 3', '/summarize 3 hello'],
  ] as const) {
    calls.box = typed
    await ui.press({ key: 'item:挨拶' })
    expect([typed, calls.box, calls.cursor]).toEqual([typed, want, want.length])
  }
  calls.box = 'about the diff'
  await ui.press({ key: 'item:コードレビュー' })
  expect([calls.box, calls.submit, calls.command]).toEqual(['about the diff /code-review', [], []])
  await ui.unmount()
})

// "/" で始まる送り方ごとに 1 つずつ、フォルダに入れたボタン: セッションのコマンドで
// あるもの・ないもの、パス、名前が別名のコマンド、そのどれでも穴埋め欄で入れられるプレースホルダ。
const SLASHES = `
[[bookmark]]
label = "無い"
folder = "S"
send = "/zzzq"

[[bookmark]]
label = "パス"
folder = "S"
send = "/foo/bar と"

[[bookmark]]
label = "別名"
folder = "S"
send = "/cost"

[[bookmark]]
label = "プレースホルダ"
folder = "S"
send = "{cmd} と"
`

test('実行を拒否されたコマンドのボタンは、理由を添えて通知し、何も実行せず、開いたフォルダを開いたままにする', async ($, on) => {
  const calls = world(on, { files: new Map([[PATH, SLASHES]]) })
  calls.unknown.add('zzzq')
  const ui = await start($)
  await ui.press({ key: 'folder:S' })
  await ui.press({ key: 'open:S:無い' })
  expect([(await ui.find({ key: 'notice' }))?.text, calls.command, !!(await ui.find({ key: 'open:S:無い' }))]).toEqual([expect.stringMatching(told('/zzzq を実行できませんでした', /.+/, '閉じる')), [], true])
  await ui.unmount()
})

test('どの一覧にも無い名前のコマンド（別名など）のボタンも、そのまま実行する', async ($, on) => {
  const calls = world(on, { files: new Map([[PATH, SLASHES]]) })
  const ui = await start($)
  await ui.press({ key: 'folder:S' })
  await ui.press({ key: 'open:S:別名' })
  expect([calls.command, await ui.find({ key: 'notice' }), await ui.find({ key: 'open:S:別名' })]).toEqual([['/cost'], undefined, undefined])
  await ui.unmount()
})

test('コマンドでない "/" で始まる文のボタンは、空の入力欄に入れて Enter で送るよう通知し、送る設定で書きかけがあるときは通知するだけにする', { options: { typedText: 'send' } }, async ($, on) => {
  const calls = world(on, { files: new Map([[PATH, SLASHES]]) })
  const ui = await start($)
  await ui.press({ key: 'folder:S' })
  await ui.press({ key: 'open:S:パス' })
  const said = await ui.find({ type: 'Text', text: /Enter で送ってください/ })
  expect([calls.box, calls.submit, said?.props.dimColor]).toEqual(['/foo/bar と', [], true])
  calls.box = 'typed'
  await ui.press({ key: 'folder:S' })
  await ui.press({ key: 'open:S:パス' })
  expect([calls.box, (await ui.find({ key: 'notice' }))?.text.replace(/閉じる$/, '')]).toEqual(['typed', '/ で始まる文はボタンからは送れません。入力欄を空にして押すと、入力欄に入ります'])
  await ui.unmount()
})

test('足す設定では、コマンドでない "/" で始まる文のボタンも、ほかの文と同じに書きかけに足す', async ($, on) => {
  const calls = world(on, { files: new Map([[PATH, SLASHES]]), prompt: 'typed' })
  const ui = await start($)
  await ui.press({ key: 'folder:S' })
  await ui.press({ key: 'open:S:パス' })
  expect([calls.box, await ui.find({ key: 'notice' })]).toEqual(['typed /foo/bar と', undefined])
  await ui.unmount()
})

test('バーのボタンからの送信をフックが弾いたときと例外を投げたときは、理由を添えて「送れませんでした」と通知する', async ($, on) => {
  const calls = world(on, { files: new Map([[PATH, FILE]]) })
  const ui = await start($)
  calls.drop = 'held back'
  await ui.press({ key: 'item:挨拶' })
  expect((await ui.find({ key: 'notice' }))?.text.replace(/閉じる$/, '')).toBe('送れませんでした（held back）')
  calls.drop = undefined
  calls.submitThrows = true
  await ui.press({ key: 'item:挨拶' })
  expect([(await ui.find({ key: 'notice' }))?.text, calls.submit]).toEqual([expect.stringMatching(told('送れませんでした', /.+/, '閉じる')), []])
  await ui.unmount()
})

test('穴埋め欄から送って通らなかったとき（拒否されたコマンド、弾かれた送信、書きかけがあるときの "/" で始まるパス）は、埋めた文を退避した文の行に残す', { options: { typedText: 'send' } }, async ($, on) => {
  const calls = world(on, { files: new Map([[PATH, SLASHES]]) })
  calls.unknown.add('zzzq')
  const ui = await start($)
  const sendFrom = async (value: string) => {
    await ui.press({ key: 'folder:S' })
    await ui.press({ key: 'open:S:プレースホルダ' })
    const pane = await placeholdersPane($)
    const key = (await placeholderField(pane, 'cmd'))!.key!
    await pane.input({ key, text: value, kind: 'change' })
    await pane.input({ key, text: value })
    await pane.unmount()
  }
  await sendFrom('/zzzq')
  calls.drop = 'held back'
  await sendFrom('hi')
  calls.drop = undefined
  calls.box = 'typed'
  await sendFrom('/foo/bar')
  expect([calls.box, calls.command, calls.submit, await heldTexts(ui)]).toEqual([
    'typed',
    [],
    [],
    [
      expect.stringMatching(told('/zzzq を実行できませんでした', /.+/, ': /zzzq と')),
      '送れませんでした（held back）: hi と',
      '/ で始まる文はボタンからは送れません。入力欄を空にして押すと、入力欄に入ります: /foo/bar と',
    ],
  ])
  expect(calls.panes).toEqual(['open:placeholders', 'close:placeholders', 'open:placeholders', 'close:placeholders', 'open:placeholders', 'close:placeholders'])
  await ui.unmount()
})

test('穴埋め欄から送ったコマンドでない "/" で始まる文は、空の入力欄に入る', async ($, on) => {
  const calls = world(on, { files: new Map([[PATH, SLASHES]]) })
  const ui = await start($)
  await ui.press({ key: 'folder:S' })
  await ui.press({ key: 'open:S:プレースホルダ' })
  const pane = await placeholdersPane($)
  const key = (await placeholderField(pane, 'cmd'))!.key!
  await pane.input({ key, text: '/foo/bar', kind: 'change' })
  await pane.input({ key, text: '/foo/bar' })
  expect([calls.box, calls.submit, !!(await ui.find({ type: 'Text', text: /Enter で送ってください/ })), await heldTexts(ui)]).toEqual(['/foo/bar と', [], true, []])
  await pane.unmount()
  await ui.unmount()
})

test('空白だけの入力欄は空とみなし、バーのボタンを押すと送る', async ($, on) => {
  const calls = world(on, { files: new Map([[PATH, FILE]]), prompt: ' \n\u3000' })
  const ui = await start($)
  await ui.press({ key: 'item:挨拶' })
  expect([calls.submit, calls.fill]).toEqual([['hello'], []])
  await ui.unmount()
})

test('送る設定では、書きかけがあっても書きかけを残したまま、ボタンの文を送るかコマンドを実行する', { options: { typedText: 'send' } }, async ($, on) => {
  const calls = world(on, { files: new Map([[PATH, FILE]]), prompt: 'about the diff' })
  const ui = await start($)
  await ui.press({ key: 'item:挨拶' })
  await ui.press({ key: 'item:コードレビュー' })
  expect([calls.submit, calls.command, calls.box, calls.fill]).toEqual([['hello'], ['/code-review'], 'about the diff', []])
  await ui.unmount()
})

test('本文の二重の波括弧は、送る文、実行するコマンド（"/deploy {{x}}"）、書きかけに足す文のどれでも 1 つになる', async ($, on) => {
  const calls = world(on, { files: new Map([[PATH, '[[bookmark]]\nlabel = "波"\nsend = "show {{issue}}"\n\n[[bookmark]]\nlabel = "波2"\nsend = "/deploy {{x}}"\n']]) })
  const ui = await start($)
  await ui.press({ key: 'item:波' })
  await ui.press({ key: 'item:波2' })
  calls.box = 'then'
  await ui.press({ key: 'item:波' })
  expect([calls.submit, calls.command, calls.box]).toEqual([['show {issue}'], ['/deploy {x}'], 'then show {issue}'])
  await ui.unmount()
})

test('入力欄が書きかけに足すのを拒否すると、バーが理由を通知し、何も送らない', async ($, on) => {
  const calls = world(on, { files: new Map([[PATH, FILE]]), prompt: 'about', fillRefused: true })
  const ui = await start($)
  await ui.press({ key: 'item:挨拶' })
  expect([calls.box, calls.submit]).toEqual(['about', []])
  expect(await ui.find({ type: 'Text', text: /入力欄に入れられませんでした/ })).not.toBe(undefined)
  await ui.unmount()
})

const WORKTREE = [
  ['/repo/.git', 'gitdir: /main/.git/worktrees/repo\n'],
  ['/main/.git/worktrees/repo/HEAD', 'ref: refs/heads/feature/321-x\n'],
] as const

// .claude-plugin/plugin.json の branchPattern の説明にある例と同じ。
const FROM_BRANCH = { branchPattern: '(?:^|/)(?<issue>\\d+)[^/]*$' }

// 利用者の Enter を、エンジンと同じ順に起こす: 入力欄を空にしてから送る。
async function sendBox($: Engine, calls: World, text: string) {
  calls.box = ''
  await $.prompt.submit({ text, origin: { kind: 'composer' }, wait: false })
}

test('書きかけに足したときはフォルダが開いたままで、送ったとき・穴埋め欄を開いたとき・利用者の Enter で閉じる', async ($, on) => {
  const calls = world(on, { files: new Map([[PATH, FILE], ...WORKTREE]), prompt: 'about' })
  const ui = await start($)
  const isOpen = async () => !!(await ui.find({ type: 'Button', key: 'open:PR:テストを回す' }))
  await ui.press({ key: 'folder:PR' })
  await ui.press({ key: 'open:PR:テストを回す' })
  expect([calls.box, await isOpen()]).toEqual(['about run unit tests', true])
  await sendBox($, calls, calls.box)
  expect(await isOpen()).toBe(false)
  await ui.press({ key: 'folder:PR' })
  await ui.press({ key: 'open:PR:テストを回す' })
  expect([calls.submit, await isOpen()]).toEqual([['about run unit tests', 'run unit tests'], false])
  await ui.press({ key: 'folder:PR' })
  await ui.press({ key: 'open:PR:issue 要約' })
  expect([calls.panes, await isOpen()]).toEqual([['open:placeholders'], false])
  await ui.unmount()
})

async function placeholdersPane($: Engine, isFocused = true) {
  return $.ui.mount({
    plugin: 'prompt-bookmarks',
    component: 'Pane',
    requestId: 'placeholders',
    surface: 'terminal',
    props: { title: 'issue 要約', isFocused, bodyColumns: 80, placement: 'inline', scroll: { offset: 0, bodyRows: 10 }, view: {} },
  })
}

test('プレースホルダのあるボタンは穴埋め欄を開き、branchPattern でブランチ名から {issue} を入れ、Enter で送る', { options: FROM_BRANCH }, async ($, on) => {
  const calls = world(on, { files: new Map([[PATH, FILE], ...WORKTREE]) })
  const ui = await start($)
  await ui.press({ key: 'folder:PR' })
  await ui.press({ key: 'open:PR:issue 要約' })
  expect([calls.panes, calls.fill, calls.command]).toEqual([['open:placeholders'], [], []])
  const pane = await placeholdersPane($)
  const placeholder = await placeholderField(pane)
  expect([placeholder?.props.value, placeholder?.props.submitLabel]).toEqual(['321', '送る'])
  expect(await pane.find({ type: 'Text', text: '/summarize 321' })).not.toBe(undefined)
  expect(await pane.find({ type: 'Text', text: /クリック/ })).toBe(undefined)
  await pane.input({ key: placeholder!.key!, text: '400', kind: 'change' })
  expect(await pane.find({ type: 'Text', text: '/summarize 400' })).not.toBe(undefined)
  await pane.input({ key: placeholder!.key!, text: '400' })
  expect([calls.command, calls.panes]).toEqual([['/summarize 400'], ['open:placeholders', 'close:placeholders']])
  expect(await pane.find({ type: 'Text', text: /閉じてかまいません/ })).not.toBe(undefined)
  await pane.unmount()
  await ui.unmount()
})

// 欄は利用者に見えるラベル（プレースホルダの名前）で探す。key は mod の都合で、見えない。
async function placeholderField(pane: Awaited<ReturnType<typeof placeholdersPane>>, name = 'issue') {
  return (await pane.findAll({ type: 'Input' })).find(x => x.props.label === name)
}

const fieldLabels = async (pane: Awaited<ReturnType<typeof placeholdersPane>>) => (await pane.findAll({ type: 'Input' })).map(x => x.props.label)

test('利用者の branchPattern の名前付きキャプチャグループが、同じ名前のプレースホルダを埋める', { options: { branchPattern: 'ABC-(?<issue>\\d+)' } }, async ($, on) => {
  world(on, { files: new Map([[PATH, FILE], ['/repo/.git/HEAD', 'ref: refs/heads/user/ABC-55-x\n']]), dirs: new Set(['/repo/.git']) })
  const ui = await start($)
  await ui.press({ key: 'folder:PR' })
  await ui.press({ key: 'open:PR:issue 要約' })
  const pane = await placeholdersPane($)
  expect((await placeholderField(pane))?.props.value).toBe('55')
  await pane.unmount()
  await ui.unmount()
})

test('branchPattern が既定の空のときは、ブランチ名からプレースホルダを埋めず、何も通知しない', async ($, on) => {
  world(on, { files: new Map([[PATH, FILE], ...WORKTREE]) })
  const ui = await start($)
  await ui.press({ key: 'folder:PR' })
  await ui.press({ key: 'open:PR:issue 要約' })
  const pane = await placeholdersPane($)
  expect([(await placeholderField(pane))?.props.value, await ui.find({ key: 'notice' })]).toEqual(['', undefined])
  await pane.unmount()
  await ui.unmount()
})

test('branchPattern が正規表現として通らないときは、プレースホルダを空のままにし、エンジンの理由を添えて通知する', { options: { branchPattern: '(' } }, async ($, on) => {
  world(on, { files: new Map([[PATH, FILE], ...WORKTREE]) })
  const ui = await start($)
  await ui.press({ key: 'folder:PR' })
  await ui.press({ key: 'open:PR:issue 要約' })
  expect((await ui.find({ type: 'Text', text: /正規表現.*正しくない/ }))?.text).toMatch(/正しくないので、穴埋め欄に値を入れていません（.+）$/)
  const pane = await placeholdersPane($)
  expect((await placeholderField(pane))?.props.value).toBe('')
  await pane.unmount()
  await ui.unmount()
})

function hasPlaceholders(send: string, branch: string): { files: Map<string, string>; dirs: Set<string> } {
  return { files: new Map([[PATH, `[[bookmark]]\nlabel = "プレースホルダ"\nsend = ${JSON.stringify(send)}\n`], ['/repo/.git/HEAD', `ref: refs/heads/${branch}\n`]]), dirs: new Set(['/repo/.git']) }
}

test('branchPattern の名前付きキャプチャグループは、名前が「番号」のように英字でなくても、同じ名前のプレースホルダを埋める', { options: { branchPattern: '(?<番号>\\d+)' } }, async ($, on) => {
  world(on, hasPlaceholders('/x {番号}', 'feature/12-x'))
  const ui = await start($)
  await ui.press({ key: 'item:プレースホルダ' })
  const pane = await placeholdersPane($)
  expect((await placeholderField(pane, '番号'))?.props.value).toBe('12')
  await pane.unmount()
  await ui.unmount()
})

test('branchPattern の当たらなかった名前付きキャプチャグループのプレースホルダと、どのキャプチャグループも名指さないプレースホルダは、空のまま', { options: { branchPattern: 'ABC-(?<issue>\\d+)|#(?<pr>\\d+)' } }, async ($, on) => {
  world(on, hasPlaceholders('{issue} {pr} {other}', 'user/#77-x'))
  const ui = await start($)
  await ui.press({ key: 'item:プレースホルダ' })
  const pane = await placeholdersPane($)
  expect([(await placeholderField(pane, 'issue'))?.props.value, (await placeholderField(pane, 'pr'))?.props.value, (await placeholderField(pane, 'other'))?.props.value]).toEqual(['', '77', ''])
  await pane.unmount()
  await ui.unmount()
})

test('名前の無いキャプチャグループだけの branchPattern は、当たった全体も含めて何もプレースホルダに入れない', { options: { branchPattern: '(\\d+)' } }, async ($, on) => {
  world(on, hasPlaceholders('/x {issue}', 'feature/12-x'))
  const ui = await start($)
  await ui.press({ key: 'item:プレースホルダ' })
  const pane = await placeholdersPane($)
  expect((await placeholderField(pane))?.props.value).toBe('')
  await pane.unmount()
  await ui.unmount()
})

test('ブランチ名を読むリポジトリが無いときは、プレースホルダが空で始まり、何も通知しない', { options: FROM_BRANCH }, async ($, on) => {
  world(on, { files: new Map([[PATH, FILE]]) })
  const ui = await start($)
  await ui.press({ key: 'folder:PR' })
  await ui.press({ key: 'open:PR:issue 要約' })
  const pane = await placeholdersPane($)
  expect([(await placeholderField(pane))?.props.value, await ui.find({ key: 'notice' })]).toEqual(['', undefined])
  await pane.unmount()
  await ui.unmount()
})

test('通らない branchPattern は、プレースホルダの名前によらず、プレースホルダのあるどのボタンを押しても通知する', { options: { branchPattern: '(' } }, async ($, on) => {
  world(on, hasPlaceholders('/x {対象}', 'feature/12-x'))
  const ui = await start($)
  await ui.press({ key: 'item:プレースホルダ' })
  expect(await ui.find({ type: 'Text', text: /ブランチ名からプレースホルダに入れる正規表現.*正しくない/ })).not.toBe(undefined)
  await ui.unmount()
})

test('branchPattern が空の間は、プレースホルダのある文の登録欄に、ブランチ名から値を入れる設定の場所を添える', async ($, on) => {
  world(on, { files: new Map([[PATH, FILE]]), prompt: 'fix {対象}' })
  const ui = await start($)
  await ui.press({ key: 'add' })
  expect((await ui.find({ type: 'Text', text: /があるので、ボタンを押すと穴埋め欄が出ます/ }))?.text).toBe('本文に {対象} があるので、ボタンを押すと穴埋め欄が出ます（ブランチ名からプレースホルダに値を入れる設定: /config の prompt-bookmarks）')
  await ui.unmount()
})

test('branchPattern を設定した後は、プレースホルダのある文の登録欄に設定の場所を添えない', { options: FROM_BRANCH }, async ($, on) => {
  world(on, { files: new Map([[PATH, FILE]]), prompt: 'fix {対象}' })
  const ui = await start($)
  await ui.press({ key: 'add' })
  expect((await ui.find({ type: 'Text', text: /があるので、ボタンを押すと穴埋め欄が出ます/ }))?.text).toBe('本文に {対象} があるので、ボタンを押すと穴埋め欄が出ます')
  await ui.unmount()
})

test('branchPattern が通らない正規表現のときも、プレースホルダのある文の登録欄に設定の場所を添えない', { options: { branchPattern: '(' } }, async ($, on) => {
  world(on, { files: new Map([[PATH, FILE]]), prompt: 'fix {対象}' })
  const ui = await start($)
  await ui.press({ key: 'add' })
  expect((await ui.find({ type: 'Text', text: /があるので、ボタンを押すと穴埋め欄が出ます/ }))?.text).toBe('本文に {対象} があるので、ボタンを押すと穴埋め欄が出ます')
  await ui.unmount()
})

test('登録欄の案内は、本文のプレースホルダを初めに出た順に 1 回ずつ、前後の空白を落とした {名前} の形で空白区切りに並べる', { options: FROM_BRANCH }, async ($, on) => {
  world(on, { files: new Map([[PATH, FILE]]), prompt: 'fix { PR 番号 } {issue-id} {PR 番号} {} {{x}}' })
  const ui = await start($)
  await ui.press({ key: 'add' })
  expect((await ui.find({ type: 'Text', text: /があるので、ボタンを押すと穴埋め欄が出ます/ }))?.text).toBe('本文に {PR 番号} {issue-id} があるので、ボタンを押すと穴埋め欄が出ます')
  await ui.unmount()
})

test('本文の波括弧が {} と {{ }} だけのときは、登録欄に穴埋め欄の案内を出さない', async ($, on) => {
  world(on, { files: new Map([[PATH, FILE]]), prompt: 'show {} and {{x}}' })
  const ui = await start($)
  await ui.press({ key: 'add' })
  expect([!!(await ui.find({ key: 'form:save' })), await ui.find({ type: 'Text', text: /穴埋め欄が出ます/ })]).toEqual([true, undefined])
  await ui.unmount()
})

test('穴埋め欄はプレースホルダが空のままでは送らず、「入力欄へ」を押すとプレースホルダを残した文を入力欄に入れる', async ($, on) => {
  const calls = world(on, { files: new Map([[PATH, FILE], ['/repo/.git/HEAD', '4f2c0e0d9b\n']]), dirs: new Set(['/repo/.git']) })
  const ui = await start($)
  await ui.press({ key: 'folder:PR' })
  await ui.press({ key: 'open:PR:issue 要約' })
  const pane = await placeholdersPane($)
  const key = (await placeholderField(pane))?.key ?? ''
  await pane.input({ key, text: '' })
  expect(calls.command).toEqual([])
  expect((await pane.find({ type: 'Text', text: /空の欄/ }))?.text).toMatch(/^空の欄（「issue」）があるので送りません。/)
  await pane.press({ key: 'placeholder:send' })
  expect(calls.command).toEqual([])
  await pane.press({ key: 'placeholder:box' })
  expect([calls.command, calls.fill, calls.panes]).toEqual([[], ['/summarize {issue}'], ['open:placeholders', 'close:placeholders']])
  await pane.unmount()
  await ui.unmount()
})

// Esc は ui.close で穴埋め欄を閉じるが、テストからは起こせない。本物の端末で確かめる。
test('穴埋め欄の「やめる」は、何も送らず入力欄にも入れずに穴埋め欄を閉じる', async ($, on) => {
  const calls = world(on, { files: new Map([[PATH, FILE], ...WORKTREE]) })
  const ui = await start($)
  await ui.press({ key: 'folder:PR' })
  await ui.press({ key: 'open:PR:issue 要約' })
  const pane = await placeholdersPane($)
  await pane.press({ key: 'placeholder:cancel' })
  expect(calls.panes).toEqual(['open:placeholders', 'close:placeholders'])
  expect(await pane.find({ type: 'Text', text: /閉じてかまいません/ })).not.toBe(undefined)
  expect([calls.command, calls.submit, calls.fill]).toEqual([[], [], []])
  await pane.unmount()
  await ui.unmount()
})

test('穴埋め欄にキーの入力が向いていないときは、クリックするよう通知する', async ($, on) => {
  world(on, { files: new Map([[PATH, FILE], ...WORKTREE]) })
  const ui = await start($)
  await ui.press({ key: 'folder:PR' })
  await ui.press({ key: 'open:PR:issue 要約' })
  const pane = await placeholdersPane($, false)
  expect(await pane.find({ type: 'Text', text: /クリックしてから/ })).not.toBe(undefined)
  await pane.unmount()
  await ui.unmount()
})

test('穴埋め欄を描けない画面では、ブランチ名から埋めた文を入力欄に入れる', { options: FROM_BRANCH }, async ($, on) => {
  const calls = world(on, { files: new Map([[PATH, FILE], ...WORKTREE]), paneUnplaced: true })
  const ui = await start($)
  await ui.press({ key: 'folder:PR' })
  await ui.press({ key: 'open:PR:issue 要約' })
  expect([calls.panes, calls.fill]).toEqual([['open:placeholders', 'close:placeholders'], ['/summarize 321']])
  await ui.unmount()
})

test('ブックマークのファイルが無いときは、ブックマークが無いことと登録の仕方を出す', async ($, on) => {
  const files = new Map<string, string>()
  world(on, { files })
  const ui = await start($)
  expect((await ui.find({ type: 'Text', text: /ブックマークがありません/ }))?.text).toContain('登録')
  await ui.unmount()
})

test('既定の設定では、ブックマークが無いときの案内に「＋」で登録できることを書き、「＋」のボタンを出す', async ($, on) => {
  world(on, { files: new Map<string, string>() })
  const ui = await start($)
  expect([(await ui.find({ type: 'Text', text: /ブックマークがありません/ }))?.text, (await ui.find({ type: 'Button', key: 'add' }))?.text]).toEqual(['prompt-bookmarks: ブックマークがありません。入力欄に文を打って ＋ を押すと登録できます', '＋'])
  await ui.unmount()
})

test('既定の設定では、バーの末尾に「＋」と「編集」のボタンを出す', async ($, on) => {
  world(on, { files: new Map([[PATH, FILE]]) })
  const ui = await start($)
  expect([(await ui.find({ type: 'Button', key: 'add' }))?.text, (await ui.find({ type: 'Button', key: 'edit' }))?.text]).toEqual(['＋', '編集'])
  await ui.unmount()
})

test('「＋」を出さない設定では、バーに「＋」のボタンを描かず、「編集」のボタンと項目は今までどおり描く', { options: { addButton: 'hide' } }, async ($, on) => {
  world(on, { files: new Map([[PATH, FILE]]) })
  const ui = await start($)
  expect([await ui.find({ type: 'Button', key: 'add' }), (await ui.find({ type: 'Button', key: 'edit' }))?.text, (await ui.find({ type: 'Button', key: 'item:コードレビュー' }))?.text]).toEqual([undefined, '編集', 'コードレビュー'])
  await ui.unmount()
})

test('「＋」を出さない設定でブックマークが無いときは、Claude に頼むか /config で「＋」を出す道を案内し、「＋」も「編集」も出さない', { options: { addButton: 'hide' } }, async ($, on) => {
  world(on, { files: new Map<string, string>() })
  const ui = await start($)
  expect([(await ui.find({ type: 'Text', text: /ブックマークがありません/ }))?.text, await ui.find({ type: 'Button', key: 'add' }), await ui.find({ type: 'Button', key: 'edit' })]).toEqual(['prompt-bookmarks: ブックマークがありません。Claude に頼むと登録できます（「＋」のボタンは /config の prompt-bookmarks で出せます）', undefined, undefined])
  await ui.unmount()
})

test('「編集」を出さない設定では、バーに「編集」のボタンを描かず、「＋」のボタンと項目は今までどおり描く', { options: { editButton: 'hide' } }, async ($, on) => {
  world(on, { files: new Map([[PATH, FILE]]) })
  const ui = await start($)
  expect([(await ui.find({ type: 'Button', key: 'add' }))?.text, await ui.find({ type: 'Button', key: 'edit' }), (await ui.find({ type: 'Button', key: 'item:コードレビュー' }))?.text]).toEqual(['＋', undefined, 'コードレビュー'])
  await ui.unmount()
})

test('「＋」も「編集」も出さない設定では、バーに項目だけを描く', { options: { addButton: 'hide', editButton: 'hide' } }, async ($, on) => {
  world(on, { files: new Map([[PATH, FILE]]) })
  const ui = await start($)
  expect([await ui.find({ type: 'Button', key: 'add' }), await ui.find({ type: 'Button', key: 'edit' }), (await ui.find({ type: 'Button', key: 'item:コードレビュー' }))?.text]).toEqual([undefined, undefined, 'コードレビュー'])
  await ui.unmount()
})

test('エラーのあるファイルは、バーにファイルの場所と最初のエラーと残りの件数を出す', async ($, on) => {
  const broken = '[[bookmark]]\nlabel = "x"\n\n[[bookmark]]\nsend = "y"\n'
  world(on, { files: new Map([[PATH, broken]]) })
  const ui = await start($)
  const errors = decode(broken).problems.filter(p => p.severity === 'error')
  const shown = (await ui.find({ type: 'Text', text: /エラーがあります/ }))?.text ?? ''
  expect([errors.length > 1, shown.includes(PATH), shown.includes(errors[0]!.message), shown.includes(`ほか ${errors.length - 1} 件`)]).toEqual([true, true, true, true])
  await ui.unmount()
})

for (const [key, line] of [['color', 'color = "red"'], ['weight', 'weight = 3']]) {
  test(`未知のキー（${key}）のあるファイルは、登録欄が理由を通知して書き直さない`, async ($, on) => {
    const original = `[[bookmark]]\nlabel = "a"\nsend = "s"\n${line}\n`
    const files = new Map([[PATH, original]])
    const calls = world(on, { files, prompt: 't' })
    const ui = await start($)
    await ui.press({ key: 'add' })
    await ui.press({ key: 'form:save' })
    expect((await ui.find({ type: 'Text', text: new RegExp(`警告: .*未知のキー "${key}"`) }))?.text).toContain('エラーか警告があるので、書き直しませんでした')
    expect([calls.written, files.get(PATH)]).toEqual([[], original])
    await ui.unmount()
  })
}

test('読んだ後にファイルが変わったときは、登録欄が書き込みを拒否する', async ($, on) => {
  const files = new Map([[PATH, '[[bookmark]]\nlabel = "a"\nsend = "s"\n']])
  const calls = world(on, { files, touchOnRead: true, prompt: 't' })
  const ui = await start($)
  await ui.press({ key: 'add' })
  await ui.press({ key: 'form:save' })
  expect(!!(await ui.find({ type: 'Text', text: /書き直しの途中で変わったので/ }))).toBe(true)
  expect(calls.written).toEqual([])
  await ui.unmount()
})

test('書き込みか読み込みを拒否された保存は登録欄に通知し、入れた値のまま登録欄を開いておく', async ($, on) => {
  const files = new Map([[PATH, FILE]])
  const calls = world(on, { files, prompt: 't' })
  const ui = await start($)
  await ui.press({ key: 'add' })
  await ui.input({ key: await field(ui, 'label'), text: '新しい', kind: 'change' })
  for (const broken of ['unwritable', 'unreadable'] as const) {
    calls[broken].add(PATH)
    await ui.press({ key: 'form:save' })
    expect([broken, (await ui.find({ type: 'Text', text: /保存できませんでした/ }))?.text]).toEqual([broken, cannotSave])
    expect([(await ui.find({ type: 'Input', key: await field(ui, 'label') }))?.props.value, calls.written]).toEqual(['新しい', []])
    calls[broken].delete(PATH)
  }
  await ui.press({ key: 'form:save' })
  expect([calls.written, labels(files).at(-1)]).toEqual([[PATH], '/新しい'])
  await ui.unmount()
})

test('書き込めないときの「前へ」「後ろへ」「削除」は、登録欄に通知して登録欄を開いたままにする', async ($, on) => {
  const files = new Map([[PATH, FILE]])
  const calls = world(on, { files })
  const ui = await start($)
  await ui.press({ key: 'edit' })
  await ui.press({ key: 'item:挨拶' })
  calls.unwritable.add(PATH)
  for (const key of ['form:up', 'form:down']) {
    await ui.press({ key })
    expect([key, (await ui.find({ type: 'Text', text: /保存できませんでした/ }))?.text]).toEqual([key, cannotSave])
  }
  await ui.press({ key: 'form:delete' })
  await ui.press({ key: 'form:delete' })
  expect([(await ui.find({ type: 'Text', text: /保存できませんでした/ }))?.text, !!(await ui.find({ key: 'form:save' })), files.get(PATH)]).toEqual([cannotSave, true, FILE])
  await ui.unmount()
})

test('登録欄の保存で書き込めた後の読み直しに失敗すると、登録欄を閉じ、band にファイルを読めないと出す', async ($, on) => {
  const files = new Map([[PATH, FILE]])
  const calls = world(on, { files, prompt: 't' })
  const ui = await start($)
  await ui.press({ key: 'add' })
  calls.afterWrite = () => calls.unreadable.add(PATH)
  await ui.press({ key: 'form:save' })
  expect([labels(files).at(-1), await ui.find({ type: 'Text', text: /保存できませんでした/ }), (await ui.find({ type: 'Text', text: /を読めません/ }))?.text]).toEqual(['/t', undefined, cannotRead])
  calls.unreadable.delete(PATH)
  await calls.clock.advance(2000)
  expect([!!(await ui.find({ type: 'Button', key: 'item:t' })), await ui.find({ type: 'Input', key: await field(ui, 'label') })]).toEqual([true, undefined])
  await ui.unmount()
})

test('起動時に読めないファイルは、バーの代わりに理由を出し、読めるようになると mtime が同じでも次のポーリングでバーが戻る', async ($, on) => {
  const calls = world(on, { files: new Map([[PATH, FILE]]) })
  calls.unreadable.add(PATH)
  const ui = await start($)
  expect([(await ui.find({ type: 'Text', text: /を読めません/ }))?.text, await ui.find({ type: 'Button', key: 'add' })]).toEqual([cannotRead, undefined])
  calls.unreadable.delete(PATH)
  await calls.clock.advance(2000)
  expect([!!(await ui.find({ type: 'Button', key: 'item:挨拶' })), await ui.find({ type: 'Text', text: /を読めません/ })]).toEqual([true, undefined])
  await ui.unmount()
})

test('置き換えられたか、フォルダの権限で stat もできなくなったファイルは、バーを消して読めないと出し、読めると戻す', async ($, on) => {
  const calls = world(on, { files: new Map([[PATH, FILE]]) })
  const ui = await start($)
  for (const how of ['touch', 'unstattable'] as const) {
    calls.unreadable.add(PATH)
    if (how === 'touch') calls.touch()
    else calls.unstattable.add(PATH)
    await calls.clock.advance(2000)
    expect([how, !!(await ui.find({ type: 'Text', text: /を読めません/ })), await ui.find({ type: 'Button', key: 'item:挨拶' })]).toEqual([how, true, undefined])
    calls.unreadable.delete(PATH)
    calls.unstattable.delete(PATH)
    await calls.clock.advance(2000)
    expect([how, !!(await ui.find({ type: 'Button', key: 'item:挨拶' }))]).toEqual([how, true])
  }
  await ui.unmount()
})

test('＋は入力欄の書きかけを、入れたラベルと選んだフォルダで登録する', async ($, on) => {
  const files = new Map([[PATH, FILE]])
  const calls = world(on, { files, prompt: 'Summarize the diff\nin three lines' })
  const ui = await start($)
  await ui.press({ key: 'add' })
  const labelField = await ui.find({ type: 'Input', key: await field(ui, 'label') })
  expect([labelField?.props.value, labelField?.props.placeholder]).toEqual(['', 'Summarize the diff'])
  await ui.input({ key: await field(ui, 'label'), text: '要約', kind: 'change' })
  await ui.press({ key: 'form:folder:PR' })
  expect((await ui.find({ type: 'Button', key: 'form:folder:PR' }))?.text).toBe('● PR')
  await ui.press({ key: 'form:save' })
  expect(calls.written).toEqual([PATH])
  expect(files.get(PATH)).toContain('Summarize the diff\nin three lines')
  expect(await ui.find({ type: 'Input', key: await field(ui, 'label') })).toBe(undefined)
  await ui.press({ key: 'folder:PR' })
  expect(await ui.find({ type: 'Button', key: 'open:PR:要約' })).not.toBe(undefined)
  await ui.unmount()
})

test('入力欄が空のとき＋は本文の空の登録欄を開き、空のままでは保存せず、書いた本文をラベルの候補にする', async ($, on) => {
  const files = new Map([[PATH, FILE]])
  const calls = world(on, { files })
  const ui = await start($)
  await ui.press({ key: 'add' })
  expect((await ui.find({ type: 'Input', key: await field(ui, 'body') }))?.props.value).toBe('')
  await ui.press({ key: 'form:save' })
  expect(await ui.find({ type: 'Text', text: 'ラベルが空です。本文が空です' })).not.toBe(undefined)
  expect(calls.written).toEqual([])
  await ui.input({ key: await field(ui, 'body'), text: 'write the notes', kind: 'change' })
  expect((await ui.find({ type: 'Input', key: await field(ui, 'label') }))?.props.placeholder).toBe('write the notes')
  await ui.press({ key: 'form:save' })
  expect(files.get(PATH)).toContain('label = "write the notes"')
  await ui.unmount()
})

test('＋で同じラベルがもうあるときは、理由を出して登録欄を開いたままにする', async ($, on) => {
  const calls = world(on, { files: new Map([[PATH, FILE]]), prompt: 'x' })
  const ui = await start($)
  await ui.press({ key: 'add' })
  await ui.input({ key: await field(ui, 'label'), text: '挨拶', kind: 'change' })
  await ui.press({ key: 'form:save' })
  expect((await ui.find({ type: 'Text', text: /もうあります/ }))?.text).toBe('バーの「挨拶」はもうあります')
  expect(await ui.find({ type: 'Input', key: await field(ui, 'label') })).not.toBe(undefined)
  expect(calls.written).toEqual([])
  await ui.unmount()
})

test('＋で、バーやフォルダの先頭のブックマークと同じ場所・同じラベルを足そうとしても、2 番目以降と同じ「もうあります」の文で拒否する', async ($, on) => {
  const files = new Map([[PATH, FILE]])
  const calls = world(on, { files, prompt: 'x' })
  const ui = await start($)
  const refusal = async (label: string) => {
    await ui.input({ key: await field(ui, 'label'), text: label, kind: 'change' })
    await ui.press({ key: 'form:save' })
    return (await ui.find({ type: 'Text', text: /もうあります/ }))?.text
  }
  await ui.press({ key: 'add' })
  expect(await refusal('コードレビュー')).toBe('バーの「コードレビュー」はもうあります')
  await ui.press({ key: 'form:folder:PR' })
  const second = await refusal('issue 要約')
  const first = await refusal('テストを回す')
  expect([second?.includes('「issue 要約」'), first]).toEqual([true, second?.replace('issue 要約', 'テストを回す')])
  expect([!!(await ui.find({ type: 'Input', key: await field(ui, 'label') })), calls.written, files.get(PATH)]).toEqual([true, [], FILE])
  await ui.unmount()
})

test('データファイルで folder の型が違う項目（folder = 1）は、エラーとして通知し、押せるボタンとしては並べない', async ($, on) => {
  const odd = `${FILE}\n[[bookmark]]\nlabel = "数のフォルダ"\nfolder = 1\nsend = "s"\n`
  world(on, { files: new Map([[PATH, odd]]) })
  const ui = await start($)
  const shown = (await ui.find({ type: 'Text', text: /エラーがあります/ }))?.text ?? ''
  const buttons = (await ui.findAll({ type: 'Button' })).map(b => b.key)
  expect([shown.includes(PATH), /folder|フォルダ/.test(shown), buttons.filter(k => k?.includes('数のフォルダ') || k === 'folder:1')]).toEqual([true, true, []])
  await ui.unmount()
})

test('＋は新しいフォルダを作ってブックマークを入れられる', async ($, on) => {
  const files = new Map([[PATH, FILE]])
  world(on, { files, prompt: 'deploy it' })
  const ui = await start($)
  await ui.press({ key: 'add' })
  expect((await ui.find({ type: 'Input', key: await field(ui, 'body') }))?.props.value).toBe('deploy it')
  expect(await ui.find({ type: 'Input', key: await field(ui, 'newfolder') })).toBe(undefined)
  await ui.press({ key: 'form:newfolder' })
  await ui.input({ key: await field(ui, 'newfolder'), text: 'リリース', kind: 'change' })
  await ui.press({ key: 'form:save' })
  expect(files.get(PATH)).toContain('folder = "リリース"')
  expect(await ui.find({ type: 'Button', key: 'folder:リリース' })).not.toBe(undefined)
  await ui.unmount()
})

test('＋の登録欄は "+new" という名のフォルダを「新しいフォルダ」と、フォルダ無しを「バーに直接」と分けて扱う', async ($, on) => {
  const files = new Map([[PATH, '[[bookmark]]\nlabel = "a"\nfolder = "+new"\nsend = "s"\n']])
  world(on, { files, prompt: 'deploy it' })
  const ui = await start($)
  await ui.press({ key: 'add' })
  await ui.press({ key: 'form:folder:+new' })
  expect([(await ui.find({ type: 'Button', key: 'form:folder:+new' }))?.text, (await ui.find({ type: 'Button', key: 'form:newfolder' }))?.text, (await ui.find({ type: 'Button', key: 'form:bar' }))?.text]).toEqual(['● +new', '新しいフォルダ', 'バーに直接'])
  await ui.press({ key: 'form:newfolder' })
  expect([(await ui.find({ type: 'Button', key: 'form:folder:+new' }))?.text, !!(await ui.find({ type: 'Input', key: await field(ui, 'newfolder') }))]).toEqual(['+new', true])
  await ui.press({ key: 'form:bar' })
  await ui.press({ key: 'form:save' })
  expect(labels(files)).toEqual(['+new/a', '/deploy it'])
  await ui.unmount()
})

test('＋は新しいフォルダの名前が空白だけか "/" を含むと拒否し、登録欄を開いたままにする', async ($, on) => {
  const files = new Map([[PATH, FILE]])
  const calls = world(on, { files, prompt: 'deploy it' })
  const ui = await start($)
  await ui.press({ key: 'add' })
  await ui.press({ key: 'form:newfolder' })
  await ui.input({ key: await field(ui, 'newfolder'), text: '  ', kind: 'change' })
  await ui.press({ key: 'form:save' })
  expect(await ui.find({ type: 'Text', text: 'フォルダ名を入れてください' })).not.toBe(undefined)
  await ui.input({ key: await field(ui, 'newfolder'), text: 'a/b', kind: 'change' })
  await ui.press({ key: 'form:save' })
  expect(await ui.find({ type: 'Text', text: 'フォルダ名に / は使えません' })).not.toBe(undefined)
  expect([calls.written, files.get(PATH)]).toEqual([[], FILE])
  await ui.unmount()
})

test('＋は本文もラベルも空白だけのとき、ファイルと同じに両方を空として拒否する', async ($, on) => {
  const files = new Map([[PATH, FILE]])
  const calls = world(on, { files, prompt: ' \n ' })
  const ui = await start($)
  await ui.press({ key: 'add' })
  await ui.input({ key: await field(ui, 'body'), text: ' \n\t', kind: 'change' })
  await ui.input({ key: await field(ui, 'label'), text: '\u3000', kind: 'change' })
  await ui.press({ key: 'form:save' })
  expect(await ui.find({ type: 'Text', text: 'ラベルが空です。本文が空です' })).not.toBe(undefined)
  expect(calls.written).toEqual([])
  await ui.unmount()
})

test('＋でラベルを空のまま保存すると、本文の先頭から作った候補をラベルにする', async ($, on) => {
  const files = new Map([[PATH, FILE]])
  world(on, { files, prompt: 'Write the weekly report for the team' })
  const ui = await start($)
  await ui.press({ key: 'add' })
  await ui.press({ key: 'form:save' })
  expect(files.get(PATH)).toContain('label = "Write the weekly rep"')
  await ui.unmount()
})

test('＋はラベルの両端の空白と、本文の末尾の改行を落として保存する', async ($, on) => {
  const files = new Map([[PATH, FILE]])
  world(on, { files, prompt: 'line1\nline2\r\n\n' })
  const ui = await start($)
  await ui.press({ key: 'add' })
  await ui.input({ key: await field(ui, 'label'), text: '\u3000二行 ', kind: 'change' })
  await ui.press({ key: 'form:save' })
  expect(decode(files.get(PATH)!).bookmarks.at(-1)).toEqual({ label: '二行', send: 'line1\nline2' })
  await ui.unmount()
})

test('穴埋め欄のために入力欄を空にできないときは、理由を出し、穴埋め欄を開かず、何も退避しない', async ($, on) => {
  const calls = world(on, { files: new Map([[PATH, FILE], ...WORKTREE]), prompt: 'notes', fillRefused: true })
  const ui = await start($)
  await ui.press({ key: 'folder:PR' })
  await ui.press({ key: 'open:PR:issue 要約' })
  expect([calls.box, calls.panes]).toEqual(['notes', []])
  expect(await ui.find({ type: 'Text', text: /入力欄に入れられませんでした/ })).not.toBe(undefined)
  await ui.press({ key: 'notice:close' })
  expect(await ui.find({ type: 'Text', text: /入力欄に入れられませんでした/ })).toBe(undefined)
  await ui.unmount()
})

test('穴埋め欄のために入力欄を空にできなくても、開いたフォルダは閉じる', async ($, on) => {
  world(on, { files: new Map([[PATH, FILE], ...WORKTREE]), prompt: 'notes', fillRefused: true })
  const ui = await start($)
  await ui.press({ key: 'folder:PR' })
  await ui.press({ key: 'open:PR:issue 要約' })
  expect(await ui.find({ type: 'Button', key: 'open:PR:issue 要約' })).toBe(undefined)
  await ui.unmount()
})

test('branchPattern が通らず入力欄も空にできないときは、入力欄の拒否のほうを通知する', { options: { branchPattern: '(' } }, async ($, on) => {
  world(on, { files: new Map([[PATH, FILE], ...WORKTREE]), prompt: 'notes', fillRefused: true })
  const ui = await start($)
  await ui.press({ key: 'folder:PR' })
  await ui.press({ key: 'open:PR:issue 要約' })
  expect([!!(await ui.find({ type: 'Text', text: /入力欄に入れられませんでした/ })), await ui.find({ type: 'Text', text: /正規表現.*正しくない/ })]).toEqual([true, undefined])
  await ui.unmount()
})

test('空白だけの入力欄は穴埋め欄を開くときに空にし、閉じても戻さない', async ($, on) => {
  const calls = world(on, { files: new Map([[PATH, FILE], ...WORKTREE]), prompt: ' \n ' })
  const ui = await start($)
  await ui.press({ key: 'folder:PR' })
  await ui.press({ key: 'open:PR:issue 要約' })
  expect([calls.box, calls.panes]).toEqual(['', ['open:placeholders']])
  const pane = await placeholdersPane($)
  await pane.press({ key: 'placeholder:cancel' })
  expect([calls.box, calls.fill, calls.panes]).toEqual(['', [''], ['open:placeholders', 'close:placeholders']])
  await pane.unmount()
  await ui.unmount()
})

function typedNotes(calls: World): void {
  calls.box = 'notes'
  calls.cursor = 2
}

async function pressWithPlaceholders(ui: Awaited<ReturnType<typeof start>>): Promise<void> {
  await ui.press({ key: 'folder:PR' })
  await ui.press({ key: 'open:PR:issue 要約' })
}

const paneButtons = async (pane: Awaited<ReturnType<typeof placeholdersPane>>) => (await pane.findAll({ type: 'Button' })).map(b => b.text)

test('足す設定で書きかけがあるとき、穴埋め欄は開いている間書きかけを退避し、Enter か「足す」で埋めた文を後ろに付けて戻し、何も送らない', { options: FROM_BRANCH }, async ($, on) => {
  const calls = world(on, { files: new Map([[PATH, FILE], ...WORKTREE]) })
  const ui = await start($)
  typedNotes(calls)
  await pressWithPlaceholders(ui)
  expect([calls.box, calls.panes]).toEqual(['', ['open:placeholders']])
  const pane = await placeholdersPane($)
  expect([await paneButtons(pane), (await placeholderField(pane))?.props.submitLabel]).toEqual([['足す', 'やめる'], '足す'])
  await pane.input({ key: (await placeholderField(pane))!.key!, text: '321' })
  expect([calls.box, calls.cursor, calls.command, calls.submit, calls.panes]).toEqual(['notes /summarize 321', 20, [], [], ['open:placeholders', 'close:placeholders']])
  typedNotes(calls)
  await pressWithPlaceholders(ui)
  await pane.press({ key: 'placeholder:box' })
  expect(calls.box).toBe('notes /summarize 321')
  await pane.unmount()
  await ui.unmount()
})

test('穴埋め欄の「やめる」は、退避した書きかけを元のカーソルの位置ごと戻す', async ($, on) => {
  const calls = world(on, { files: new Map([[PATH, FILE], ...WORKTREE]) })
  const ui = await start($)
  typedNotes(calls)
  await pressWithPlaceholders(ui)
  const pane = await placeholdersPane($)
  await pane.press({ key: 'placeholder:cancel' })
  expect([calls.box, calls.cursor, calls.command, calls.panes]).toEqual(['notes', 2, [], ['open:placeholders', 'close:placeholders']])
  await pane.unmount()
  await ui.unmount()
})

test('送る設定で書きかけがあるとき、穴埋め欄の「送る」は埋めた文だけを送って書きかけを戻し、「やめる」は戻し、「足す」は後ろに足す', { options: { typedText: 'send', ...FROM_BRANCH } }, async ($, on) => {
  const calls = world(on, { files: new Map([[PATH, FILE], ...WORKTREE]) })
  const ui = await start($)
  typedNotes(calls)
  await pressWithPlaceholders(ui)
  const pane = await placeholdersPane($)
  expect([await paneButtons(pane), (await placeholderField(pane))?.props.submitLabel]).toEqual([['送る', '足す', 'やめる'], '送る'])
  const key = (await placeholderField(pane))!.key!
  await pane.input({ key, text: '', kind: 'change' })
  await pane.input({ key, text: '' })
  expect([calls.command, (await pane.find({ type: 'Text', text: /空の欄/ }))?.text]).toEqual([[], expect.stringMatching(/^空の欄（「issue」）があるので送りません。.*「足す」/)])
  await pane.input({ key, text: '321', kind: 'change' })
  await pane.press({ key: 'placeholder:send' })
  expect([calls.command, calls.box, calls.cursor]).toEqual([['/summarize 321'], 'notes', 2])
  await pressWithPlaceholders(ui)
  await pane.press({ key: 'placeholder:cancel' })
  expect([calls.command, calls.box, calls.cursor]).toEqual([['/summarize 321'], 'notes', 2])
  await pressWithPlaceholders(ui)
  await pane.press({ key: 'placeholder:box' })
  expect([calls.command, calls.box]).toEqual([['/summarize 321'], 'notes /summarize 321'])
  await pane.unmount()
  await ui.unmount()
})

test('穴埋め欄を開いている間に入力欄に打った文は、戻す書きかけの前に残る', async ($, on) => {
  const calls = world(on, { files: new Map([[PATH, FILE], ...WORKTREE]) })
  const ui = await start($)
  typedNotes(calls)
  await pressWithPlaceholders(ui)
  const pane = await placeholdersPane($)
  calls.box = 'zz'
  await pane.press({ key: 'placeholder:cancel' })
  expect([calls.box, calls.cursor]).toEqual(['zz notes', 5])
  await pane.unmount()
  await ui.unmount()
})

test('穴埋め欄を開いたままバーのボタンを押すと、先に書きかけを戻し、戻した後の入力欄に対して動く', async ($, on) => {
  const calls = world(on, { files: new Map([[PATH, FILE], ...WORKTREE]) })
  const ui = await start($)
  typedNotes(calls)
  await pressWithPlaceholders(ui)
  await ui.press({ key: 'item:挨拶' })
  expect([calls.box, calls.submit, calls.panes]).toEqual(['notes hello', [], ['open:placeholders', 'close:placeholders']])
  typedNotes(calls)
  await pressWithPlaceholders(ui)
  await pressWithPlaceholders(ui)
  expect([calls.box, calls.panes.slice(2)]).toEqual(['', ['open:placeholders', 'close:placeholders', 'open:placeholders']])
  const pane = await placeholdersPane($)
  await pane.press({ key: 'placeholder:cancel' })
  expect(calls.box).toBe('notes')
  await pane.unmount()
  await ui.unmount()
})

test('フォルダや編集など band のどのボタンも、動く前に穴埋め欄が退避した書きかけを戻す', async ($, on) => {
  const calls = world(on, { files: new Map([[PATH, FILE], ...WORKTREE]) })
  const ui = await start($)
  for (const key of ['folder:PR', 'edit']) {
    typedNotes(calls)
    await pressWithPlaceholders(ui)
    await ui.press({ key })
    expect([key, calls.box, calls.panes.at(-1)]).toEqual([key, 'notes', 'close:placeholders'])
    // 押す前に戻す（フォルダを閉じ、編集モードを抜ける）。
    await ui.press({ key })
  }
  await ui.unmount()
})

test('登録欄の上で開いた穴埋め欄が退避したものは、登録欄のボタンを押すと戻る', async ($, on) => {
  const calls = world(on, hasPlaceholders('/x {issue}', 'feature/1-x'))
  const ui = await start($)
  await ui.press({ key: 'add' })
  typedNotes(calls)
  await ui.press({ key: 'item:プレースホルダ' })
  expect([calls.box, calls.panes, !!(await ui.find({ key: 'form:save' }))]).toEqual(['', ['open:placeholders'], true])
  await ui.press({ key: 'form:cancel' })
  expect([calls.box, calls.panes.at(-1), await ui.find({ key: 'form:save' })]).toEqual(['notes', 'close:placeholders', undefined])
  await ui.unmount()
})

test('band の通知の「閉じる」と退避した文の行の「閉じる」も、穴埋め欄が退避した書きかけを戻す', { options: { branchPattern: '(' } }, async ($, on) => {
  const calls = world(on, { files: new Map([[PATH, FILE], ...WORKTREE]) })
  const ui = await start($)
  typedNotes(calls)
  await pressWithPlaceholders(ui)
  expect(!!(await ui.find({ key: 'notice' }))).toBe(true)
  await ui.press({ key: 'notice:close' })
  expect([calls.box, calls.panes.at(-1)]).toEqual(['notes', 'close:placeholders'])
  typedNotes(calls)
  await pressWithPlaceholders(ui)
  const pane = await placeholdersPane($)
  calls.refusing = true
  await pane.press({ key: 'placeholder:cancel' })
  calls.refusing = false
  typedNotes(calls)
  await pressWithPlaceholders(ui)
  await ui.press({ key: 'held:close:1' })
  expect([calls.box, calls.panes.at(-1), await heldTexts(ui)]).toEqual(['notes', 'close:placeholders', []])
  await pane.unmount()
  await ui.unmount()
})

test('穴埋め欄を開いたままの＋は、退避した書きかけを戻して登録欄の本文にし、入力欄が戻すのを拒否すれば退避した文の行に残す', async ($, on) => {
  const calls = world(on, { files: new Map([[PATH, FILE], ...WORKTREE]) })
  const ui = await start($)
  typedNotes(calls)
  await pressWithPlaceholders(ui)
  await ui.press({ key: 'add' })
  expect([calls.box, (await ui.find({ type: 'Input', key: await field(ui, 'body') }))?.props.value]).toEqual(['notes', 'notes'])
  await ui.press({ key: 'form:cancel' })
  calls.box = 'draft'
  await pressWithPlaceholders(ui)
  calls.refusing = true
  await ui.press({ key: 'add' })
  expect([calls.box, (await ui.find({ type: 'Input', key: await field(ui, 'body') }))?.props.value, await heldTexts(ui)]).toEqual(['', 'draft', ['入力欄に入れられませんでした: draft']])
  await ui.unmount()
})

test('入力欄に貼り付けた文か画像の表記があるとき、プレースホルダのあるボタンは何も退避せず、穴埋め欄を開かずに薄く通知する', async ($, on) => {
  const calls = world(on, { files: new Map([[PATH, FILE], ...WORKTREE]) })
  const ui = await start($)
  await ui.press({ key: 'folder:PR' })
  for (const marker of ['[Pasted text #1 +30 lines]', '[Image #2]']) {
    calls.box = `look at ${marker}`
    await ui.press({ key: 'open:PR:issue 要約' })
    const hint = await ui.find({ type: 'Text', text: /穴埋め欄を開きません/ })
    expect([hint?.text.includes(marker), hint?.props.dimColor, calls.box, calls.panes, calls.fill]).toEqual([true, true, `look at ${marker}`, [], []])
  }
  await ui.unmount()
})

test('穴埋め欄をフックが弾くと、書きかけと埋めた文を「足す」と同じ形で入力欄に入れる', { options: FROM_BRANCH }, async ($, on) => {
  const calls = world(on, { files: new Map([[PATH, FILE], ...WORKTREE]), paneDenied: true })
  const ui = await start($)
  typedNotes(calls)
  await pressWithPlaceholders(ui)
  expect([calls.box, calls.panes]).toEqual(['notes /summarize 321', ['open:placeholders', 'close:placeholders']])
  await ui.unmount()
})

// 退避した文の行の文はボタンの名前（閉じる）で終わるので、それを落とす。
async function heldTexts(ui: Awaited<ReturnType<typeof start>>): Promise<string[]> {
  return (await ui.findAll({ type: 'Box' })).filter(b => /^held:\d+$/.test(b.key ?? '')).map(b => b.text.replace(/閉じる$/, ''))
}

test('入力欄が戻すのを拒否した書きかけは退避した文の行に 1 つずつ残り、「足す」では埋めた文もその隣に残る', async ($, on) => {
  const calls = world(on, { files: new Map([[PATH, FILE], ...WORKTREE]) })
  const ui = await start($)
  const kept: string[] = []
  for (const [button, more] of [['placeholder:cancel', []], ['placeholder:box', ['入力欄に入れられませんでした: /summarize {issue}']]] as const) {
    calls.refusing = false
    typedNotes(calls)
    await pressWithPlaceholders(ui)
    const pane = await placeholdersPane($)
    calls.refusing = true
    await pane.press({ key: button })
    kept.push('入力欄に入れられませんでした: notes', ...more)
    expect([button, calls.box, await heldTexts(ui), await ui.find({ key: 'notice' })]).toEqual([button, '', kept, undefined])
    expect((await ui.findAll({ type: 'Text' })).filter(t => t.text.startsWith('入力欄に入れられませんでした')).map(t => t.props.color)).toEqual(kept.map(() => 'yellow'))
    await pane.unmount()
  }
  await ui.unmount()
})

test('書きかけを入力欄に入れるのが例外を投げたときは、拒否されたときと同じに退避した文の行にエラーを添えて出す', async ($, on) => {
  const calls = world(on, { files: new Map([[PATH, FILE], ...WORKTREE]) })
  const ui = await start($)
  typedNotes(calls)
  await pressWithPlaceholders(ui)
  const pane = await placeholdersPane($)
  calls.fillThrows = true
  await pane.press({ key: 'placeholder:cancel' })
  expect(await heldTexts(ui)).toEqual([expect.stringMatching(told('入力欄に入れられませんでした', /.+/, ': notes'))])
  await pane.unmount()
  await ui.unmount()
})

test('穴埋め欄の「入力欄へ」を入力欄が拒否したときは、埋めた文を退避した文の行に残す', async ($, on) => {
  const calls = world(on, { files: new Map([[PATH, FILE]]) })
  const ui = await start($)
  await pressWithPlaceholders(ui)
  const pane = await placeholdersPane($)
  await pane.input({ key: (await placeholderField(pane))!.key!, text: '55', kind: 'change' })
  calls.refusing = true
  await pane.press({ key: 'placeholder:box' })
  expect(await heldTexts(ui)).toEqual(['入力欄に入れられませんでした: /summarize 55'])
  await pane.unmount()
  await ui.unmount()
})

test('退避した文の行はほかのボタン、＋、ほかの通知があっても残り、文ごとの「閉じる」で 1 つずつ消える', async ($, on) => {
  const calls = world(on, { files: new Map([[PATH, FILE], ...WORKTREE]) })
  const ui = await start($)
  for (const typed of ['notes', 'more']) {
    calls.refusing = false
    calls.box = typed
    await pressWithPlaceholders(ui)
    const pane = await placeholdersPane($)
    calls.refusing = true
    await pane.press({ key: 'placeholder:cancel' })
    await pane.unmount()
  }
  calls.refusing = false
  const both = ['入力欄に入れられませんでした: notes', '入力欄に入れられませんでした: more']
  await ui.press({ key: 'item:挨拶' })
  expect([calls.submit, await heldTexts(ui)]).toEqual([['hello'], both])
  calls.box = 'see [Pasted text #1 +3 lines]'
  await ui.press({ key: 'add' })
  expect([!!(await ui.find({ type: 'Text', text: /貼り付けた文は/ })), await heldTexts(ui)]).toEqual([true, both])
  calls.box = ''
  await ui.press({ key: 'add' })
  expect([!!(await ui.find({ key: 'form:save' })), await heldTexts(ui)]).toEqual([true, both])
  await ui.press({ key: 'held:close:1' })
  expect(await heldTexts(ui)).toEqual([both[1]])
  await ui.press({ key: 'held:close:2' })
  expect([await heldTexts(ui), await ui.find({ key: 'held' })]).toEqual([[], undefined])
  await ui.unmount()
})

test('ファイルを読めないときも、退避した文の行を出す', async ($, on) => {
  const calls = world(on, { files: new Map([[PATH, FILE], ...WORKTREE]) })
  const ui = await start($)
  typedNotes(calls)
  await pressWithPlaceholders(ui)
  const pane = await placeholdersPane($)
  calls.refusing = true
  await pane.press({ key: 'placeholder:cancel' })
  calls.unreadable.add(PATH)
  calls.touch()
  await calls.clock.advance(2000)
  expect([!!(await ui.find({ type: 'Text', text: /を読めません/ })), await heldTexts(ui)]).toEqual([true, ['入力欄に入れられませんでした: notes']])
  await pane.unmount()
  await ui.unmount()
})

test('穴埋め欄を閉じるのをフックが弾いても、退避した書きかけは戻す', async ($, on) => {
  const calls = world(on, { files: new Map([[PATH, FILE], ...WORKTREE]), closeDenied: true })
  const ui = await start($)
  typedNotes(calls)
  await pressWithPlaceholders(ui)
  const pane = await placeholdersPane($)
  await pane.press({ key: 'placeholder:cancel' })
  expect([calls.box, calls.cursor, calls.panes, await heldTexts(ui)]).toEqual(['notes', 2, ['open:placeholders', 'close:placeholders'], []])
  expect(await pane.find({ type: 'Text', text: /閉じてかまいません/ })).not.toBe(undefined)
  await pane.unmount()
  await ui.unmount()
})

test('貼り付けた文か画像の表記のある入力欄での＋は、薄く通知して登録欄を開かない', async ($, on) => {
  const calls = world(on, { files: new Map([[PATH, FILE]]) })
  const ui = await start($)
  for (const marker of ['[Pasted text #1 +30 lines]', '[Image #2]']) {
    calls.box = `look at ${marker} please`
    await ui.press({ key: 'add' })
    const hint = await ui.find({ type: 'Text', text: /貼り付けた文は/ })
    expect([hint?.text.includes(marker), hint?.props.dimColor, hint?.props.color]).toEqual([true, true, undefined])
    expect(await ui.find({ type: 'Input', key: await field(ui, 'label') })).toBe(undefined)
    await ui.press({ key: 'notice:close' })
  }
  expect(calls.written).toEqual([])
  await ui.unmount()
})

test('編集モードでは押した項目を登録欄に開き、フォルダは開け閉めでき、「やめる」で編集モードを抜ける', async ($, on) => {
  const calls = world(on, { files: new Map([[PATH, FILE]]) })
  const ui = await start($)
  await ui.press({ key: 'edit' })
  expect(await ui.find({ type: 'Text', text: /編集中/ })).not.toBe(undefined)
  expect((await ui.find({ type: 'Button', key: 'item:挨拶' }))?.props.dimColor).toBe(true)
  await ui.press({ key: 'folder:PR' })
  expect((await ui.find({ type: 'Button', key: 'open:PR:テストを回す' }))?.props.dimColor).toBe(true)
  await ui.press({ key: 'folder:PR' })
  expect(await ui.find({ type: 'Button', key: 'open:PR:テストを回す' })).toBe(undefined)
  expect(await ui.find({ type: 'Text', text: /編集中/ })).not.toBe(undefined)
  await ui.press({ key: 'folder:PR' })
  await ui.press({ key: 'open:PR:テストを回す' })
  expect(calls.submit).toEqual([])
  expect((await ui.find({ type: 'Input', key: await field(ui, 'body') }))?.props.value).toBe('run unit tests')
  expect((await ui.find({ type: 'Input', key: await field(ui, 'label') }))?.props.value).toBe('テストを回す')
  expect((await ui.find({ type: 'Button', key: 'form:folder:PR' }))?.text).toBe('● PR')
  await ui.press({ key: 'form:cancel' })
  expect(await ui.find({ type: 'Input', key: await field(ui, 'body') })).toBe(undefined)
  expect(await ui.find({ type: 'Text', text: /編集中/ })).toBe(undefined)
  expect((await ui.find({ type: 'Button', key: 'item:挨拶' }))?.props.dimColor).toBe(false)
  await ui.press({ key: 'edit' })
  await ui.press({ key: 'edit:cancel' })
  expect(await ui.find({ type: 'Text', text: /編集中/ })).toBe(undefined)
  await ui.unmount()
})

test('編集モードの保存はラベル・本文・フォルダを書き換えてモードを抜ける', async ($, on) => {
  const files = new Map([[PATH, FILE]])
  world(on, { files })
  const ui = await start($)
  await ui.press({ key: 'edit' })
  await ui.press({ key: 'item:挨拶' })
  await ui.input({ key: await field(ui, 'label'), text: 'あいさつ', kind: 'change' })
  await ui.input({ key: await field(ui, 'body'), text: 'hello\nworld', kind: 'change' })
  await ui.press({ key: 'form:folder:PR' })
  await ui.press({ key: 'form:save' })
  expect(labels(files)).toEqual(['/コードレビュー', 'PR/テストを回す', 'PR/issue 要約', 'PR/あいさつ'])
  expect(decode(files.get(PATH)!).bookmarks[3]?.send).toBe('hello\nworld')
  expect(await ui.find({ type: 'Input', key: await field(ui, 'body') })).toBe(undefined)
  expect(await ui.find({ type: 'Text', text: /編集中/ })).toBe(undefined)
  await ui.unmount()
})

test('編集モードの「前へ」と「後ろへ」はすぐにファイルを書き、入れかけの値のまま登録欄を開いておく', async ($, on) => {
  const files = new Map([[PATH, FILE]])
  world(on, { files })
  const ui = await start($)
  await ui.press({ key: 'edit' })
  await ui.press({ key: 'item:挨拶' })
  await ui.input({ key: await field(ui, 'label'), text: '途中', kind: 'change' })
  await ui.press({ key: 'form:up' })
  expect(labels(files)).toEqual(['/挨拶', '/コードレビュー', 'PR/テストを回す', 'PR/issue 要約'])
  expect((await ui.find({ type: 'Input', key: await field(ui, 'label') }))?.props.value).toBe('途中')
  await ui.press({ key: 'form:up' })
  expect((await ui.find({ type: 'Text', text: /これより前には動かせません/ }))).not.toBe(undefined)
  await ui.press({ key: 'form:down' })
  await ui.press({ key: 'form:down' })
  expect(labels(files)).toEqual(['/コードレビュー', 'PR/テストを回す', 'PR/issue 要約', '/挨拶'])
  await ui.press({ key: 'form:cancel' })
  expect(labels(files)).toContain('/挨拶')
  await ui.unmount()
})

test('編集モードの「削除」は 2 度目に押すと消し、編集モードを抜ける', async ($, on) => {
  const files = new Map([[PATH, FILE]])
  const calls = world(on, { files })
  const ui = await start($)
  await ui.press({ key: 'edit' })
  await ui.press({ key: 'folder:PR' })
  await ui.press({ key: 'open:PR:issue 要約' })
  expect((await ui.find({ type: 'Text', text: /押すと穴埋め欄が出ます/ }))?.text).toMatch(/^本文に \{issue\} があるので、ボタンを押すと穴埋め欄が出ます/)
  await ui.press({ key: 'form:delete' })
  expect((await ui.find({ type: 'Button', key: 'form:delete' }))?.text).toBe('もう一度押すと削除')
  expect(calls.written).toEqual([])
  await ui.press({ key: 'form:delete' })
  expect(labels(files)).toEqual(['/コードレビュー', '/挨拶', 'PR/テストを回す'])
  expect(await ui.find({ type: 'Text', text: /編集中/ })).toBe(undefined)
  await ui.unmount()
})

test('登録欄を開いている間に押したフォルダはボタンだけが開いた形になり、登録欄をやめるか保存して閉じると中身が出る', async ($, on) => {
  world(on, { files: new Map([[PATH, FILE]]) })
  const ui = await start($)
  const mark = async () => (await ui.find({ type: 'Button', key: 'folder:PR' }))?.text
  const row = async () => (await ui.find({ type: 'Button', key: 'open:PR:テストを回す' })) !== undefined
  await ui.press({ key: 'add' })
  expect(await mark()).toBe('📁 PR ▾')
  await ui.press({ key: 'folder:PR' })
  expect([await mark(), await row()]).toEqual(['📂 PR ▴', false])
  await ui.press({ key: 'form:cancel' })
  expect([await mark(), await row()]).toEqual(['📂 PR ▴', true])
  await ui.press({ key: 'folder:PR' })
  await ui.press({ key: 'edit' })
  await ui.press({ key: 'item:挨拶' })
  await ui.press({ key: 'folder:PR' })
  expect([await mark(), await row()]).toEqual(['📂 PR ▴', false])
  await ui.press({ key: 'form:save' })
  expect([await mark(), await row(), (await ui.find({ type: 'Text', text: /編集中/ })) !== undefined]).toEqual(['📂 PR ▴', true, false])
  await ui.unmount()
})

test('＋の登録欄を開いたまま編集を押すと、項目を薄くして登録欄を残し（編集中の行は出ない）、項目を押すと送らずに登録欄に開く', async ($, on) => {
  const w = world(on, { files: new Map([[PATH, FILE]]) })
  const ui = await start($)
  const dim = async () => (await ui.find({ type: 'Button', key: 'item:挨拶' }))?.props.dimColor
  await ui.press({ key: 'add' })
  expect(await dim()).toBe(false)
  await ui.press({ key: 'edit' })
  const form = (await ui.find({ type: 'Input', key: await field(ui, 'body') })) !== undefined
  expect([await dim(), form, (await ui.find({ type: 'Text', text: /編集中/ })) !== undefined]).toEqual([true, true, false])
  await ui.press({ key: 'item:挨拶' })
  expect([(await ui.find({ type: 'Input', key: await field(ui, 'label') }))?.props.value, w.submit]).toEqual(['挨拶', []])
  await ui.unmount()
})

test('＋の登録欄を開いたまま編集を 2 回押すと、登録欄を閉じて編集モードを抜ける', async ($, on) => {
  world(on, { files: new Map([[PATH, FILE]]) })
  const ui = await start($)
  await ui.press({ key: 'add' })
  await ui.press({ key: 'edit' })
  await ui.press({ key: 'edit' })
  const form = (await ui.find({ type: 'Input', key: await field(ui, 'body') })) !== undefined
  const dim = (await ui.find({ type: 'Button', key: 'item:挨拶' }))?.props.dimColor
  expect([form, (await ui.find({ type: 'Text', text: /編集中/ })) !== undefined, dim]).toEqual([false, false, false])
  await ui.unmount()
})

test('＋の登録欄を開いたままブックマークを押すと送り、登録欄は開いたまま', async ($, on) => {
  const w = world(on, { files: new Map([[PATH, FILE]]) })
  const ui = await start($)
  await ui.press({ key: 'add' })
  await ui.press({ key: 'item:挨拶' })
  expect([w.submit, (await ui.find({ type: 'Input', key: await field(ui, 'body') })) !== undefined]).toEqual([['hello'], true])
  await ui.unmount()
})

test('編集モードで項目を登録欄に開いているときの＋は、編集モードを抜けて空の登録欄を開く', async ($, on) => {
  world(on, { files: new Map([[PATH, FILE]]) })
  const ui = await start($)
  await ui.press({ key: 'edit' })
  await ui.press({ key: 'item:挨拶' })
  await ui.press({ key: 'add' })
  const values = [(await ui.find({ type: 'Input', key: await field(ui, 'body') }))?.props.value, (await ui.find({ type: 'Input', key: await field(ui, 'label') }))?.props.value]
  expect([values, (await ui.find({ type: 'Button', key: 'item:挨拶' }))?.props.dimColor, (await ui.find({ type: 'Button', key: 'form:delete' })) !== undefined]).toEqual([['', ''], false, false])
  await ui.unmount()
})

test('編集モードでフォルダを開いたまま、貼り付けの表記のある入力欄で＋を押すと、登録欄を開かず、フォルダを閉じて編集モードを抜ける', async ($, on) => {
  const w = world(on, { files: new Map([[PATH, FILE]]) })
  const ui = await start($)
  await ui.press({ key: 'edit' })
  await ui.press({ key: 'folder:PR' })
  w.box = 'x [Pasted text #1 +3 lines]'
  await ui.press({ key: 'add' })
  const shown = [
    (await ui.find({ type: 'Text', text: /編集中/ })) !== undefined,
    (await ui.find({ type: 'Button', key: 'open:PR:テストを回す' })) !== undefined,
    (await ui.find({ type: 'Input', key: await field(ui, 'body') })) !== undefined,
  ]
  expect(shown).toEqual([false, false, false])
  await ui.unmount()
})

test('編集モードで編集を押すと、開いていた登録欄も閉じてモードを抜け、フォルダから開いた項目はフォルダを閉じる', async ($, on) => {
  world(on, { files: new Map([[PATH, FILE]]) })
  const ui = await start($)
  await ui.press({ key: 'edit' })
  await ui.press({ key: 'edit' })
  expect((await ui.find({ type: 'Text', text: /編集中/ })) !== undefined).toBe(false)
  await ui.press({ key: 'edit' })
  await ui.press({ key: 'folder:PR' })
  await ui.press({ key: 'open:PR:テストを回す' })
  expect((await ui.find({ type: 'Button', key: 'folder:PR' }))?.text).toBe('📁 PR ▾')
  await ui.press({ key: 'edit' })
  const shown = [
    (await ui.find({ type: 'Input', key: await field(ui, 'body') })) !== undefined,
    (await ui.find({ type: 'Text', text: /編集中/ })) !== undefined,
    (await ui.find({ type: 'Button', key: 'item:挨拶' }))?.props.dimColor,
    (await ui.find({ type: 'Button', key: 'open:PR:テストを回す' })) !== undefined,
  ]
  expect(shown).toEqual([false, false, false, false])
  await ui.unmount()
})

test('登録欄を開いている間の利用者の Enter は、その間に押したフォルダを閉じ、登録欄は残す', async ($, on) => {
  const w = world(on, { files: new Map([[PATH, FILE]]) })
  const ui = await start($)
  await ui.press({ key: 'add' })
  await ui.press({ key: 'folder:PR' })
  await sendBox($, w, 'hi')
  expect([(await ui.find({ type: 'Button', key: 'folder:PR' }))?.text, (await ui.find({ type: 'Input', key: await field(ui, 'body') })) !== undefined]).toEqual(['📁 PR ▾', true])
  await ui.press({ key: 'form:cancel' })
  expect((await ui.find({ type: 'Button', key: 'open:PR:テストを回す' })) !== undefined).toBe(false)
  await ui.unmount()
})

test('登録欄の保存で書いた後、ファイルを読み直している間もバーを出し続ける', async ($, on) => {
  let reads = -1
  let release = () => {}
  const held = new Promise<void>(r => (release = r))
  let reached = () => {}
  const atReread = new Promise<void>(r => (reached = r))
  world(on, {
    files: new Map([[PATH, FILE]]),
    prompt: 't',
    beforeRead: async path => {
      if (path !== PATH || reads < 0) return
      if (++reads === 2) {
        reached()
        await held
      }
    },
  })
  const ui = await start($)
  await ui.press({ key: 'add' })
  reads = 0
  const saving = ui.press({ key: 'form:save' })
  await atReread
  expect(!!(await ui.find({ type: 'Button', key: 'add' }))).toBe(true)
  release()
  await saving
  expect(!!(await ui.find({ type: 'Button', key: 'item:t' }))).toBe(true)
  await ui.unmount()
})

test('名前の両端に空白のあるフォルダの項目は、ラベルだけを変えてもそのフォルダに残る', async ($, on) => {
  const files = new Map([[PATH, '[[bookmark]]\nlabel = "a"\nfolder = " PR "\nsend = "s"\n']])
  world(on, { files })
  const ui = await start($)
  await ui.press({ key: 'folder: PR ' })
  await ui.press({ key: 'edit' })
  await ui.press({ key: 'open: PR :a' })
  await ui.input({ key: await field(ui, 'label'), text: 'a2', kind: 'change' })
  await ui.press({ key: 'form:save' })
  expect(decode(files.get(PATH)!).bookmarks).toEqual([{ label: 'a2', folder: ' PR ', send: 's' }])
  await ui.unmount()
})

test('CLAUDE_CONFIG_DIR があると、ブックマークのファイルを HOME ではなくその下で読み書きする', async ($, on) => {
  const at = '/conf/prompt-bookmarks/bookmarks.toml'
  const calls = world(on, { files: new Map([[at, FILE]]), env: { CLAUDE_CONFIG_DIR: '/conf' }, prompt: 't' })
  const ui = await start($)
  expect(!!(await ui.find({ type: 'Button', key: 'item:挨拶' }))).toBe(true)
  await ui.press({ key: 'add' })
  await ui.press({ key: 'form:save' })
  expect([calls.written, calls.files.has(PATH), decode(calls.files.get(at)!).bookmarks.at(-1)?.label]).toEqual([[at], false, 't'])
  await ui.unmount()
})

test('PROMPT_BOOKMARKS_FILE は CLAUDE_CONFIG_DIR より優先してブックマークのファイルの場所を決める', async ($, on) => {
  const at = '/elsewhere/mine.toml'
  const calls = world(on, { files: new Map([[at, FILE]]), env: { CLAUDE_CONFIG_DIR: '/conf', PROMPT_BOOKMARKS_FILE: at }, prompt: 't' })
  const ui = await start($)
  expect(!!(await ui.find({ type: 'Button', key: 'item:挨拶' }))).toBe(true)
  await ui.press({ key: 'add' })
  await ui.press({ key: 'form:save' })
  expect(calls.written).toEqual([at])
  await ui.unmount()
})

test('ファイルが無いときの＋は、決まりの先頭のコメントを付けてファイルを作る', async ($, on) => {
  const files = new Map<string, string>()
  world(on, { files, prompt: 'hello' })
  const ui = await start($)
  await ui.press({ key: 'add' })
  await ui.press({ key: 'form:save' })
  expect([files.get(PATH)?.startsWith(`${HEADER}\n\n[[bookmark]]`), labels(files)]).toEqual([true, ['/hello']])
  await ui.unmount()
})

test('先頭のコメントの無い手書きのファイルに＋で登録すると、先頭のコメントを付ける', async ($, on) => {
  const files = new Map([[PATH, FILE]])
  world(on, { files, prompt: 'hello' })
  const ui = await start($)
  await ui.press({ key: 'add' })
  await ui.press({ key: 'form:save' })
  expect([files.get(PATH)?.startsWith(`${HEADER}\n\n[[bookmark]]`), labels(files)]).toEqual([true, ['/コードレビュー', '/挨拶', 'PR/テストを回す', 'PR/issue 要約', '/hello']])
  await ui.unmount()
})

test('今の決まりと違う先頭のコメントは、編集モードで項目を保存すると今の決まりに書き直す', async ($, on) => {
  const files = new Map([[PATH, `# prompt-bookmarks のブックマーク。\n# 別の決まり\n${FILE}`]])
  world(on, { files })
  const ui = await start($)
  await ui.press({ key: 'edit' })
  await ui.press({ key: 'item:挨拶' })
  await ui.press({ key: 'form:save' })
  const text = files.get(PATH)!
  expect([text.startsWith(`${HEADER}\n\n[[bookmark]]`), text.includes('別の決まり'), labels(files)]).toEqual([true, false, ['/コードレビュー', '/挨拶', 'PR/テストを回す', 'PR/issue 要約']])
  await ui.unmount()
})

test('数字キーの設定では、開いたフォルダの最初の 9 項目にだけ 1〜9 が付く', { options: { hotkeys: 'digits' } }, async ($, on) => {
  const ten = Array.from({ length: 10 }, (_, i) => `[[bookmark]]\nlabel = "b${i + 1}"\nfolder = "F"\nsend = "s${i + 1}"\n`).join('\n')
  world(on, { files: new Map([[PATH, ten]]) })
  const ui = await start($)
  await ui.press({ key: 'folder:F' })
  const hotkeys = []
  for (let i = 1; i <= 10; i++) hotkeys.push((await ui.find({ type: 'Button', key: `open:F:b${i}` }))?.props.hotkey)
  expect(hotkeys).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9', undefined])
  await ui.unmount()
})

test('利用者が実行したスラッシュコマンドも、Enter と同じに開いたフォルダを閉じる', async ($, on) => {
  const calls = world(on, { files: new Map([[PATH, FILE]]) })
  const ui = await start($)
  await ui.press({ key: 'folder:PR' })
  expect(!!(await ui.find({ type: 'Button', key: 'open:PR:テストを回す' }))).toBe(true)
  await $.command.run({ command: 'compact', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 120 } })
  expect([calls.command, !!(await ui.find({ type: 'Button', key: 'open:PR:テストを回す' }))]).toEqual([['/compact'], false])
  await ui.unmount()
})

test('branchPattern はフラグ無しで当てるので、小文字の正規表現は大文字のブランチ名に当たらず、小文字のブランチ名には当たる', { options: { branchPattern: 'abc-(?<issue>\\d+)' } }, async ($, on) => {
  const calls = world(on, { files: new Map([[PATH, FILE], ['/repo/.git/HEAD', 'ref: refs/heads/user/ABC-55-x\n']]), dirs: new Set(['/repo/.git']) })
  const ui = await start($)
  const filled: unknown[] = []
  for (const head of ['ref: refs/heads/user/ABC-55-x\n', 'ref: refs/heads/user/abc-55-x\n']) {
    calls.files.set('/repo/.git/HEAD', head)
    await ui.press({ key: 'folder:PR' })
    await ui.press({ key: 'open:PR:issue 要約' })
    const pane = await placeholdersPane($)
    filled.push((await placeholderField(pane))?.props.value)
    await pane.press({ key: 'placeholder:cancel' })
    await pane.unmount()
  }
  expect(filled).toEqual(['', '55'])
  await ui.unmount()
})

test('＋で空白だけのラベルは、空のラベルと同じに本文の先頭をラベルにする', async ($, on) => {
  const files = new Map([[PATH, FILE]])
  world(on, { files, prompt: 'deploy it' })
  const ui = await start($)
  await ui.press({ key: 'add' })
  await ui.input({ key: await field(ui, 'label'), text: ' \u3000', kind: 'change' })
  await ui.press({ key: 'form:save' })
  expect(labels(files).at(-1)).toBe('/deploy it')
  await ui.unmount()
})

test('編集モードでは空白だけのラベルを保存せず、登録欄を開いたままにする', async ($, on) => {
  const files = new Map([[PATH, FILE]])
  const calls = world(on, { files })
  const ui = await start($)
  await ui.press({ key: 'edit' })
  await ui.press({ key: 'item:挨拶' })
  await ui.input({ key: await field(ui, 'label'), text: '  ', kind: 'change' })
  await ui.press({ key: 'form:save' })
  expect([calls.written, files.get(PATH), !!(await ui.find({ type: 'Text', text: /ラベルが空です/ })), !!(await ui.find({ key: 'form:save' }))]).toEqual([[], FILE, true, true])
  await ui.unmount()
})

test('＋は新しいフォルダの名前の両端の空白を落とす', async ($, on) => {
  const files = new Map([[PATH, FILE]])
  world(on, { files, prompt: 'deploy it' })
  const ui = await start($)
  await ui.press({ key: 'add' })
  await ui.press({ key: 'form:newfolder' })
  await ui.input({ key: await field(ui, 'newfolder'), text: ' \u3000ops  ', kind: 'change' })
  await ui.press({ key: 'form:save' })
  expect(labels(files).at(-1)).toBe('ops/deploy it')
  await ui.unmount()
})

test('エラーのあるファイルでは、バーも＋も編集も出さず、エラーだけを出す', async ($, on) => {
  world(on, { files: new Map([[PATH, `${FILE}\n[[bookmark]]\nlabel = "送り先なし"\n`]]) })
  const ui = await start($)
  expect([!!(await ui.find({ type: 'Text', text: /エラーがあります/ })), await ui.find({ key: 'item:挨拶' }), await ui.find({ key: 'add' }), await ui.find({ key: 'edit' })]).toEqual([true, undefined, undefined, undefined])
  await ui.unmount()
})

test('セッションの途中で mtime を変えずに権限だけを外されたファイルは、バーを出したまま', async ($, on) => {
  const calls = world(on, { files: new Map([[PATH, FILE]]) })
  const ui = await start($)
  calls.unreadable.add(PATH)
  await calls.clock.advance(3 * 2000)
  expect([!!(await ui.find({ type: 'Button', key: 'item:挨拶' })), await ui.find({ type: 'Text', text: /を読めません/ })]).toEqual([true, undefined])
  await ui.unmount()
})

test('セッションを始め直すとファイルを読み直し、権限だけを外されたファイルは読めないと出す', async ($, on) => {
  const calls = world(on, { files: new Map([[PATH, FILE]]) })
  const ui = await start($)
  calls.unreadable.add(PATH)
  await $.session.start({ cwd: '/repo/sub', surface: 'terminal', isInteractive: true })
  expect([(await ui.find({ type: 'Text', text: /を読めません/ }))?.text, await ui.find({ type: 'Button', key: 'item:挨拶' })]).toEqual([cannotRead, undefined])
  await ui.unmount()
})

test('足す設定で書きかけがあるとき、穴埋め欄の「足す」は空のプレースホルダを {名前} のまま書きかけに足す', async ($, on) => {
  const calls = world(on, { files: new Map([[PATH, FILE]]) })
  const ui = await start($)
  typedNotes(calls)
  await pressWithPlaceholders(ui)
  const pane = await placeholdersPane($)
  expect((await placeholderField(pane))?.props.value).toBe('')
  await pane.press({ key: 'placeholder:box' })
  expect([calls.box, calls.command, calls.submit, await heldTexts(ui)]).toEqual(['notes /summarize {issue}', [], [], []])
  await pane.unmount()
  await ui.unmount()
})

test('{}・空白だけの { }・{{ }} で書いた波括弧はプレースホルダにならず、ボタンは「…」無しで、書いたとおりにすぐ送る', async ($, on) => {
  const calls = world(on, { files: new Map([[PATH, `[[bookmark]]\nlabel = "空"\nsend = '{}'\n\n[[bookmark]]\nlabel = "式"\nsend = '{ } と {{"a": 1}}'\n`]]) })
  const ui = await start($)
  expect([(await ui.find({ type: 'Button', key: 'item:空' }))?.text, (await ui.find({ type: 'Button', key: 'item:式' }))?.text]).toEqual(['空', '式'])
  await ui.press({ key: 'item:空' })
  await ui.press({ key: 'item:式' })
  expect([calls.submit, calls.panes]).toEqual([['{}', '{ } と {"a": 1}'], []])
  await ui.unmount()
})

const oneBookmark = (send: string) => ({ files: new Map([[PATH, `[[bookmark]]\nlabel = "穴"\nsend = ${JSON.stringify(send)}\n`]]) })

test('前後に空白のあるプレースホルダ { issue } のボタンにも「…」が付き、穴埋め欄の欄のラベルは前後の空白を落とした名前になる', async ($, on) => {
  const calls = world(on, oneBookmark('見て { issue }'))
  const ui = await start($)
  expect((await ui.find({ type: 'Button', key: 'item:穴' }))?.text).toBe('穴…')
  await ui.press({ key: 'item:穴' })
  const pane = await placeholdersPane($)
  expect(await fieldLabels(pane)).toEqual(['issue'])
  const key = (await placeholderField(pane))!.key!
  await pane.input({ key, text: '12', kind: 'change' })
  await pane.input({ key, text: '12' })
  expect([calls.submit, calls.panes]).toEqual([['見て 12'], ['open:placeholders', 'close:placeholders']])
  await pane.unmount()
  await ui.unmount()
})

test('前後の空白だけが違うプレースホルダは穴埋め欄に 1 つの欄で出て、欄は最初に出た順に並び、送る文のどちらにも同じ値が入る', async ($, on) => {
  const calls = world(on, oneBookmark('{b} { a } と {a} と { b }'))
  const ui = await start($)
  await ui.press({ key: 'item:穴' })
  const pane = await placeholdersPane($)
  expect(await fieldLabels(pane)).toEqual(['b', 'a'])
  await pane.input({ key: (await placeholderField(pane, 'a'))!.key!, text: '1', kind: 'change' })
  await pane.input({ key: (await placeholderField(pane, 'b'))!.key!, text: '2', kind: 'change' })
  await pane.press({ key: 'placeholder:send' })
  expect(calls.submit).toEqual(['2 1 と 1 と 2'])
  await pane.unmount()
  await ui.unmount()
})

test('{a} と {a:b} は別のプレースホルダで、穴埋め欄に欄が 2 つ出て、それぞれに打てる', async ($, on) => {
  const calls = world(on, oneBookmark('{a} と {a:b}'))
  const ui = await start($)
  await ui.press({ key: 'item:穴' })
  const pane = await placeholdersPane($)
  expect(await fieldLabels(pane)).toEqual(['a', 'a:b'])
  await pane.input({ key: (await placeholderField(pane, 'a'))!.key!, text: 'x', kind: 'change' })
  await pane.input({ key: (await placeholderField(pane, 'a:b'))!.key!, text: 'y', kind: 'change' })
  await pane.press({ key: 'placeholder:send' })
  expect(calls.submit).toEqual(['x と y'])
  await pane.unmount()
  await ui.unmount()
})

test('空の欄のエラーは、空の欄の名前を「」で囲んで区切り無しで並べる', async ($, on) => {
  const calls = world(on, oneBookmark('{ issue } と {PR 番号} と {c}'))
  const ui = await start($)
  await ui.press({ key: 'item:穴' })
  const pane = await placeholdersPane($)
  await pane.input({ key: (await placeholderField(pane, 'c'))!.key!, text: 'z', kind: 'change' })
  await pane.press({ key: 'placeholder:send' })
  expect([calls.submit, (await pane.find({ type: 'Text', text: /空の欄/ }))?.text]).toEqual([[], expect.stringMatching(/^空の欄（「issue」「PR 番号」）があるので送りません。/)])
  await pane.unmount()
  await ui.unmount()
})

test('穴埋め欄の欄のラベルは、名前が 24 文字までならそのままで、24 文字を超えると先頭の 24 文字と「 …」になる', async ($, on) => {
  world(on, oneBookmark('{abcdefghijklmnopqrstuvwx} {ABCDEFGHIJKLMNOPQRSTUVWXY}'))
  const ui = await start($)
  await ui.press({ key: 'item:穴' })
  const pane = await placeholdersPane($)
  expect(await fieldLabels(pane)).toEqual(['abcdefghijklmnopqrstuvwx', 'ABCDEFGHIJKLMNOPQRSTUVWX …'])
  await pane.unmount()
  await ui.unmount()
})

test('埋めずに「入力欄へ」か「足す」を押すと、プレースホルダは利用者が書いたとおりの { issue } の形で入る', async ($, on) => {
  const calls = world(on, oneBookmark('見て { issue }'))
  const ui = await start($)
  await ui.press({ key: 'item:穴' })
  const pane = await placeholdersPane($)
  await pane.press({ key: 'placeholder:box' })
  expect(calls.fill).toEqual(['見て { issue }'])
  typedNotes(calls)
  await ui.press({ key: 'item:穴' })
  await pane.press({ key: 'placeholder:box' })
  expect([calls.box, calls.submit, calls.command]).toEqual(['notes 見て { issue }', [], []])
  await pane.unmount()
  await ui.unmount()
})

test('branchPattern は { issue } に (?<issue>…) の値を入れ、グループ名に書けない {issue-id} と {PR 番号} は空のままにし、何も通知しない', { options: FROM_BRANCH }, async ($, on) => {
  world(on, hasPlaceholders('/x { issue } {issue-id} {PR 番号}', 'feature/12-x'))
  const ui = await start($)
  await ui.press({ key: 'item:プレースホルダ' })
  const pane = await placeholdersPane($)
  expect([(await placeholderField(pane, 'issue'))?.props.value, (await placeholderField(pane, 'issue-id'))?.props.value, (await placeholderField(pane, 'PR 番号'))?.props.value, await ui.find({ key: 'notice' })]).toEqual(['12', '', '', undefined])
  await pane.unmount()
  await ui.unmount()
})

test('＋でファイルを書き直すと、手で書いたコメントは残らない', async ($, on) => {
  const files = new Map([[PATH, `# 自分のメモ\n${FILE}\n# 最後のメモ\n`]])
  world(on, { files, prompt: 'hello' })
  const ui = await start($)
  await ui.press({ key: 'add' })
  await ui.press({ key: 'form:save' })
  const text = files.get(PATH)!
  expect([text.includes('自分のメモ'), text.includes('最後のメモ'), labels(files).at(-1)]).toEqual([false, false, '/hello'])
  await ui.unmount()
})

test('band がファイルを書き直すと、ラベルの両端の空白と本文の末尾の改行は、読んだときと同じに落ちる', async ($, on) => {
  const files = new Map([[PATH, '[[bookmark]]\nlabel = " a "\nsend = """\nb\n\n"""\n']])
  world(on, { files, prompt: 'hello' })
  const ui = await start($)
  await ui.press({ key: 'add' })
  await ui.press({ key: 'form:save' })
  expect(files.get(PATH)).toContain('[[bookmark]]\nlabel = "a"\nsend = "b"\n')
  await ui.unmount()
})

test('ブックマークのファイルの場所にフォルダがあると、バーの代わりに読めないと出す', async ($, on) => {
  world(on, { dirs: new Set([PATH]) })
  const ui = await start($)
  expect([(await ui.find({ type: 'Text', text: /を読めません/ }))?.text, await ui.find({ key: 'add' })]).toEqual([expect.stringMatching(told(`prompt-bookmarks: ${PATH} を読めません`, `EISDIR: ${PATH}`, '')), undefined])
  await ui.unmount()
})

test('未知のキーのあるファイルでは、編集モードの「保存」「前へ」「後ろへ」「削除」のどれも理由を通知して書き直さない', async ($, on) => {
  const original = '[[bookmark]]\nlabel = "a"\nsend = "s"\ncolor = "red"\n\n[[bookmark]]\nlabel = "b"\nsend = "t"\n'
  const files = new Map([[PATH, original]])
  const calls = world(on, { files })
  const ui = await start($)
  await ui.press({ key: 'edit' })
  await ui.press({ key: 'item:b' })
  const said: (string | undefined)[] = []
  for (const keys of [['form:save'], ['form:up'], ['form:down'], ['form:delete', 'form:delete']]) {
    for (const key of keys) await ui.press({ key })
    said.push((await ui.find({ type: 'Text', text: /書き直しませんでした/ }))?.text)
  }
  expect([said.every(t => t?.includes('未知のキー "color"')), said.length, calls.written, files.get(PATH)]).toEqual([true, 4, [], original])
  await ui.unmount()
})
