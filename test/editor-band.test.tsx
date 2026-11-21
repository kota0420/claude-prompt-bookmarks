import type { On, RenderElement } from 'claude-code'
import { expect, test } from 'claude-code/testing'

import { decode } from '../src/bookmarks.ts'
import { addRow, edit, openDraft, saveDraft, setFolder, type Port, type State } from '../src/editor/model.js'
import { ASK_HEAD, BAND, count, current, editorDenied, FILE, items, ITEMS, noticeButtons, PAGE_HTML, PATH, POLL, RECORD, sha, start, told, TWICE, until, world, wrap, type Ui, type World } from './world.tsx'

async function pressEditor(ui: Ui) {
  await ui.press({ key: 'edit' })
  await ui.press({ key: 'editor:page' })
}

function recordOf(local = 'L') {
  return { url: 'https://claude.ai/artifact/P1', local }
}

test('Artifact のツールが無いセッションでは、編集モードに「画面で編集」が出ない', async ($, on) => {
  world(on, { file: FILE, tools: [] })
  const ui = await start($)
  await ui.press({ key: 'edit' })
  expect(await ui.find({ type: 'Button', key: 'editor:page' })).toBe(undefined)
  await ui.unmount()
})

test('最初の「画面で編集」は、何も聞かずに非公開のページを公開して記録し、ファイルから下書きを置いてからページを開く', async ($, on) => {
  const w = world(on, { file: FILE })
  const ui = await start($)
  await pressEditor(ui)
  await until(ui, /編集画面を開きました。保存すると/)
  const publish = w.calls.find(c => c.action === 'publish')!.input
  expect([publish.url, publish.capabilities, String(publish.file_path).startsWith('/h/.claude/prompt-bookmarks/page-')]).toEqual([undefined, { db: {}, user: {} }, true])
  const rec = JSON.parse(w.files.get(RECORD)!)
  expect([rec.url, Object.keys(rec)]).toEqual(['https://claude.ai/artifact/NEW1', ['url', 'local']])
  expect(w.draft.doc?.data).toEqual({ base: await sha(FILE), items: ITEMS })
  expect(w.calls.map(c => `${c.tool}.${c.action}`)).toEqual(['Artifact.publish', 'ArtifactData.get', 'ArtifactData.set', 'Artifact.open'])
  await ui.unmount()
})

test('「画面で編集」は、保存されてまだ取り込んでいない下書きを先に取り込み、その base を書いた中身で rebase してからページを開く', async ($, on) => {
  const edited = [{ label: '挨拶2', send: 'hello' }]
  const w = world(on, { file: FILE, ...(await current()), draft: { version: 3, data: { base: await sha(FILE), items: edited } } })
  const ui = await start($)
  await pressEditor(ui)
  await until(ui, /^下書きを取り込みました。編集画面を開きました。保存すると/)
  const file = w.files.get(PATH)!
  expect([decode(file).bookmarks, w.draft.doc, w.calls.some(c => c.action === 'set' || c.action === 'publish')]).toEqual([edited, { version: 4, data: { base: await sha(file), items: edited } }, false])
  expect(w.calls.find(c => c.action === 'update')!.input.if_version).toBe(3)
  await ui.unmount()
})

test('「画面で編集」は、文字列に U+2028・U+2029 がある下書きも読んで先に取り込む', async ($, on) => {
  const edited = [{ label: '挨拶 二', send: 'hello world' }]
  const w = world(on, { file: FILE, ...(await current()), draft: { version: 3, data: { base: await sha(FILE), items: edited } } })
  const ui = await start($)
  await pressEditor(ui)
  await until(ui, /^下書きを取り込みました。編集画面を開きました。保存すると/)
  const file = w.files.get(PATH)!
  expect([decode(file).bookmarks, w.draft.doc]).toEqual([edited, { version: 4, data: { base: await sha(file), items: edited } }])
  await ui.unmount()
})

test('「画面で編集」で取り込めない下書き（同じラベルが 2 つ）はそのまま開き、「捨てて作り直す」でファイルから置き直す', async ($, on) => {
  const twice = [{ label: 'x', send: 'a' }, { label: 'x', send: 'b' }]
  const w = world(on, { file: FILE, ...(await current()), draft: { version: 3, data: { base: await sha(FILE), items: twice } } })
  const ui = await start($)
  await pressEditor(ui)
  await until(ui, /前の下書きは取り込めないので、そのまま表示しています（/)
  expect([w.files.get(PATH), w.draft.doc?.data.items, w.calls.some(c => c.action === 'set' || c.action === 'publish')]).toEqual([FILE, twice, false])
  await ui.press({ key: 'editor:notice:redraft' })
  await until(ui, /^編集画面を開きました。保存すると/)
  const set = w.calls.find(c => c.action === 'set')!.input
  expect([set.if_version, w.draft.doc?.data]).toEqual([3, { base: await sha(FILE), items: ITEMS }])
  await ui.unmount()
})

test('「画面で編集」で mod が受けない形の下書き（余計なキー run）は、そのまま開いて「捨てて作り直す」を出す', async ($, on) => {
  const draft = { version: 1, data: { base: await sha(FILE), items: [{ label: 'a', send: 'b', run: 'x' }] } }
  const w = world(on, { file: FILE, ...(await current()), draft })
  const ui = await start($)
  await pressEditor(ui)
  await until(ui, /前の下書きは取り込めないので、そのまま表示しています（1 番目の項目に余計なキーがあります: run）/)
  expect([w.files.get(PATH), w.draft.doc, !!(await ui.find({ type: 'Button', key: 'editor:notice:redraft' }))]).toEqual([FILE, draft, true])
  await ui.unmount()
})

test('「画面で編集」で、ファイルの古い中身から作った下書きは読んだバージョンを条件に消し、ファイルから作り直した下書きでページを開く', async ($, on) => {
  const w = world(on, { file: FILE, ...(await current()), draft: { version: 5, data: { base: 'older', items: [] } } })
  const ui = await start($)
  await pressEditor(ui)
  await until(ui, /編集画面を開きました（下書きを、今のファイルから作り直しました）。/)
  expect([w.calls.find(c => c.action === 'delete')!.input.if_version, w.calls.find(c => c.action === 'set')!.input.if_version, w.files.get(PATH)]).toEqual([5, undefined, FILE])
  expect(w.draft.doc).toEqual({ version: 1, data: { base: await sha(FILE), items: ITEMS } })
  await ui.unmount()
})

