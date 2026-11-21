import { expect, test } from 'claude-code/testing'

import { WATCH_MS } from '../src/autoimport.ts'
import { A, B, count, current, eventually, FILE, items, noticeText, opened, PATH, POLL, polls, told, TWICE, until, world } from './world.tsx'

// 時計を自動の取り込みの期限の先まで進めるテスト。WATCH_MS 進めると、途中のバーのファイルの
// ポーリングと下書きのポーリングを全部フックに通して回すので、テスト 1 つに 1〜2 秒かかる
// （claude plugin test の既定の上限は 5 秒）。
const LONG = { timeoutMs: 15_000 }

test('watch の期限までブックマークのファイルを読めないと「作り直す」無しで watch を終え、下書きを残して次の「画面で編集」で取り込む', LONG, async ($, on) => {
  const w = world(on, { file: FILE, ...(await current()) })
  const ui = await opened($, w)
  w.save(A)
  w.unreadable.add(PATH)
  await w.clock.advance(WATCH_MS + 2 * POLL)
  await until(ui, told('ブックマークのファイルの読み書きが失敗したまま、自動反映を終えました', /EACCES: .+/, '。下書きは残してあり、次に「画面で編集」を押したときに取り込みます'))
  expect([await ui.find({ type: 'Button', key: 'editor:notice:remake' }), w.draft.doc?.version, count(w, 'delete')]).toEqual([undefined, 2, 0])
  const calls = w.calls.length
  await w.clock.advance(3 * POLL)
  expect(w.calls.length).toBe(calls)
  w.unreadable.delete(PATH)
  await ui.press({ key: 'edit' })
  await ui.press({ key: 'editor:page' })
  await until(ui, /^下書きを取り込みました。編集画面を開きました/)
  expect(items(w)).toEqual(A)
  await ui.unmount()
})

test('ブックマークのファイルを読めない間の保存も、ほかの保存と同じく watch の期限を延ばす', LONG, async ($, on) => {
  const w = world(on, { file: FILE, ...(await current()) })
  const ui = await opened($, w)
  w.unreadable.add(PATH)
  w.save(A)
  await w.clock.advance(WATCH_MS / 2)
  w.save(B)
  await w.clock.advance(WATCH_MS / 2 + 2 * POLL)
  expect(await noticeText(ui)).toContain('続けて失敗しています')
  const gets = count(w, 'get')
  await w.clock.advance(POLL)
  expect(count(w, 'get')).toBeGreaterThan(gets)
  await w.clock.advance(WATCH_MS / 2)
  await until(ui, /失敗したまま、自動反映を終えました/)
  expect(w.draft.doc?.data.items).toEqual(B)
  await ui.unmount()
})

test('watch の期限まで下書きの読み込みが失敗し続けると、目立つ通知と「作り直す」で watch を終える', LONG, async ($, on) => {
  const w = world(on, { file: FILE, ...(await current()) })
  const ui = await opened($, w)
  w.failing.add('get')
  await w.clock.advance(WATCH_MS + POLL)
  await until(ui, /下書きの読み込みが失敗したまま、自動反映を終えました/)
  expect(!!(await ui.find({ type: 'Button', key: 'editor:notice:remake' }))).toBe(true)
  const calls = w.calls.length
  await w.clock.advance(3 * POLL)
  expect([w.calls.length, w.draft.doc?.version]).toEqual([calls, 1])
  await ui.unmount()
})

test('watch の期限の直後の 1 回の失敗では watch を終えず、次に通った読み込みで下書きを消す', LONG, async ($, on) => {
  const w = world(on, { file: FILE, ...(await current()) })
  const ui = await opened($, w)
  // 最初のポーリングの 1 回が、置いた下書きを新しいものとして読むので、期限は押下から
  // WATCH_MS + POLL 後になる。この 2 つの advance の後のポーリングが、期限を過ぎた最初のポーリング。
  await w.clock.advance(POLL)
  await w.clock.advance(WATCH_MS - POLL)
  expect(w.draft.doc?.version).toBe(1)
  w.failing.add('get')
  await w.clock.advance(POLL)
  expect([w.draft.doc?.version, count(w, 'delete'), await ui.find({ type: 'Button', key: 'editor:notice:remake' })]).toEqual([1, 0, undefined])
  w.failing.delete('get')
  await w.clock.advance(POLL)
  await eventually(() => expect([w.draft.doc, w.calls.find(c => c.action === 'delete')?.input.if_version]).toEqual([null, 1]))
  await ui.unmount()
})

