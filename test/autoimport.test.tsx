import { expect, test, type Engine } from 'claude-code/testing'

import { encode } from '../src/bookmarks.ts'
import { A, autoDenied, B, count, current, eventually, FILE, ITEMS, items, noticeButtons, noticeText, opened, PATH, POLL, polls, RECORD, sha, start, told, TWICE, until, world, type World } from './world.tsx'

test('watch の間にページで保存すると次のポーリングで取り込み、下書きは残して、読んだバージョンを条件に base を書いた中身で rebase する', async ($, on) => {
  const w = world(on, { file: FILE, ...(await current()) })
  const ui = await opened($, w)
  w.save(A)
  await w.clock.advance(POLL)
  await until(ui, /^取り込みました$/)
  const update = w.calls.find(c => c.action === 'update')!.input
  expect([items(w), update.if_version, update.data, w.draft.doc]).toEqual([A, 2, { base: await sha(w.files.get(PATH)!) }, { version: 3, data: { base: await sha(w.files.get(PATH)!), items: A } }])
  expect(count(w, 'delete')).toBe(0)
  await ui.unmount()
})

// JSON.stringify は U+2028・U+2029 をエスケープしないので、偽の get の文の JSON の行に
// そのまま入る。
test('ページで保存した下書きの文字列に U+2028・U+2029 があっても、次のポーリングで取り込む', async ($, on) => {
  const w = world(on, { file: FILE, ...(await current()) })
  const ui = await opened($, w)
  const saved = [{ label: '挨拶 二', send: 'hello world' }, ITEMS[1]!]
  w.save(saved)
  await w.clock.advance(POLL)
  await until(ui, /^取り込みました$/)
  expect([items(w), w.draft.doc]).toEqual([saved, { version: 3, data: { base: await sha(w.files.get(PATH)!), items: saved } }])
  await ui.unmount()
})

test('自動の取り込みは取り込んだ後も続き、ページの次の保存も取り込む', async ($, on) => {
  const w = world(on, { file: FILE, ...(await current()) })
  const ui = await opened($, w)
  w.save(A)
  await w.clock.advance(POLL)
  await eventually(() => expect(w.draft.doc?.version).toBe(3))
  w.save(B)
  await w.clock.advance(POLL)
  await eventually(async () => expect([items(w), w.draft.doc?.data.base]).toEqual([B, await sha(w.files.get(PATH)!)]))
  await ui.unmount()
})

test('自動の取り込みは新しいものが無ければ何も書かない（同じバージョンの読み直し、ファイルと同じ項目の保存）', async ($, on) => {
  const w = world(on, { file: FILE, ...(await current()) })
  const ui = await opened($, w)
  await w.clock.advance(3 * POLL)
  w.save(ITEMS)
  await w.clock.advance(3 * POLL)
  expect([w.files.get(PATH), count(w, 'update'), count(w, 'delete'), w.draft.doc?.version]).toEqual([FILE, 0, 0, 2])
  expect(await noticeText(ui)).toContain('編集画面を開きました')
  await ui.unmount()
})

test('ファイルの決まりに反する下書きは、自動の取り込みがバージョンごとに 1 回だけ通知し、直して保存すれば取り込む', async ($, on) => {
  const w = world(on, { file: FILE, ...(await current()) })
  const ui = await opened($, w)
  w.save(TWICE)
  await w.clock.advance(POLL)
  await until(ui, /取り込めませんでした。編集画面で直して保存してください/)
  await ui.press({ key: 'editor:notice:close' })
  await w.clock.advance(3 * POLL)
  expect([await ui.find({ key: 'editor:notice' }), w.files.get(PATH)]).toEqual([undefined, FILE])
  w.save(A)
  await w.clock.advance(POLL)
  await until(ui, /^取り込みました$/)
  expect(items(w)).toEqual(A)
  await ui.unmount()
})