test('消えたページで下書きを読めないと「作り直す」を出し、押すと別のパスのページのファイルで新しいページを公開する', async ($, on) => {
  const w = world(on, { file: FILE, record: recordOf() })
  const ui = await start($)
  await pressEditor(ui)
  await until(ui, /下書きを読めませんでした/)
  await ui.press({ key: 'editor:notice:remake' })
  await until(ui, /編集画面を開きました。保存すると/)
  const publish = w.calls.find(c => c.action === 'publish')!.input
  expect([publish.url, /page-[0-9a-f]{16}-\d+\.html$/.test(String(publish.file_path))]).toEqual([undefined, true])
  expect(JSON.parse(w.files.get(RECORD)!).url).toBe('https://claude.ai/artifact/NEW1')
  await ui.unmount()
})

test('新しいバージョンの mod の「画面で編集」は、ページを同じ URL に公開し直して記録を書き直す', async ($, on) => {
  const w = world(on, { file: FILE, record: recordOf('an older build'), page: { html: wrap('old') } })
  const ui = await start($)
  await pressEditor(ui)
  await until(ui, /編集画面を開きました。保存すると/)
  const publish = w.calls.find(c => c.action === 'publish')!.input
  const rec = JSON.parse(w.files.get(RECORD)!)
  expect([publish.url, publish.capabilities, rec.url, rec.local === 'an older build', w.pages.get(rec.url)!.version]).toEqual(['https://claude.ai/artifact/P1', undefined, 'https://claude.ai/artifact/P1', false, 2])
  await ui.unmount()
})

test('最初の「画面で編集」で公開がツールに拒否されると、どのツールのどの操作かと理由を通知し、記録もページも作らない', async ($, on) => {
  const w = world(on, { file: FILE, deny: ['Artifact.publish'] })
  const ui = await start($)
  await pressEditor(ui)
  await until(ui, editorDenied('Artifact', 'publish'))
  expect([w.files.has(RECORD), w.pages.size]).toEqual([false, 0])
  await ui.unmount()
})

test('新しいバージョンの mod のページを公開し直すのがツールに拒否されると、下書きを消さずに残す', async ($, on) => {
  const draft = { version: 4, data: { base: await sha(FILE), items: ITEMS } }
  const w = world(on, { file: FILE, record: recordOf('an older build'), page: { html: wrap('old') }, draft, deny: ['Artifact.publish'] })
  const ui = await start($)
  await pressEditor(ui)
  await until(ui, editorDenied('Artifact', 'publish'))
  expect([w.draft.doc, w.calls.some(c => c.action === 'delete')]).toEqual([draft, false])
  await ui.unmount()
})

// url 付きの publish を最初の times 回だけエラーで答える world。新しいセッションの
// Artifact ツールは、そのセッションで読んでも公開してもいないページへの url 付きの
// publish を拒む。先に登録したフックが外側になるので、world より前に登録する。world は
// 答えたものを calls に積むので、ここで答えたものもそこに積む。
function failingRepublish(on: On, times: number): World {
  let left = times
  const calls: World['calls'] = []
  on('tool.call', { tool: 'Artifact' }, (_, e, next) => {
    const i: Record<string, unknown> = e
    if (i.action !== 'publish' || i.url === undefined || left === 0) return next(e)
    left--
    calls.push({ tool: 'Artifact', action: 'publish', input: i })
    return { result: 'Error: not read in this session', isError: true, text: 'not read in this session' }
  })
  const w = world(on, { file: FILE, record: recordOf('an older build'), page: { html: wrap('old') } })
  w.calls = calls
  return w
}

// 呼んだ publish の引数。tool_use_id は呼び出しごとにエンジンが振るので、比べない。
const publishArgs = (w: World) => w.calls.filter(c => c.action === 'publish').map(({ input: { tool_use_id: _, ...args } }) => args)

test('新しいバージョンの mod のページを公開し直す publish が 1 回失敗すると、同じ publish をもう 1 回呼び、通ればページを開く', async ($, on) => {
  const w = failingRepublish(on, 1)
  const ui = await start($)
  await pressEditor(ui)
  await until(ui, /編集画面を開きました。保存すると/)
  const publishes = publishArgs(w)
  const rec = JSON.parse(w.files.get(RECORD)!)
  expect([publishes.length, publishes[0]!.url, publishes[1], count(w, 'open')]).toEqual([2, 'https://claude.ai/artifact/P1', publishes[0], 1])
  expect([rec.url, rec.local === 'an older build', w.pages.get(rec.url)!.version]).toEqual(['https://claude.ai/artifact/P1', false, 2])
  await ui.unmount()
})

test('新しいバージョンの mod のページを公開し直す publish が 2 回とも失敗すると、通知して止まり、publish は 2 回だけ', async ($, on) => {
  const w = failingRepublish(on, 3)
  const ui = await start($)
  await pressEditor(ui)
  await until(ui, told('編集画面の新しいバージョンを公開できませんでした', '', ''))
  await w.clock.settle()
  const publishes = publishArgs(w)
  expect([publishes.length, publishes[1], count(w, 'open'), JSON.parse(w.files.get(RECORD)!).local]).toEqual([2, publishes[0], 0, 'an older build'])
  await ui.unmount()
})

test('新しいバージョンの mod のページを公開し直すのがツールに拒否されたときは、publish をやり直さない', async ($, on) => {
  const w = world(on, { file: FILE, record: recordOf('an older build'), page: { html: wrap('old') }, deny: ['Artifact.publish'] })
  const ui = await start($)
  await pressEditor(ui)
  await until(ui, editorDenied('Artifact', 'publish'))
  await w.clock.settle()
  expect([count(w, 'publish'), count(w, 'open')]).toEqual([1, 0])
  await ui.unmount()
})

test('警告のあるファイルは、取り込むと警告の元を落とすので、記録したページがあっても「画面で編集」で開かず何も呼ばない', async ($, on) => {
  const w = world(on, { file: FILE + 'z = 1\n', record: recordOf() })
  const ui = await start($)
  await pressEditor(ui)
  await until(ui, /エラーか警告があるので/)
  expect(w.calls).toEqual([])
  await ui.unmount()
})

test('ページを作ったばかりの「画面で編集」でも、警告のあるファイルは下書きを読む前に通知する（下書きを読めない場合も）', async ($, on) => {
  const w = world(on, { file: FILE + 'z = 1\n' })
  w.failing.add('get')
  const ui = await start($)
  await pressEditor(ui)
  await until(ui, /^.+ にエラーか警告があるので、編集画面を開けません。先にファイルを直してください$/)
  expect(w.calls.some(c => c.action === 'get')).toBe(false)
  await ui.unmount()
})

async function bandNotice(ui: Ui, w: { box: string }): Promise<void> {
  w.box = 'look at [Pasted text #1 +3 lines]'
  await ui.press({ key: 'add' })
}