test('watch の期限に、ファイルと合っている下書きは消し、何も通知せずに watch を終える', LONG, async ($, on) => {
  const w = world(on, { file: FILE, ...(await current()) })
  const ui = await opened($, w)
  await w.clock.advance(WATCH_MS - POLL)
  expect(w.draft.doc?.version).toBe(1)
  await w.clock.advance(2 * POLL)
  await eventually(() => expect(w.draft.doc).toBe(null))
  const calls = w.calls.length
  await w.clock.advance(3 * POLL)
  expect([w.calls.length, await noticeText(ui)]).toEqual([calls, expect.stringContaining('編集画面を開きました')])
  await ui.unmount()
})

test('watch の期限に下書きを消す直前に来た保存は、 watch を続けさせ、次のポーリングで取り込まれる', LONG, async ($, on) => {
  const w = world(on, { file: FILE, ...(await current()) })
  const ui = await opened($, w)
  w.between = () => w.save(A)
  await w.clock.advance(WATCH_MS + POLL)
  await eventually(() => expect([count(w, 'delete'), w.draft.doc?.version]).toEqual([1, 2]))
  await w.clock.advance(POLL)
  await until(ui, /^取り込みました$/)
  expect(items(w)).toEqual(A)
  await ui.unmount()
})

test('watch の期限に下書きを消す直前に来た保存は失敗に数えず、その前の 2 回の失敗も通知せず、保存を取り込む', LONG, async ($, on) => {
  const w = world(on, { file: FILE, ...(await current()) })
  const ui = await opened($, w)
  // 期限は上と同じく押下から WATCH_MS + POLL 後。期限の前の最後の 2 回を失敗させ、
  // その次のポーリングが期限を過ぎた最初のポーリング。
  await w.clock.advance(POLL)
  await w.clock.advance(WATCH_MS - 3 * POLL)
  w.failing.add('get')
  await w.clock.advance(2 * POLL)
  w.failing.delete('get')
  w.between = () => w.save(A)
  await w.clock.advance(POLL)
  await eventually(() => expect([count(w, 'delete'), w.draft.doc?.version]).toEqual([1, 2]))
  await w.clock.advance(POLL)
  await until(ui, /^取り込みました$/)
  expect(items(w)).toEqual(A)
  await ui.unmount()
})

test('watch の期限に下書きを消せないことは数えて通知し、目立つ通知と「作り直す」で watch を終える', LONG, async ($, on) => {
  const w = world(on, { file: FILE, ...(await current()) })
  const ui = await opened($, w)
  w.failing.add('delete')
  await w.clock.advance(WATCH_MS)
  await polls(w, 4)
  await until(ui, /下書きの削除が失敗したまま、自動反映を終えました/)
  const calls = w.calls.length
  await w.clock.advance(3 * POLL)
  expect([w.calls.length, count(w, 'delete'), w.draft.doc?.version]).toEqual([calls, 3, 1])
  await ui.unmount()
})

test('watch の期限に、取り込みを待つ下書きは次の「画面で編集」のために残す', LONG, async ($, on) => {
  const w = world(on, { file: FILE, ...(await current()) })
  const ui = await opened($, w)
  w.save(TWICE)
  await w.clock.advance(WATCH_MS)
  await polls(w, 2)
  expect([w.draft.doc?.data.items, count(w, 'delete')]).toEqual([TWICE, 0])
  const calls = w.calls.length
  await polls(w, 3)
  expect(w.calls.length).toBe(calls)
  await ui.unmount()
})

test('新しいバージョンの保存のたびに、 watch の期限が延びる', LONG, async ($, on) => {
  const w = world(on, { file: FILE, ...(await current()) })
  const ui = await opened($, w)
  await w.clock.advance(WATCH_MS - 2 * POLL)
  w.save(A)
  await w.clock.advance(POLL)
  await eventually(() => expect(items(w)).toEqual(A))
  await w.clock.advance(WATCH_MS - 2 * POLL)
  expect(w.draft.doc === null).toBe(false)
  await w.clock.advance(3 * POLL)
  await eventually(() => expect(w.draft.doc).toBe(null))
  await ui.unmount()
})

test('label の両端に空白、send の末尾に改行のある下書きは、ファイルが読むとおりに取り込み、 watch の期限に消えて、取り込み待ちとして残らない', LONG, async ($, on) => {
  const w = world(on, { file: FILE, ...(await current()) })
  const ui = await opened($, w)
  w.save([{ label: 'a ', send: 'hello\n' }])
  await w.clock.advance(POLL)
  await until(ui, /^取り込みました$/)
  expect(items(w)).toEqual([{ label: 'a', send: 'hello' }])
  await w.clock.advance(WATCH_MS + POLL)
  await eventually(() => expect(w.draft.doc).toBe(null))
  await ui.press({ key: 'edit' })
  await ui.press({ key: 'editor:page' })
  await until(ui, /編集画面を開きました。保存すると/)
  expect(await noticeText(ui)).not.toContain('前の下書きは取り込めない')
  expect(w.draft.doc?.data.items).toEqual([{ label: 'a', send: 'hello' }])
  await ui.unmount()
})