test('自動の取り込みが通知した不備は同じバージョンを読み直す間は残り、不備の無い後のバージョンで取り込むものが無ければ消える', async ($, on) => {
  const w = world(on, { file: FILE, ...(await current()) })
  const ui = await opened($, w)
  w.save(TWICE)
  await w.clock.advance(POLL)
  await until(ui, /取り込めませんでした。編集画面で直して保存してください/)
  await w.clock.advance(3 * POLL)
  expect(await noticeText(ui)).toContain('取り込めませんでした')
  w.save(ITEMS)
  await w.clock.advance(POLL)
  await eventually(async () => expect(await ui.find({ key: 'editor:notice' })).toBe(undefined))
  expect([w.files.get(PATH), count(w, 'update')]).toEqual([FILE, 0])
  w.save([{ label: 'a', send: 'b', run: 'x' }])
  await w.clock.advance(POLL)
  await until(ui, /下書きを取り込めませんでした/)
  w.save(ITEMS)
  await w.clock.advance(POLL)
  await eventually(async () => expect(await ui.find({ key: 'editor:notice' })).toBe(undefined))
  const warned = FILE + 'z = 1\n'
  w.edit(warned)
  w.draft.doc = { version: w.draft.doc!.version + 1, data: { base: await sha(warned), items: A } }
  await w.clock.advance(POLL)
  await until(ui, /にエラーか警告があるので、取り込めませんでした/)
  w.save(ITEMS)
  await w.clock.advance(POLL)
  await eventually(async () => expect(await ui.find({ key: 'editor:notice' })).toBe(undefined))
  expect(w.files.get(PATH)).toBe(warned)
  await ui.unmount()
})

test('自動の取り込みは mod の受けない形の下書きを読むとそう通知し、「捨てて作り直す」を出す', async ($, on) => {
  const w = world(on, { file: FILE, ...(await current()) })
  const ui = await opened($, w)
  w.save([{ label: 'a', send: 'b', run: 'x' }])
  await w.clock.advance(POLL)
  await until(ui, /下書きを取り込めませんでした（1 番目の項目に余計なキーがあります: run）/)
  expect([w.files.get(PATH), !!(await ui.find({ type: 'Button', key: 'editor:notice:redraft' }))]).toEqual([FILE, true])
  await ui.unmount()
})

test('下書きを作った後にファイルが変わると、自動の取り込みは読んだバージョンを条件に下書きを消し、そう通知して終わる', async ($, on) => {
  const w = world(on, { file: FILE, ...(await current()) })
  const ui = await opened($, w)
  const edited = FILE.replace('"hello"', '"hello by hand"')
  w.edit(edited)
  w.save(A)
  await w.clock.advance(POLL)
  await until(ui, /下書きを作った後にファイルが変わったので、取り込みませんでした/)
  expect([w.files.get(PATH), w.draft.doc, w.calls.find(c => c.action === 'delete')!.input.if_version]).toEqual([edited, null, 2])
  const calls = w.calls.length
  await w.clock.advance(3 * POLL)
  expect(w.calls.length).toBe(calls)
  await ui.unmount()
})

test('下書きを作った後に変わったファイルは、今は問題があっても、自動の取り込みが変わったファイルとして扱う', async ($, on) => {
  const w = world(on, { file: FILE, ...(await current()) })
  const ui = await opened($, w)
  const edited = FILE + 'z = 1\n'
  w.edit(edited)
  w.save(A)
  await w.clock.advance(POLL)
  await until(ui, /下書きを作った後にファイルが変わったので、取り込みませんでした/)
  expect([w.files.get(PATH), w.draft.doc]).toEqual([edited, null])
  await ui.unmount()
})

test('ブックマークのファイルを読めない間も、自動の取り込みは mod の受けない形の下書きをその形の不備として通知する', async ($, on) => {
  const w = world(on, { file: FILE, ...(await current()) })
  const ui = await opened($, w)
  w.unreadable.add(PATH)
  w.save([{ label: 'a', send: 'b', run: 'x' }])
  await w.clock.advance(POLL)
  await until(ui, /^下書きを取り込めませんでした（1 番目の項目に余計なキーがあります: run）$/)
  await ui.unmount()
})