async function rowText(ui: Ui, key: string): Promise<string | undefined> {
  const row = await ui.find({ key })
  return row === undefined ? undefined : JSON.stringify(row.children)
}

test('バーの通知と編集画面の通知は別の行に出て、片方のボタンを押しても他方は残り、それぞれ単独で閉じる', async ($, on) => {
  const w = world(on, { file: FILE, deny: ['Artifact.publish'] })
  const ui = await start($)
  await pressEditor(ui)
  await until(ui, editorDenied('Artifact', 'publish'))
  await bandNotice(ui, w)
  expect([(await rowText(ui, 'notice'))?.includes('貼り付けた文は'), (await rowText(ui, 'editor:notice'))?.includes('貼り付けた文は')]).toEqual([true, false])
  expect((await rowText(ui, 'editor:notice'))?.includes('編集画面を用意できませんでした')).toBe(true)
  await ui.press({ key: 'notice:close' })
  expect([await ui.find({ key: 'notice' }), (await rowText(ui, 'editor:notice'))?.includes('編集画面を用意できませんでした')]).toEqual([undefined, true])
  await ui.press({ key: 'editor:notice:close' })
  expect(await ui.find({ key: 'editor:notice' })).toBe(undefined)
  await ui.unmount()
})

test('「画面で編集」はバーの通知を残し、作業中に出した「準備しています」を自分の結果の通知で置き換える', async ($, on) => {
  const w = world(on, { file: FILE })
  const ui = await start($)
  await bandNotice(ui, w)
  await pressEditor(ui)
  await until(ui, /編集画面を開きました。保存すると/)
  expect([!!(await ui.find({ type: 'Text', text: /貼り付けた文は/ })), await ui.find({ type: 'Text', text: /準備しています/ })]).toEqual([true, undefined])
  await ui.unmount()
})

// このテストは、ファイルを読む所がバーの側でも編集画面の側でも通る。最初の押下は、
// 下書きを置くところでファイルを 1 回だけ読むので、replaceOnRead がその読み込み
// に当たる。
test('「画面で編集」は 1 回のファイルの読み込みから下書きを置き、base と items が同じ中身から来る', async ($, on) => {
  const later = FILE.replace('"hello"', '"hello again"')
  const w = world(on, { file: FILE })
  const ui = await start($)
  w.replaceOnRead = later
  await pressEditor(ui)
  await until(ui, /編集画面を開きました。保存すると/)
  expect([w.draft.doc?.data, w.files.get(PATH)]).toEqual([{ base: await sha(FILE), items: ITEMS }, later])
  await ui.unmount()
})

test('「画面で編集」でツールの呼び出しが例外を投げると、エラーで答えた呼び出しと同じく下書きの読み込みの失敗になる', async ($, on) => {
  const w = world(on, { file: FILE, ...(await current()) })
  w.throwing.add('get')
  const ui = await start($)
  await pressEditor(ui)
  await until(ui, told('下書きを読めませんでした', /.+/, ''))
  expect(!!(await ui.find({ type: 'Button', key: 'editor:notice:remake' }))).toBe(true)
  await ui.unmount()
})

test('下書きを読めなかった「画面で編集」は「作り直す」を出し、その後は watch を残さない', async ($, on) => {
  const w = world(on, { file: FILE, record: recordOf() })
  const ui = await start($)
  await pressEditor(ui)
  await until(ui, /下書きを読めませんでした/)
  const calls = w.calls.length
  await w.clock.advance(30_000)
  expect([w.calls.length, !!(await ui.find({ type: 'Button', key: 'editor:notice:remake' }))]).toEqual([calls, true])
  await ui.unmount()
})

test('新しいページの下書きの読み込みがツールに拒否されると、「作り直す」を出さず、下書きを置かず開かず、 watch を残さない', async ($, on) => {
  const w = world(on, { file: FILE, deny: ['ArtifactData.get'] })
  const ui = await start($)
  await pressEditor(ui)
  await until(ui, editorDenied('ArtifactData', 'get'))
  const calls = w.calls.length
  await w.clock.advance(30_000)
  expect([w.calls.length, w.draft.doc, w.calls.some(c => c.action === 'set' || c.action === 'open'), !!(await ui.find({ type: 'Button', key: 'editor:notice:remake' }))]).toEqual([calls, null, false, false])
  await ui.unmount()
})

test('記録したページの下書きの読み込みがツールに拒否されると、その読み込みで止まり、「作り直す」を出さない', async ($, on) => {
  const w = world(on, { file: FILE, ...(await current()), draft: { version: 1, data: { base: await sha(FILE), items: ITEMS } }, deny: ['ArtifactData.get'] })
  const ui = await start($)
  await pressEditor(ui)
  await until(ui, editorDenied('ArtifactData', 'get'))
  const calls = w.calls.length
  await w.clock.advance(30_000)
  expect([w.calls.length, w.calls.filter(c => c.action === 'get').length, w.calls.some(c => c.action === 'set' || c.action === 'open'), !!(await ui.find({ type: 'Button', key: 'editor:notice:remake' }))]).toEqual([calls, 1, false, false])
  await ui.unmount()
})

test('「画面で編集」で取り込んだ後の下書きの rebase がツールに拒否されると、取り込んだことと拒否を通知してそこで止まり、ファイルは取り込んだ中身、下書きは元の base のまま', async ($, on) => {
  const edited = [{ label: '挨拶2', send: 'hello' }]
  const w = world(on, { file: FILE, ...(await current()), draft: { version: 3, data: { base: await sha(FILE), items: edited } }, deny: ['ArtifactData.update'] })
  const ui = await start($)
  await pressEditor(ui)
  await until(ui, editorDenied('ArtifactData', 'update', true))
  expect([decode(w.files.get(PATH)!).bookmarks, w.draft.doc, w.calls.some(c => c.action === 'open')]).toEqual([edited, { version: 3, data: { base: await sha(FILE), items: edited } }, false])
  const calls = w.calls.length
  await w.clock.advance(30_000)
  expect(w.calls.length).toBe(calls)
  await ui.unmount()
})

test('「画面で編集」で rebase を終えられなかった下書きは watch に渡してそのまま開き、間に来た保存も落とさずに取り込む', async ($, on) => {
  const edited = [{ label: '挨拶2', send: 'hello' }]
  const later = [{ label: '挨拶3', send: 'hello' }]
  const last = [{ label: '挨拶4', send: 'hello' }]
  const w = world(on, { file: FILE, ...(await current()), draft: { version: 3, data: { base: await sha(FILE), items: edited } } })
  w.between = () => {
    w.save(later)
    w.between = () => w.save(last)
  }
  const ui = await start($)
  await pressEditor(ui)
  await until(ui, /^下書きを取り込みました。編集画面を開きました。保存すると/)
  expect([decode(w.files.get(PATH)!).bookmarks, w.draft.doc?.data.items, w.calls.some(c => c.action === 'set')]).toEqual([edited, last, false])
  await w.clock.settle()
  await w.clock.advance(5000)
  await until(ui, /^取り込みました$/)
  expect(decode(w.files.get(PATH)!).bookmarks).toEqual(last)
  await ui.unmount()
})

test('rebase がツールに拒否された後にもう一度「画面で編集」を押すと、下書きをファイルから作り直し、理由を添えずにそう通知する', async ($, on) => {
  const edited = [{ label: '挨拶2', send: 'hello' }]
  const w = world(on, { file: FILE, ...(await current()), draft: { version: 3, data: { base: await sha(FILE), items: edited } }, deny: ['ArtifactData.update'] })
  const ui = await start($)
  await pressEditor(ui)
  await until(ui, editorDenied('ArtifactData', 'update', true))
  await pressEditor(ui)
  await until(ui, /^編集画面を開きました（下書きを、今のファイルから作り直しました）。保存すると/)
  const file = w.files.get(PATH)!
  expect([decode(file).bookmarks, w.draft.doc]).toEqual([edited, { version: 4, data: { base: await sha(file), items: edited } }])
  await ui.unmount()
})

type Drawn = { type: string; props?: Record<string, unknown>; children?: Drawn[] }
const keysIn = (d: Drawn): string[] => [...(typeof d.props?.key === 'string' ? [d.props.key] : []), ...(d.children ?? []).flatMap(c => (typeof c === 'object' ? keysIn(c) : []))]

test('編集画面の行はバーのツリーの上の専用の Box に入り、バー自身の描画はそのまま', async ($, on) => {
  world(on, { file: FILE })
  const ui = await start($)
  await ui.press({ key: 'edit' })
  const root = (await ui.drawn()) as unknown as Drawn
  const [band, rows, ...rest] = root.children ?? []
  expect([root.type, root.props?.flexDirection, rest.length]).toEqual(['Box', 'column-reverse', 0])
  expect([keysIn(band!).includes('edit'), keysIn(band!).includes('editor:page'), keysIn(rows!)]).toEqual([true, false, ['editor:page']])
  await ui.unmount()
})

test('1 件以上あるときの「画面で編集」は編集モードの行が出ている間だけ出て、編集モードの外と登録欄を開いている間は出ない', async ($, on) => {
  world(on, { file: FILE })
  const ui = await start($)
  expect(await ui.find({ key: 'editor:page' })).toBe(undefined)
  await ui.press({ key: 'edit' })
  expect(await ui.find({ key: 'editor:page' })).not.toBe(undefined)
  await ui.press({ key: 'item:挨拶' })
  expect([!!(await ui.find({ key: 'form:save' })), await ui.find({ key: 'editor:page' })]).toEqual([true, undefined])
  await ui.unmount()
})

test('0 件のとき（ファイルが無い、中身が 0 件）は、編集モードの外でも「画面で編集」が出て、「編集中」の行は出ず、登録欄を開いている間は出ない', async ($, on) => {
  const w = world(on)
  const ui = await start($)
  const shown = async () => [(await ui.find({ type: 'Button', key: 'editor:page' }))?.props.label, await ui.find({ type: 'Text', text: /^編集中/ }), await ui.find({ key: 'edit:cancel' })]
  expect(await shown()).toEqual(['画面で編集', undefined, undefined])
  w.edit('')
  await w.clock.advance(2000)
  expect([w.files.get(PATH), await shown()]).toEqual(['', ['画面で編集', undefined, undefined]])
  await ui.press({ key: 'add' })
  expect([!!(await ui.find({ key: 'form:save' })), await ui.find({ key: 'editor:page' })]).toEqual([true, undefined])
  await ui.unmount()
})

test('0 件でも、「編集」を出さない設定では「画面で編集」を出さない', { options: { editButton: 'hide' } }, async ($, on) => {
  world(on)
  const ui = await start($)
  expect([!!(await ui.find({ type: 'Text', text: /ブックマークがありません/ })), await ui.find({ key: 'editor:page' })]).toEqual([true, undefined])
  await ui.unmount()
})

test('0 件でも、Artifact のツールが無いセッションでは「画面で編集」を出さない', async ($, on) => {
  world(on, { tools: [] })
  const ui = await start($)
  expect([!!(await ui.find({ type: 'Text', text: /ブックマークがありません/ })), await ui.find({ key: 'editor:page' })]).toEqual([true, undefined])
  await ui.unmount()
})

test('項目の無い、エラーのあるファイルでは「画面で編集」を出さない', async ($, on) => {
  world(on, { file: '[[bookmark]]\nlabel = "a\n' })
  const ui = await start($)
  expect([!!(await ui.find({ type: 'Text', text: /にエラーがあります/ })), await ui.find({ key: 'editor:page' })]).toEqual([true, undefined])
  await ui.unmount()
})

function pagePort(w: World): Port {
  return {
    get: async () => {
      const d = w.draft.doc
      return d ? { exists: true, data: () => d.data } : { exists: false, data: () => undefined }
    },
    update: async d => w.save(d.items as unknown[]),
  }
}

test('ファイルが無いまま「画面で編集」で開き、編集画面で項目を足して保存すると、取り込みでファイルが作られてその項目が入る', async ($, on) => {
  const w = world(on)
  const ui = await start($)
  await ui.press({ key: 'editor:page' })
  await until(ui, /編集画面を開きました。保存すると/)
  await w.clock.settle()
  expect([w.files.has(PATH), w.draft.doc?.data]).toEqual([false, { base: await sha(''), items: [] }])
  const port = pagePort(w)
  const opened = (await openDraft(async () => port)).apply(null)
  if (opened === null) throw new Error('the page opens the draft')
  const added: State = addRow(opened)
  const id = added.rows[0]!.id
  const saved = await saveDraft(port, edit(added, id, { label: '挨拶', send: 'hello' }))
  expect(saved.say).toMatch(/^保存しました。/)
  await w.clock.advance(POLL)
  await until(ui, /^取り込みました$/)
  expect([w.written.includes(PATH), items(w)]).toEqual([true, [{ label: '挨拶', send: 'hello' }]])
  expect(!!(await ui.find({ type: 'Button', key: 'item:挨拶' }))).toBe(true)
  await ui.unmount()
})