// watch を書けなかった押下は、前の watch を続けたまま、書けなかったことを
// 編集画面の行に出す。
test('通知した不備を取り消した後は、取り込むものの無いバージョンが来ても、自動の取り込みは行の通知（自動反映を始められなかった）を残す', async ($, on) => {
  const w = world(on, { file: FILE, ...(await current()) })
  let refused = false
  on('state.set', (_, e, next) => (refused && e.plugin === 'prompt-bookmarks' && e.key === 'watch' ? { deny: 'refused' } : next(e)))
  const ui = await opened($, w)
  w.save(TWICE)
  await w.clock.advance(POLL)
  await until(ui, /取り込めませんでした。編集画面で直して保存してください/)
  w.save(ITEMS)
  await w.clock.advance(POLL)
  await eventually(async () => expect(await ui.find({ key: 'editor:notice' })).toBe(undefined))
  refused = true
  await ui.press({ key: 'edit' })
  await ui.press({ key: 'editor:page' })
  await until(ui, /^自動反映を始められませんでした/)
  await w.clock.settle()
  refused = false
  const gets = count(w, 'get')
  w.save(ITEMS)
  await w.clock.advance(POLL)
  await eventually(() => expect(count(w, 'get')).toBe(gets + 1))
  await w.clock.settle()
  expect(await noticeText(ui)).toContain('自動反映を始められませんでした')
  await ui.unmount()
})

test('ポーリングの 1 回の読み込みと書き込みの間に変わったファイルは、変わったファイルとして扱い、上書きしない', async ($, on) => {
  const w = world(on, { file: FILE, ...(await current()) })
  const ui = await opened($, w)
  const later = FILE.replace('"hello"', '"hello again"')
  w.save(A)
  w.replaceOnRead = later
  await w.clock.advance(POLL)
  await until(ui, /下書きを作った後にファイルが変わったので、取り込みませんでした/)
  expect([w.files.get(PATH), w.draft.doc]).toEqual([later, null])
  await ui.unmount()
})

test('変わったファイルの下書きを消す直前に来た保存は、 watch を終えずに次のポーリングで判断する', async ($, on) => {
  const w = world(on, { file: FILE, ...(await current()) })
  const ui = await opened($, w)
  const edited = FILE.replace('"hello"', '"hello by hand"')
  w.edit(edited)
  w.save(A)
  w.between = () => w.save(B)
  await w.clock.advance(POLL)
  await eventually(() => expect([w.draft.doc?.data.items, count(w, 'delete')]).toEqual([B, 1]))
  await w.clock.advance(POLL)
  await until(ui, /下書きを作った後にファイルが変わったので、取り込みませんでした/)
  expect([w.files.get(PATH), w.draft.doc, w.calls.filter(c => c.action === 'delete').map(c => c.input.if_version)]).toEqual([edited, null, [2, 3]])
  await ui.unmount()
})

test('ほかのセッションが先に取り込んだ下書き（ファイルが同じ項目を持ち、base はまだ古い）は、自動の取り込みがそのまま残す', async ($, on) => {
  const w = world(on, { file: FILE, ...(await current()) })
  const ui = await opened($, w)
  w.save(A)
  w.edit(encode(A))
  await w.clock.advance(POLL)
  expect([w.draft.doc?.version, count(w, 'delete'), count(w, 'update')]).toEqual([2, 0, 0])
  expect(await noticeText(ui)).toContain('編集画面を開きました')
  await ui.unmount()
})