for (const [what, change, want] of [
  ['本文（send）だけ', (s: State, id: number) => edit(s, id, { send: 'hello again' }), [{ label: '挨拶', send: 'hello again' }, ITEMS[1]]],
  ['フォルダだけ', (s: State, id: number) => setFolder(s, id, 'G'), [{ label: '挨拶', folder: 'G', send: 'hello' }, ITEMS[1]]],
] as const) {
  test(`編集画面で${what}を直して保存した下書きも、次のポーリングでファイルに取り込む`, async ($, on) => {
    const w = world(on, { file: FILE, ...(await current()) })
    const ui = await start($)
    await pressEditor(ui)
    await until(ui, /編集画面を開きました。保存すると/)
    await w.clock.settle()
    const port = pagePort(w)
    const opened = (await openDraft(async () => port)).apply(null)
    if (opened === null) throw new Error('the page opens the draft')
    const id = opened.rows.find(r => r.label === '挨拶')!.id
    const saved = await saveDraft(port, change(opened, id))
    expect(saved.say).toMatch(/^保存しました。/)
    await w.clock.advance(POLL)
    await until(ui, /^取り込みました$/)
    expect(items(w)).toEqual(want)
    await ui.unmount()
  })
}

test('編集モードの間にファイルが壊れると「画面で編集」が消え、編集画面の通知は残る', async ($, on) => {
  const w = world(on, { file: FILE, deny: ['Artifact.publish'] })
  const ui = await start($)
  await pressEditor(ui)
  await until(ui, editorDenied('Artifact', 'publish'))
  await ui.press({ key: 'edit' })
  expect(await ui.find({ key: 'editor:page' })).not.toBe(undefined)
  w.edit('[[bookmark]]\nlabel = "a\n')
  await w.clock.advance(2000)
  await until(ui, /にエラーがあります/)
  expect([await ui.find({ key: 'editor:page' }), !!(await ui.find({ type: 'Text', text: editorDenied('Artifact', 'publish') }))]).toEqual([undefined, true])
  await ui.unmount()
})

test('登録欄を開いている間も、編集画面の通知は残る', async ($, on) => {
  world(on, { file: FILE, deny: ['Artifact.publish'] })
  const ui = await start($)
  await pressEditor(ui)
  await until(ui, editorDenied('Artifact', 'publish'))
  await ui.press({ key: 'add' })
  expect([!!(await ui.find({ key: 'form:save' })), !!(await ui.find({ type: 'Text', text: editorDenied('Artifact', 'publish') }))]).toEqual([true, true])
  await ui.unmount()
})

test('質問が出ている間は編集画面の行を足さず、下で描かれたものをそのまま返す', async ($, on) => {
  world(on, { file: FILE })
  const asked: RenderElement = { type: 'Text', children: ['a question'] }
  on('ui.render', { component: 'AbovePrompt' }, () => asked)
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  const ui = await $.ui.mount({ ...BAND, props: { ...BAND.props, hasSurvey: true } })
  // 根元の part は誰が描いたかをエンジンが付けたもので、型定義が動きうるとしている。
  // 描かれたものの中身だけを比べる。
  const drawn = (await ui.drawn()) as { type?: string; children?: unknown }
  expect([drawn.type, drawn.children]).toEqual(['Text', ['a question']])
  await ui.unmount()
})

test('ファイルを読む前にエンジンに任せた描画は、編集画面の行で包まない', async ($, on) => {
  world(on, { file: FILE })
  on('ui.render', { component: 'AbovePrompt' }, (): RenderElement => ({ type: 'engine', ref: 0 }))
  const ui = await $.ui.mount(BAND)
  // ref は next(e) の答えにエンジンが振る番号で、Claude Code のバージョンによって変わる
  // （2.1.323 から 0 でなくなった）。包まずにそのまま返したことだけを比べる。
  const drawn = (await ui.drawn()) as { type?: string; children?: unknown }
  expect([drawn.type, drawn.children]).toEqual(['engine', undefined])
  await ui.unmount()
})

test('編集画面の行が無いときも、column-reverse の Box に band と空の編集画面の行の Box を並べる', async ($, on) => {
  world(on, { file: FILE })
  const ui = await start($)
  const root = (await ui.drawn()) as unknown as Drawn
  const [band, rows, ...rest] = root.children ?? []
  expect([root.type, root.props?.flexDirection, keysIn(band!).includes('edit'), rows?.type, (rows?.children ?? []).length, rest.length]).toEqual(['Box', 'column-reverse', true, 'Box', 0, 0])
  await ui.unmount()
})

test('セッションを始め直しても、バーと編集画面の両方の通知を state から出し続ける', async ($, on) => {
  const w = world(on, { file: FILE, deny: ['Artifact.publish'] })
  const ui = await start($)
  await pressEditor(ui)
  await until(ui, editorDenied('Artifact', 'publish'))
  await bandNotice(ui, w)
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  expect([(await rowText(ui, 'notice'))?.includes('貼り付けた文は'), (await rowText(ui, 'editor:notice'))?.includes('編集画面を用意できませんでした')]).toEqual([true, true])
  await ui.unmount()
})

test('起動時に読めないファイルはバーの代わりに通知し、ファイルのポーリングも編集画面の始まりも止めず、mtime が同じでも読めればバーが戻る', async ($, on) => {
  const w = world(on, { file: FILE })
  w.unreadable.add(PATH)
  const ui = await start($)
  expect([(await ui.find({ type: 'Text', text: /を読めません/ }))?.text, await ui.find({ type: 'Button', key: 'add' })]).toEqual([expect.stringMatching(told(`prompt-bookmarks: ${PATH} を読めません`, `EACCES: ${PATH}`, '')), undefined])
  w.unreadable.delete(PATH)
  await w.clock.advance(2000)
  expect([!!(await ui.find({ type: 'Button', key: 'item:挨拶' })), await ui.find({ type: 'Text', text: /を読めません/ })]).toEqual([true, undefined])
  await ui.press({ key: 'edit' })
  expect(await ui.find({ type: 'Button', key: 'editor:page' })).not.toBe(undefined)
  await ui.unmount()
})

test('起動時にファイルの場所を決められないとバーの代わりに通知し、セッションの始まりは編集画面とポーリングの開始まで進む', async ($, on) => {
  const w = world(on, { file: FILE, ...(await current()) })
  w.noPlace = true
  const ui = await start($)
  expect((await ui.find({ type: 'Text', text: /場所を決められません/ }))?.text).toMatch(told('prompt-bookmarks: ブックマークのファイルの場所を決められません', 'no place', ''))
  w.noPlace = false
  await w.clock.advance(2000)
  await pressEditor(ui)
  await until(ui, /編集画面を開きました。保存すると/)
  await w.clock.settle()
  w.save([{ label: '挨拶2', send: 'hello' }])
  await w.clock.advance(5000)
  await until(ui, /^取り込みました$/)
  await ui.unmount()
})

test('ファイルが読めなくなるとバーと「画面で編集」が消え、読めるようになると戻る', async ($, on) => {
  const w = world(on, { file: FILE })
  const ui = await start($)
  await ui.press({ key: 'edit' })
  w.unreadable.add(PATH)
  w.edit(FILE)
  await w.clock.advance(2000)
  await until(ui, /を読めません/)
  expect([await ui.find({ type: 'Button', key: 'item:挨拶' }), await ui.find({ key: 'editor:page' })]).toEqual([undefined, undefined])
  w.unreadable.delete(PATH)
  await w.clock.advance(2000)
  expect([!!(await ui.find({ type: 'Button', key: 'item:挨拶' })), !!(await ui.find({ key: 'editor:page' }))]).toEqual([true, true])
  await ui.unmount()
})

test('記録（editor.json）を読めないときは編集画面の行で通知し、「画面で編集」を「準備中…」のままにしない', async ($, on) => {
  const w = world(on, { file: FILE, ...(await current()) })
  w.unreadable.add(RECORD)
  const ui = await start($)
  await pressEditor(ui)
  await until(ui, told('編集画面を開けませんでした', /EACCES: .+editor.json/, ''))
  expect([await pageButton(ui), w.calls]).toEqual(['画面で編集', []])
  await ui.unmount()
})

// 「画面で編集」は始めるときに編集モードを出るので、ボタンを読むには行を出し直す。
async function pageButton(ui: Ui): Promise<unknown> {
  await ui.press({ key: 'edit' })
  return (await ui.find({ key: 'editor:page' }))?.props.label
}

test('mod のページのファイル（page.js）を読めないときも、記録と同じく編集画面の行で通知し、何も公開しない', async ($, on) => {
  const w = world(on, { file: FILE })
  w.unreadable.add('src/editor/page.js')
  const ui = await start($)
  await pressEditor(ui)
  await until(ui, told('編集画面を開けませんでした', /EACCES: .+page.js/, ''))
  expect([await pageButton(ui), w.pages.size]).toEqual(['画面で編集', 0])
  await ui.unmount()
})

test('ページのファイル（page-….html）を書けないときも、記録と同じく編集画面の行で通知し、何も公開しない', async ($, on) => {
  const w = world(on, { file: FILE })
  w.unwritable.add(`/h/.claude/prompt-bookmarks/page-${(await sha(PAGE_HTML)).slice(0, 16)}.html`)
  const ui = await start($)
  await pressEditor(ui)
  await until(ui, told('編集画面を開けませんでした', /EACCES: .+\.html/, ''))
  expect([await pageButton(ui), w.pages.size]).toEqual(['画面で編集', 0])
  await ui.unmount()
})

test('公開したページの記録を書けないときは URL を添えて通知し、 watch を残さない', async ($, on) => {
  const w = world(on, { file: FILE })
  w.unwritable.add(RECORD)
  const ui = await start($)
  await pressEditor(ui)
  await until(ui, told('記録（editor.json）を書けませんでした', /EACCES: .+editor.json/, '。編集画面は https://claude.ai/artifact/NEW1 に公開してあります'))
  const calls = w.calls.length
  await w.clock.advance(30_000)
  expect([w.calls.length, w.files.has(RECORD), await pageButton(ui)]).toEqual([calls, false, '画面で編集'])
  await ui.unmount()
})

test('新しいバージョンの mod でページを公開し直した後に記録を書けないときも、URL を添えて通知する', async ($, on) => {
  const w = world(on, { file: FILE, record: recordOf('an older build'), page: { html: wrap('old') } })
  w.unwritable.add(RECORD)
  const ui = await start($)
  await pressEditor(ui)
  await until(ui, /^記録（editor.json）を書けませんでした（.+）。編集画面は https:\/\/claude.ai\/artifact\/P1 に公開してあります$/)
  await ui.unmount()
})

test('公開の結果に URL が無いときは通知し、記録も watch も書かず、次の「画面で編集」でページを作り直す', async ($, on) => {
  const w = world(on, { file: FILE })
  w.noUrl = true
  const ui = await start($)
  await pressEditor(ui)
  await until(ui, /^編集画面を公開しましたが、URL を受け取れませんでした$/)
  await w.clock.advance(30_000)
  expect([w.files.has(RECORD), w.calls.map(c => `${c.tool}.${c.action}`), w.draft.doc]).toEqual([false, ['Artifact.publish'], null])
  w.noUrl = false
  await pressEditor(ui)
  await until(ui, /編集画面を開きました。保存すると/)
  const publishes = w.calls.filter(c => c.action === 'publish').map(c => c.input)
  expect([publishes.length, publishes.every(p => p.url === undefined), JSON.parse(w.files.get(RECORD)!).url]).toEqual([2, true, 'https://claude.ai/artifact/NEW1'])
  await ui.unmount()
})

test('「画面で編集」で読んだ下書きの答えにバージョン番号が無いときは、読めないとして「作り直す」を出し、下書きもファイルも変えない', async ($, on) => {
  const edited = [{ label: '挨拶2', send: 'hello' }]
  const draft = { version: 3, data: { base: await sha(FILE), items: edited } }
  const w = world(on, { file: FILE, ...(await current()), draft })
  w.noVersion = true
  const ui = await start($)
  await pressEditor(ui)
  await until(ui, /^下書きを読めませんでした（読み込みの結果に、下書きのバージョン番号がありません）$/)
  await w.clock.settle()
  expect([w.draft.doc, w.files.get(PATH), w.calls.filter(c => c.tool === 'ArtifactData').map(c => c.action), w.calls.some(c => c.action === 'open')]).toEqual([draft, FILE, ['get', 'get'], false])
  expect(await ui.find({ key: 'editor:notice:remake' })).not.toBe(undefined)
  await ui.unmount()
})

test('「画面で編集」の終わりに watch を書けないときは通知し、それでも busy を放す', async ($, on) => {
  const w = world(on, { file: FILE, ...(await current()) })
  let refused = false
  on('state.set', (_, e, next) => (refused && e.plugin === 'prompt-bookmarks' && e.key === 'watch' ? { deny: 'refused' } : next(e)))
  const ui = await start($)
  refused = true
  await pressEditor(ui)
  await until(ui, told('自動反映を始められませんでした', 'refused', '。編集画面で保存した内容は、次に「画面で編集」を押したときに取り込みます'))
  await w.clock.settle()
  expect(await pageButton(ui)).toBe('画面で編集')
  await ui.unmount()
})