test('ブックマークのファイルを読めないのは下書きの失敗と同じく数え、3 回目に控えめに通知して下書きを残し、通ったポーリングで取り込む', async ($, on) => {
  const w = world(on, { file: FILE, ...(await current()) })
  const ui = await opened($, w)
  w.save(A)
  w.unreadable.add(PATH)
  await w.clock.advance(2 * POLL)
  expect(await noticeText(ui)).toContain('編集画面を開きました')
  await w.clock.advance(POLL)
  await until(ui, told('ブックマークのファイルの読み書きが続けて失敗しています', /EACCES: .+/, '。自動反映は続けています'))
  expect([w.draft.doc?.version, w.files.get(PATH)]).toEqual([2, FILE])
  w.unreadable.delete(PATH)
  await w.clock.advance(POLL)
  await until(ui, /^取り込みました$/)
  expect(items(w)).toEqual(A)
  await ui.unmount()
})

test('ブックマークのファイルを書けないのも同じく数えて通知し、書けるようになれば取り込む', async ($, on) => {
  const w = world(on, { file: FILE, ...(await current()) })
  const ui = await opened($, w)
  w.save(A)
  w.unwritable.add(PATH)
  await polls(w, 3)
  await until(ui, told('ブックマークのファイルの読み書きが続けて失敗しています', /EACCES: .+/))
  expect([w.draft.doc?.version, w.files.get(PATH)]).toEqual([2, FILE])
  w.unwritable.delete(PATH)
  await w.clock.advance(POLL)
  await until(ui, /^取り込みました$/)
  await ui.unmount()
})

test('ポーリングの 1 回で記録（editor.json）を読めないのも数え、記録の失敗として別に通知する', async ($, on) => {
  const w = world(on, { file: FILE, ...(await current()) })
  const ui = await opened($, w)
  w.unreadable.add(RECORD)
  await w.clock.advance(3 * POLL)
  await until(ui, told('記録（editor.json）の読み込みが続けて失敗しています', /EACCES: .+/))
  w.unreadable.delete(RECORD)
  await w.clock.advance(POLL)
  await eventually(async () => expect(await ui.find({ key: 'editor:notice' })).toBe(undefined))
  await ui.unmount()
})

test('ほかで消えた下書きは、何も通知せずに watch を終える', async ($, on) => {
  const w = world(on, { file: FILE, ...(await current()) })
  const ui = await opened($, w)
  w.draft.doc = null
  await w.clock.advance(POLL)
  const calls = w.calls.length
  await w.clock.advance(3 * POLL)
  expect([w.calls.length, await noticeText(ui)]).toEqual([calls, expect.stringContaining('編集画面を開きました')])
  await ui.unmount()
})

test('自動の取り込みは下書きの読み込みの失敗を 2 回までは通知せず、3 回目に控えめに通知し、次に通った読み込みで取り消す', async ($, on) => {
  const w = world(on, { file: FILE, ...(await current()) })
  const ui = await opened($, w)
  w.failing.add('get')
  await w.clock.advance(2 * POLL)
  expect(await noticeText(ui)).toContain('編集画面を開きました')
  await w.clock.advance(POLL)
  await until(ui, /下書きの読み込みが続けて失敗しています（下書きを読めませんでした（fetch failed））。自動反映は続けています/)
  expect((await ui.find({ type: 'Text', text: /続けて失敗しています/ }))?.props.dimColor).toBe(true)
  w.failing.delete('get')
  w.save(A)
  await w.clock.advance(POLL)
  await until(ui, /^取り込みました$/)
  w.failing.add('get')
  await w.clock.advance(3 * POLL)
  await until(ui, /続けて失敗しています/)
  w.failing.delete('get')
  await w.clock.advance(POLL)
  await eventually(async () => expect(await ui.find({ key: 'editor:notice' })).toBe(undefined))
  await ui.unmount()
})

test('ポーリングの 1 回で読んだ下書きにバージョン番号が無いときは読み込みの失敗として数え、ファイルも下書きも書かない', async ($, on) => {
  const w = world(on, { file: FILE, ...(await current()) })
  const ui = await opened($, w)
  w.save(A)
  w.noVersion = true
  const draft = w.draft.doc
  await polls(w, 3)
  await until(ui, /下書きの読み込みが続けて失敗しています（下書きを読めませんでした（読み込みの結果に、下書きのバージョン番号がありません））。自動反映は続けています/)
  expect([items(w), w.draft.doc, count(w, 'update'), count(w, 'set'), count(w, 'delete')]).toEqual([ITEMS, draft, 0, 1, 0])
  await ui.unmount()
})

test('rebase がページからの保存に当たると読み直し、その保存は次のポーリングで取り込む', async ($, on) => {
  const w = world(on, { file: FILE, ...(await current()) })
  const ui = await opened($, w)
  w.save(A)
  w.between = () => w.save(B)
  await w.clock.advance(POLL)
  await eventually(async () => expect(w.draft.doc).toEqual({ version: 4, data: { base: await sha(encode(A)), items: B } }))
  expect([items(w), w.calls.filter(c => c.action === 'update').map(c => c.input.if_version)]).toEqual([A, [2, 3]])
  await w.clock.advance(POLL)
  await eventually(async () => expect([items(w), w.draft.doc?.data.base]).toEqual([B, await sha(encode(B))]))
  await ui.unmount()
})

test('rebase の 2 回の試みとも保存に当たると rebase を残し、次のポーリングで最後の保存を取り込む', async ($, on) => {
  const w = world(on, { file: FILE, ...(await current()) })
  const ui = await opened($, w)
  const C = [{ label: '挨拶4', send: 'hello' }]
  w.save(A)
  w.between = () => {
    w.save(B)
    w.between = () => w.save(C)
  }
  await w.clock.advance(POLL)
  await until(ui, /^取り込みました$/)
  expect([items(w), w.calls.filter(c => c.action === 'update').map(c => c.input.if_version)]).toEqual([A, [2, 3]])
  await w.clock.advance(POLL)
  await eventually(async () => expect([items(w), w.draft.doc?.data.base]).toEqual([C, await sha(encode(C))]))
  await ui.unmount()
})

test('失敗した rebase は残して次のポーリングの最初に行い、間に来た保存を変わったファイルと取り違えない', async ($, on) => {
  const w = world(on, { file: FILE, ...(await current()) })
  const ui = await opened($, w)
  w.save(A)
  w.failing.add('update')
  await w.clock.advance(POLL)
  await until(ui, /^取り込みました$/)
  expect([items(w), w.draft.doc?.data.base]).toEqual([A, await sha(FILE)])
  w.failing.delete('update')
  w.save(B)
  await w.clock.advance(POLL)
  await eventually(async () => expect([items(w), w.draft.doc?.data.base, count(w, 'delete')]).toEqual([B, await sha(encode(B)), 0]))
  await ui.unmount()
})

test('rebase に失敗したまま、次のポーリングより先に「画面で編集」を押しても、その後のページの保存を変わったファイルの下書きとして捨てずに取り込む', async ($, on) => {
  const w = world(on, { file: FILE, ...(await current()) })
  const ui = await opened($, w)
  w.save(A)
  w.failing.add('update')
  await w.clock.advance(POLL)
  await until(ui, /^取り込みました$/)
  expect([items(w), w.draft.doc?.data.base]).toEqual([A, await sha(FILE)])
  w.failing.delete('update')
  await ui.press({ key: 'edit' })
  await ui.press({ key: 'editor:page' })
  await until(ui, /編集画面を開きました/)
  await w.clock.settle()
  const deletes = count(w, 'delete')
  w.save(B)
  await polls(w, 2)
  expect([items(w), w.draft.doc?.data.items, count(w, 'delete')]).toEqual([B, B, deletes])
  expect(await noticeText(ui)).not.toContain('下書きを作った後にファイルが変わった')
  await ui.unmount()
})