test('ツールの一覧が無いままのセッションの始め直しでも、作業中の「画面で編集」が残した busy を放す', async ($, on) => {
  const w = world(on, { file: FILE, ...(await current()) })
  const ui = await start($)
  let let_go = () => {}
  w.held = new Promise(r => (let_go = r))
  await pressEditor(ui)
  await w.clock.settle()
  expect(await pageButton(ui)).toBe('準備中…')
  w.noTools = true
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  expect((await ui.find({ key: 'editor:page' }))?.props.label).toBe('画面で編集')
  w.held = undefined
  let_go()
  await until(ui, /編集画面を開きました/)
  await ui.unmount()
})

test('作業中（準備中…）にもう一度押した「画面で編集」は捨て、公開も下書きを置くのも開くのも 1 回だけ', async ($, on) => {
  const w = world(on, { file: FILE })
  const ui = await start($)
  let let_go = () => {}
  w.held = new Promise(r => (let_go = r))
  await pressEditor(ui)
  await w.clock.settle()
  expect(await pageButton(ui)).toBe('準備中…')
  await ui.press({ key: 'editor:page' })
  await w.clock.advance(1000)
  w.held = undefined
  let_go()
  await until(ui, /編集画面を開きました。保存すると/)
  // 2 回目の押下が 1 回目を待つ作りなら、この間に動く。
  await w.clock.advance(1000)
  expect(w.calls.map(c => `${c.tool}.${c.action}`)).toEqual(['Artifact.publish', 'ArtifactData.get', 'ArtifactData.set', 'Artifact.open'])
  await ui.unmount()
})

test('編集画面を開けたときも、別のマシンで開くことがあるので、ページの URL を添える', async ($, on) => {
  const w = world(on, { file: FILE, ...(await current()) })
  const ui = await start($)
  await pressEditor(ui)
  await until(ui, /編集画面を開きました。保存すると/)
  expect((await rowText(ui, 'editor:notice'))?.includes('ブラウザに出ないときは https://claude.ai/artifact/P1 を開いてください')).toBe(true)
  await ui.unmount()
})

test('編集画面を開けなかったときはそう通知し、手で開く URL を添える', async ($, on) => {
  world(on, { file: FILE, ...(await current()), deny: ['Artifact.open'] })
  const ui = await start($)
  await pressEditor(ui)
  await until(ui, /編集画面を開けませんでした/)
  expect((await rowText(ui, 'editor:notice'))?.includes('https://claude.ai/artifact/P1 をブラウザで開いてください')).toBe(true)
  await ui.unmount()
})

test('CLAUDE_CONFIG_DIR があると、editor.json とページのファイルをその下に置く', async ($, on) => {
  const w = world(on, { files: new Map([['/conf/prompt-bookmarks/bookmarks.toml', FILE]]), env: { CLAUDE_CONFIG_DIR: '/conf' } })
  const ui = await start($)
  await pressEditor(ui)
  await until(ui, /編集画面を開きました。保存すると/)
  const publish = w.calls.find(c => c.action === 'publish')!.input
  expect([JSON.parse(w.files.get('/conf/prompt-bookmarks/editor.json') ?? 'null')?.url, String(publish.file_path).startsWith('/conf/prompt-bookmarks/page-'), w.files.has(RECORD)]).toEqual(['https://claude.ai/artifact/NEW1', true, false])
  await ui.unmount()
})

test('PROMPT_BOOKMARKS_EDITOR_FILE があると、CLAUDE_CONFIG_DIR より優先して editor.json とページのファイルをその横に置き、ブックマークのファイルは動かさない', async ($, on) => {
  const at = '/conf/prompt-bookmarks/bookmarks.toml'
  const w = world(on, { files: new Map([[at, FILE]]), env: { CLAUDE_CONFIG_DIR: '/conf', PROMPT_BOOKMARKS_EDITOR_FILE: '/try/editor.json' } })
  const ui = await start($)
  await pressEditor(ui)
  await until(ui, /編集画面を開きました。保存すると/)
  const publish = w.calls.find(c => c.action === 'publish')!.input
  expect([w.files.has('/try/editor.json'), w.files.has('/conf/prompt-bookmarks/editor.json'), String(publish.file_path).startsWith('/try/page-'), w.draft.doc?.data]).toEqual([true, false, true, { base: await sha(FILE), items: ITEMS }])
  await ui.unmount()
})

test('JSON として読めない editor.json は、パスを添えて編集画面の行で通知し、何も公開しない', async ($, on) => {
  const w = world(on, { files: new Map([[PATH, FILE], [RECORD, '{']]) })
  const ui = await start($)
  await pressEditor(ui)
  await until(ui, /^\/h\/\.claude\/prompt-bookmarks\/editor\.json を読めません（JSON として読めません）$/)
  expect([w.calls, await pageButton(ui)]).toEqual([[], '画面で編集'])
  await ui.unmount()
})

test('editor.json を書けなかった後の「画面で編集」は、同じページのファイルを url 無しで公開し直し、セッションの中では同じページになる', async ($, on) => {
  const w = world(on, { file: FILE })
  w.unwritable.add(RECORD)
  const ui = await start($)
  await pressEditor(ui)
  await until(ui, /^記録（editor.json）を書けませんでした/)
  await pressEditor(ui)
  await until(ui, /^記録（editor.json）を書けませんでした（.+）。編集画面は https:\/\/claude.ai\/artifact\/NEW1 に公開してあります$/)
  const publishes = w.calls.filter(c => c.action === 'publish').map(c => c.input)
  expect([publishes.length, publishes.every(p => p.url === undefined), publishes[0]?.file_path === publishes[1]?.file_path]).toEqual([2, true, true])
  await ui.unmount()
})

test('最初に下書きを置くのがツールに拒否されると、そう通知してそこで止まり、 watch を残さない', async ($, on) => {
  const w = world(on, { file: FILE, deny: ['ArtifactData.set'] })
  const ui = await start($)
  await pressEditor(ui)
  await until(ui, editorDenied('ArtifactData', 'set'))
  const calls = w.calls.length
  await w.clock.advance(30_000)
  expect([w.calls.length, w.draft.doc, w.calls.some(c => c.action === 'open')]).toEqual([calls, null, false])
  await ui.unmount()
})

test('「画面で編集」の途中の拒否の理由が空白だけなら、理由の括弧ごと省く', async ($, on) => {
  world(on, { file: FILE, deny: ['Artifact.publish'], refusal: ' ' })
  const ui = await start($)
  await pressEditor(ui)
  await until(ui, /^編集画面を用意できませんでした。claude\.ai につなぐツール（Artifact の publish）が拒否されました$/)
  await ui.unmount()
})

const ASK = 'editor:notice:ask'
const CLOSE = 'editor:notice:close'