test('rebase に失敗した後、まだ取り込んでいないページの保存があるまま、次のポーリングより先に「画面で編集」を押しても、その保存を捨てずにファイルに取り込む', async ($, on) => {
  const w = world(on, { file: FILE, ...(await current()) })
  const ui = await opened($, w)
  w.save(A)
  w.failing.add('update')
  await w.clock.advance(POLL)
  await until(ui, /^取り込みました$/)
  expect([items(w), w.draft.doc?.data.base]).toEqual([A, await sha(FILE)])
  w.failing.delete('update')
  w.save(B)
  const deletes = count(w, 'delete')
  await ui.press({ key: 'edit' })
  await ui.press({ key: 'editor:page' })
  await until(ui, /編集画面を開きました/)
  await w.clock.settle()
  await polls(w, 2)
  expect([items(w), w.draft.doc?.data.items, count(w, 'delete')]).toEqual([B, B, deletes])
  expect(await noticeText(ui)).not.toContain('下書きを作った後にファイルが変わった')
  await ui.unmount()
})

test('ポーリングの 1 回で取り込んだ後の rebase がツールに拒否されると、取り込んだことと拒否を「Claude に聞く」付きで通知して watch を終え、下書きを残す', async ($, on) => {
  const w = world(on, { file: FILE, ...(await current()), deny: ['ArtifactData.update'] })
  const ui = await opened($, w)
  w.save(A)
  await w.clock.advance(POLL)
  await until(ui, autoDenied('ArtifactData', 'update', true))
  expect(await noticeButtons(ui)).toEqual(['editor:notice:ask', 'editor:notice:close'])
  expect([items(w), w.draft.doc]).toEqual([A, { version: 2, data: { base: await sha(FILE), items: A } }])
  const calls = w.calls.length
  await w.clock.advance(3 * POLL)
  expect(w.calls.length).toBe(calls)
  await ui.unmount()
})

// world は deny を呼び出しのたびに読むので、押下の後に足すと、次のポーリングから拒否する。
test('ポーリングの 1 回で下書きの読み込みがツールに拒否されると、そう通知して watch を終え、下書きを残す', async ($, on) => {
  const deny: string[] = []
  const w = world(on, { file: FILE, ...(await current()), deny })
  const ui = await opened($, w)
  w.save(A)
  deny.push('ArtifactData.get')
  await w.clock.advance(POLL)
  await until(ui, autoDenied('ArtifactData', 'get'))
  expect(await noticeButtons(ui)).toEqual(['editor:notice:ask', 'editor:notice:close'])
  const calls = w.calls.length
  await w.clock.advance(3 * POLL)
  expect([w.calls.length, items(w), w.draft.doc?.version]).toEqual([calls, ITEMS, 2])
  await ui.unmount()
})

async function owing($: Engine, w: World) {
  const ui = await opened($, w)
  const C = [{ label: '挨拶4', send: 'hello' }]
  w.save(A)
  w.between = () => {
    w.save(B)
    w.between = () => w.save(C)
  }
  await w.clock.advance(POLL)
  await until(ui, /^取り込みました$/)
  return { ui, C }
}

test('残した rebase をやり直すポーリングで読み込みがツールに拒否されると、そう通知して watch を終える', async ($, on) => {
  const deny: string[] = []
  const w = world(on, { file: FILE, ...(await current()), deny })
  const { ui, C } = await owing($, w)
  deny.push('ArtifactData.get')
  const before = w.calls.length
  await w.clock.advance(POLL)
  await until(ui, autoDenied('ArtifactData', 'get'))
  const calls = w.calls.length
  await w.clock.advance(3 * POLL)
  expect([w.calls.length, w.calls.slice(before).map(c => c.action), items(w), w.draft.doc]).toEqual([calls, ['get'], A, { version: 4, data: { base: await sha(FILE), items: C } }])
  await ui.unmount()
})

test('残した rebase のやり直しがツールに拒否されると、そのポーリングはそこで止まって下書きの中身を読まず、取り込んだとは書かずに通知して watch を終える', async ($, on) => {
  const deny: string[] = []
  const w = world(on, { file: FILE, ...(await current()), deny })
  const { ui, C } = await owing($, w)
  deny.push('ArtifactData.update')
  const before = w.calls.length
  await w.clock.advance(POLL)
  await until(ui, autoDenied('ArtifactData', 'update'))
  const calls = w.calls.length
  await w.clock.advance(3 * POLL)
  expect([w.calls.length, w.calls.slice(before).map(c => c.action), items(w), w.draft.doc]).toEqual([calls, ['get', 'update'], A, { version: 4, data: { base: await sha(FILE), items: C } }])
  await ui.unmount()
})

// claude plugin test はモジュールを読み込み直せないので、ここでは最初の開始のタイマー
// が動き続ける。確かめるのは、state に残った watch と、すぐ見ることだけ。
test('セッションを始め直すと state に残った watch を続け、次のポーリングを待たずにすぐ見る', async ($, on) => {
  const w = world(on, { file: FILE, ...(await current()) })
  const ui = await opened($, w)
  w.save(B)
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  await w.clock.settle()
  await until(ui, /^取り込みました$/)
  expect(items(w)).toEqual(B)
  w.save(A)
  await polls(w, 1)
  expect(items(w)).toEqual(A)
  await ui.unmount()
})

test('セッションの始め直しをまたいだ作業中の「画面で編集」も、終わるときに watch を始め、その後の保存を取り込む', async ($, on) => {
  const w = world(on, { file: FILE, ...(await current()) })
  const ui = await start($)
  let let_go = () => {}
  w.held = new Promise(r => (let_go = r))
  await ui.press({ key: 'edit' })
  await ui.press({ key: 'editor:page' })
  await w.clock.settle()
  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  w.held = undefined
  let_go()
  await until(ui, /編集画面を開きました。保存すると/)
  await w.clock.settle()
  w.save(A)
  await polls(w, 1)
  expect(items(w)).toEqual(A)
  await ui.unmount()
})

test('「画面で編集」を押していないセッションはポーリングで何も呼ばない', async ($, on) => {
  const w = world(on, { file: FILE, ...(await current()), draft: { version: 2, data: { base: await sha(FILE), items: A } } })
  const ui = await start($)
  await w.clock.advance(3 * POLL)
  expect([w.calls, w.files.get(PATH)]).toEqual([[], FILE])
  await ui.unmount()
})

test('「画面で編集」は作業中のポーリングの 1 回を待って捨てられず、「画面で編集」の作業中はポーリングの 1 回を飛ばす', async ($, on) => {
  const w = world(on, { file: FILE, ...(await current()) })
  const ui = await opened($, w)
  let let_go = () => {}
  w.held = new Promise(r => (let_go = r))
  await w.clock.advance(POLL)
  const gets = count(w, 'get')
  await ui.press({ key: 'edit' })
  await ui.press({ key: 'editor:page' })
  await w.clock.advance(500)
  // 待つ間もボタンの文字は変えない。ポーリングの 1 回は本人が押したものではない。
  expect([count(w, 'get'), (await ui.find({ key: 'editor:page' }))?.props.label]).toEqual([gets, '画面で編集'])
  w.held = undefined
  let_go()
  await w.clock.advance(200)
  await until(ui, /編集画面を開きました。保存すると/)
  expect(count(w, 'get')).toBeGreaterThan(gets)
  w.held = new Promise(r => (let_go = r))
  await ui.press({ key: 'edit' })
  await ui.press({ key: 'editor:page' })
  await w.clock.settle()
  const during = count(w, 'get')
  await w.clock.advance(2 * POLL)
  expect(count(w, 'get')).toBe(during)
  w.held = undefined
  let_go()
  await until(ui, /編集画面を開きました。保存すると/)
  await ui.unmount()
})