// 通知ごとの「Claude に聞く」の有無の代表。shown は待つ通知、buttons は通知の行のボタンの並び。
const NOTICES: [string, (on: On) => Promise<World>, RegExp, string[]][] = [
  ['ツールの拒否', async on => world(on, { file: FILE, deny: ['Artifact.publish'] }), editorDenied('Artifact', 'publish'), [ASK, CLOSE]],
  ['下書きを読めない', async on => world(on, { file: FILE, record: recordOf() }), /^下書きを読めませんでした/, ['editor:notice:remake', ASK, CLOSE]],
  ['新しいバージョンを公開できない', async on => failingRepublish(on, 3), /^編集画面の新しいバージョンを公開できませんでした/, [ASK, CLOSE]],
  ['mod のページのファイルを読めない', async on => {
    const w = world(on, { file: FILE })
    w.unreadable.add('src/editor/page.js')
    return w
  }, told('編集画面を開けませんでした', /EACCES: .+page.js/, ''), [ASK, CLOSE]],
  ['editor.json を JSON として読めない', async on => world(on, { files: new Map([[PATH, FILE], [RECORD, '{']]) }), /editor\.json を読めません/, [ASK, CLOSE]],
  ['記録を書けない', async on => {
    const w = world(on, { file: FILE })
    w.unwritable.add(RECORD)
    return w
  }, /^記録（editor.json）を書けませんでした/, [ASK, CLOSE]],
  ['URL を受け取れない', async on => {
    const w = world(on, { file: FILE })
    w.noUrl = true
    return w
  }, /URL を受け取れませんでした$/, [ASK, CLOSE]],
  ['編集画面を開けた', async on => world(on, { file: FILE, ...(await current()) }), /^編集画面を開きました。保存すると/, [CLOSE]],
  ['ページをブラウザで開けない', async on => world(on, { file: FILE, ...(await current()), deny: ['Artifact.open'] }), /https:\/\/claude.ai\/artifact\/P1 をブラウザで開いてください/, [CLOSE]],
  ['ファイルにエラーか警告がある', async on => world(on, { file: FILE + 'z = 1\n', record: recordOf() }), /エラーか警告があるので/, [CLOSE]],
  ['前の下書きを取り込めない', async on => world(on, { file: FILE, ...(await current()), draft: { version: 3, data: { base: await sha(FILE), items: TWICE } } }), /前の下書きは取り込めないので/, ['editor:notice:redraft', CLOSE]],
]

for (const [what, setup, shown, buttons] of NOTICES) {
  test(`「画面で編集」の通知（${what}）の行のボタンは ${buttons.map(b => b.replace('editor:notice:', '')).join('・')} の順`, async ($, on) => {
    await setup(on)
    const ui = await start($)
    await pressEditor(ui)
    await until(ui, shown)
    expect(await noticeButtons(ui)).toEqual(buttons)
    await ui.unmount()
  })
}

test('「Claude に聞く」のボタンの名前は「Claude に聞く」', async ($, on) => {
  world(on, { file: FILE, deny: ['Artifact.publish'] })
  const ui = await start($)
  await pressEditor(ui)
  await until(ui, editorDenied('Artifact', 'publish'))
  expect((await ui.find({ type: 'Button', key: ASK }))?.props.label).toBe('Claude に聞く')
  await ui.unmount()
})

// 公開を拒否させた「画面で編集」の通知の文。
async function deniedNotice(ui: Ui): Promise<string> {
  await pressEditor(ui)
  await until(ui, editorDenied('Artifact', 'publish'))
  return (await ui.find({ type: 'Text', text: editorDenied('Artifact', 'publish') }))!.text
}

test('「Claude に聞く」を押すと、空の入力欄に通知の文を添えた頼みを入れ、送らず、通知は残す', async ($, on) => {
  const w = world(on, { file: FILE, deny: ['Artifact.publish'] })
  const ui = await start($)
  const shown = await deniedNotice(ui)
  await ui.press({ key: ASK })
  expect([w.box, w.submit, w.command]).toEqual([ASK_HEAD + shown, [], []])
  expect([(await ui.find({ type: 'Text', text: editorDenied('Artifact', 'publish') }))?.text, await noticeButtons(ui)]).toEqual([shown, [ASK, CLOSE]])
  await ui.unmount()
})

test('「Claude に聞く」は、入力欄に書きかけがあれば消さずに末尾に足す（書きかけが空白で終わらないときだけ間に空白を入れる）', async ($, on) => {
  const w = world(on, { file: FILE, deny: ['Artifact.publish'] })
  const ui = await start($)
  const shown = await deniedNotice(ui)
  for (const [typed, joined] of [['notes', 'notes '], ['notes ', 'notes '], ['notes\n', 'notes\n']] as const) {
    w.box = typed
    w.cursor = typed.length
    await ui.press({ key: ASK })
    expect([typed, w.box, w.submit]).toEqual([typed, joined + ASK_HEAD + shown, []])
  }
  await ui.unmount()
})

// 退避した文の行の文はボタンの名前（閉じる）で終わるので、それを落とす。
async function heldTexts(ui: Ui): Promise<string[]> {
  return (await ui.findAll({ type: 'Box' })).filter(b => /^held:\d+$/.test(b.key ?? '')).map(b => b.text.replace(/閉じる$/, ''))
}

test('「Claude に聞く」の文を入力欄が拒否すると、退避した文の行にその文を残し、書きかけと通知はそのまま', async ($, on) => {
  const w = world(on, { file: FILE, deny: ['Artifact.publish'] })
  const ui = await start($)
  const shown = await deniedNotice(ui)
  w.box = 'notes'
  w.refusing = true
  await ui.press({ key: ASK })
  expect([w.box, w.submit, await heldTexts(ui), await noticeButtons(ui)]).toEqual(['notes', [], [`入力欄に入れられませんでした: ${ASK_HEAD}${shown}`], [ASK, CLOSE]])
  await ui.unmount()
})

test('穴埋め欄を開いたまま「Claude に聞く」を押すと、先に穴埋め欄を閉じて書きかけを戻し、その後ろに足す', async ($, on) => {
  const w = world(on, { file: FILE, deny: ['Artifact.publish'] })
  const ui = await start($)
  const shown = await deniedNotice(ui)
  w.box = 'notes'
  w.cursor = 2
  await ui.press({ key: 'folder:PR' })
  await ui.press({ key: 'open:PR:issue 要約' })
  expect([w.box, w.panes]).toEqual(['', ['open:placeholders']])
  await ui.press({ key: ASK })
  expect([w.box, w.panes, w.submit, w.command]).toEqual([`notes ${ASK_HEAD}${shown}`, ['open:placeholders', 'close:placeholders'], [], []])
  await ui.unmount()
})