test('watch が終わった後にもう一度「画面で編集」を押すと、また watch を始める', async ($, on) => {
  const w = world(on, { file: FILE, ...(await current()) })
  const ui = await opened($, w)
  const edited = FILE.replace('"hello"', '"hello by hand"')
  w.edit(edited)
  w.save(A)
  await w.clock.advance(POLL)
  await until(ui, /下書きを作った後にファイルが変わったので、取り込みませんでした/)
  await ui.press({ key: 'edit' })
  await ui.press({ key: 'editor:page' })
  await until(ui, /編集画面を開きました。保存すると/)
  await w.clock.settle()
  w.save(B)
  await w.clock.advance(POLL)
  await until(ui, /^取り込みました$/)
  expect(items(w)).toEqual(B)
  await ui.unmount()
})

test('変わったファイルの下書きを消すのがツールに拒否されると、そう通知して watch を終え、下書きを残す', async ($, on) => {
  const w = world(on, { file: FILE, ...(await current()), deny: ['ArtifactData.delete'] })
  const ui = await opened($, w)
  w.edit(FILE.replace('"hello"', '"hello by hand"'))
  w.save(A)
  await w.clock.advance(POLL)
  await until(ui, autoDenied('ArtifactData', 'delete'))
  const calls = w.calls.length
  await w.clock.advance(3 * POLL)
  expect([w.calls.length, w.draft.doc?.data.items]).toEqual([calls, A])
  await ui.unmount()
})

test('自動の取り込みは下書きを本人の場所（data/users/me の bookmarks）だけで読み書きする', async ($, on) => {
  const w = world(on, { file: FILE, ...(await current()) })
  const ui = await opened($, w)
  w.save(A)
  await w.clock.advance(POLL)
  await until(ui, /^取り込みました$/)
  const data = w.calls.filter(c => c.tool === 'ArtifactData')
  expect([[...new Set(data.map(c => c.action))].sort(), [...new Set(data.map(c => `${c.input.collection} ${c.input.doc_id}`))]]).toEqual([['get', 'set', 'update'], ['data/users/me bookmarks']])
  await ui.unmount()
})

test('変わったファイルの下書きを消せないときは理由を添えて通知し、 watch を終える', async ($, on) => {
  const w = world(on, { file: FILE, ...(await current()) })
  const ui = await opened($, w)
  w.edit(FILE.replace('"hello"', '"hello by hand"'))
  w.save(A)
  w.failing.add('delete')
  await w.clock.advance(POLL)
  await until(ui, /下書きを作った後にファイルが変わったので、取り込みませんでした。.+。下書きを消せませんでした（fetch failed）$/)
  const calls = w.calls.length
  await w.clock.advance(3 * POLL)
  expect([w.calls.length, w.draft.doc?.data.items]).toEqual([calls, A])
  await ui.unmount()
})

test('自動反映の通知のうち、取り込みました・mod の受けない形の下書き・続いている途中の失敗・ファイルが変わったには「Claude に聞く」を出さない', async ($, on) => {
  const w = world(on, { file: FILE, ...(await current()) })
  const ui = await opened($, w)
  w.save(A)
  await w.clock.advance(POLL)
  await until(ui, /^取り込みました$/)
  expect(await noticeButtons(ui)).toEqual(['editor:notice:close'])
  w.save([{ label: 'a', send: 'b', run: 'x' }])
  await w.clock.advance(POLL)
  await until(ui, /^下書きを取り込めませんでした/)
  expect(await noticeButtons(ui)).toEqual(['editor:notice:redraft', 'editor:notice:close'])
  w.failing.add('get')
  await polls(w, 3)
  await until(ui, /続けて失敗しています/)
  expect(await noticeButtons(ui)).toEqual(['editor:notice:close'])
  w.failing.delete('get')
  w.edit(FILE.replace('"hello"', '"hello by hand"'))
  w.save(B)
  await w.clock.advance(POLL)
  await until(ui, /下書きを作った後にファイルが変わったので、取り込みませんでした/)
  expect(await noticeButtons(ui)).toEqual(['editor:notice:close'])
  await ui.unmount()
})
