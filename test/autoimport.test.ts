import { expect, test } from 'claude-code/testing'

import { CHANGED, cleared, failed, freshWatch, NONE, noticeOf, sameItems, waiting, WATCH_MS } from '../src/autoimport.ts'

const a = { label: 'a', send: 's' }
const b = { label: 'b', folder: 'F', send: 't' }

test('freshWatch は期限を今から WATCH_MS 後にし、次に読む下書きを新しいものとして扱い、残した rebase を持ち越す', () => {
  expect(freshWatch(100, { base: 'h', from: 3 })).toEqual({ until: 100 + WATCH_MS, seen: null, moved: null, failing: 0, unfit: false, rebase: { base: 'h', from: 3 } })
  expect(freshWatch(100).rebase).toBe(null)
})

test('failed は 2 回目までの失敗は通知せず、3 回目に通知し、それより後は通知し直さない', () => {
  let w = freshWatch(0)
  const said: string[] = []
  for (let i = 0; i < 4; i++) {
    const p = failed(w, 10, '下書きの読み込み', 'x')
    said.push(p.outcome.kind)
    w = p.watch!
  }
  expect([said, w.failing]).toEqual([['none', 'none', 'failing', 'none'], 4])
})

test('failed は watch の期限を過ぎても、失敗を通知するポーリングの 1 回になるまで watch を終えない', () => {
  const late = WATCH_MS + 1
  expect(failed(freshWatch(0), late, 'd', 'x')).toEqual({ outcome: NONE, watch: { ...freshWatch(0), failing: 1 } })
  expect(failed({ ...freshWatch(0), failing: 2 }, late, 'd', 'x')).toEqual({ outcome: { kind: 'failing', doing: 'd', why: 'x', over: true, local: false }, watch: null })
  expect(failed({ ...freshWatch(0), failing: 2 }, late, 'f', 'x', true).outcome).toEqual({ kind: 'failing', doing: 'f', why: 'x', over: true, local: true })
  expect(failed({ ...freshWatch(0), failing: 5 }, late, 'd', 'x').watch).toBe(null)
})

test('cleared は通知した失敗の後に通ったポーリングの 1 回で通知を取り消し、ほかに言うことがある 1 回とまた失敗した 1 回では取り消さない', () => {
  const ok = { outcome: NONE, watch: freshWatch(0) }
  expect(cleared(true, ok).outcome).toEqual({ kind: 'recovered' })
  expect(cleared(true, { outcome: NONE, watch: null }).outcome).toEqual({ kind: 'recovered' })
  expect(cleared(false, ok).outcome).toEqual(NONE)
  expect(cleared(true, { outcome: { kind: 'imported' }, watch: freshWatch(0) }).outcome).toEqual({ kind: 'imported' })
  expect(cleared(true, { outcome: NONE, watch: { ...freshWatch(0), failing: 1 } }).outcome).toEqual(NONE)
})

test('sameItems は全部のフィールドを順に比べる', () => {
  expect(sameItems([a, b], [{ ...a }, { ...b }])).toBe(true)
  expect(sameItems([a, b], [b, a])).toBe(false)
  expect(sameItems([b], [{ ...b, folder: undefined }])).toBe(false)
  expect(sameItems([a], [a, b])).toBe(false)
})

test('waiting は今のファイルから作られて違う項目を持つ下書きと、形の違う下書きを、取り込み待ちとする', () => {
  expect(waiting({ base: 'h', items: [a, b] }, 'h', [a])).toBe(true)
  expect(waiting({ base: 'h', items: [a] }, 'h', [a])).toBe(false)
  expect(waiting({ base: 'old', items: [a, b] }, 'h', [a])).toBe(false)
  expect(waiting('下書きがオブジェクトではありません', 'h', [a])).toBe(true)
})

test('noticeOf は途中の通知を控えめに、watch を終えたものを目立つ形と次の手（このマシンのファイルの失敗には無し）と「Claude に聞く」で出し、何も無ければ何も出さない', () => {
  expect(noticeOf(NONE)).toBe(undefined)
  expect(noticeOf({ kind: 'recovered' })).toBe(null)
  expect(noticeOf({ kind: 'imported' })).toEqual({ text: '取り込みました', quiet: true })
  expect(noticeOf({ kind: 'unfit', of: 'shape', why: 'w' })).toEqual({ text: '下書きを取り込めませんでした（w）', quiet: true, act: 'redraft' })
  expect(noticeOf({ kind: 'unfit', of: 'file', why: '/p' })?.text).toBe('/p にエラーか警告があるので、取り込めませんでした。先にファイルを直してください')
  expect(noticeOf({ kind: 'unfit', of: 'rules', why: 'w' })?.text).toBe('取り込めませんでした。編集画面で直して保存してください（w）')
  expect(noticeOf({ kind: 'changed', left: null })).toEqual({ text: CHANGED, quiet: false })
  expect(noticeOf({ kind: 'changed', left: 'gone' })?.text).toBe(`${CHANGED}。下書きを消せませんでした（gone）`)
  expect(noticeOf({ kind: 'failing', doing: '下書きの削除', why: 'w', over: false, local: false })).toEqual({ text: '下書きの削除が続けて失敗しています（w）。自動反映は続けています', quiet: true })
  expect(noticeOf({ kind: 'failing', doing: '下書きの削除', why: 'w', over: true, local: false })).toEqual({ text: '下書きの削除が失敗したまま、自動反映を終えました（w）。編集画面のアーティファクトを消したときは、「作り直す」を押してください', quiet: false, act: 'remake', ask: true })
  expect(noticeOf({ kind: 'failing', doing: 'ファイル', why: 'w', over: false, local: true })).toEqual({ text: 'ファイルが続けて失敗しています（w）。自動反映は続けています', quiet: true })
  expect(noticeOf({ kind: 'failing', doing: 'ファイル', why: 'w', over: true, local: true })).toEqual({ text: 'ファイルが失敗したまま、自動反映を終えました（w）。下書きは残してあり、次に「画面で編集」を押したときに取り込みます', quiet: false, ask: true })
})

const DENIED_TAIL = '。編集画面で保存した内容は、次に「画面で編集」を押したときに取り込みます'

test('noticeOf はツールの拒否を、どのツールのどの操作かと理由を添えて「Claude に聞く」付きで出し、同じ 1 回で取り込んでいたときは頭にそう書く', () => {
  const denial = { tool: 'ArtifactData', action: 'get', why: 'blocked' } as const
  expect(noticeOf({ kind: 'denied', denial, imported: false })).toEqual({ text: `自動反映を止めました。claude.ai につなぐツール（ArtifactData の get）が拒否されました（blocked）${DENIED_TAIL}`, quiet: false, ask: true })
  expect(noticeOf({ kind: 'denied', denial: { ...denial, action: 'update' }, imported: true })?.text).toBe(`取り込みました。自動反映を止めました。claude.ai につなぐツール（ArtifactData の update）が拒否されました（blocked）${DENIED_TAIL}`)
  expect(noticeOf({ kind: 'denied', denial: { ...denial, action: 'delete' }, imported: false })?.text).toBe(`自動反映を止めました。claude.ai につなぐツール（ArtifactData の delete）が拒否されました（blocked）${DENIED_TAIL}`)
})

test('noticeOf はツールの拒否の理由が空か空白だけなら、理由の括弧ごと省く', () => {
  for (const why of ['', ' \n']) {
    expect(noticeOf({ kind: 'denied', denial: { tool: 'ArtifactData', action: 'get', why }, imported: false })?.text).toBe(`自動反映を止めました。claude.ai につなぐツール（ArtifactData の get）が拒否されました${DENIED_TAIL}`)
  }
})

test('noticeOf は、進み具合と成功、下書きやファイルの状態によるもの、続いている途中の失敗には「Claude に聞く」を出さない', () => {
  const outcomes = [
    { kind: 'imported' },
    { kind: 'unfit', of: 'shape', why: 'w' },
    { kind: 'unfit', of: 'file', why: '/p' },
    { kind: 'unfit', of: 'rules', why: 'w' },
    { kind: 'changed', left: null },
    { kind: 'changed', left: 'gone' },
    { kind: 'failing', doing: '下書きの削除', why: 'w', over: false, local: false },
    { kind: 'failing', doing: 'ファイル', why: 'w', over: false, local: true },
  ] as const
  expect(outcomes.map(o => noticeOf(o)).filter(n => n !== null && n !== undefined && 'ask' in n)).toEqual([])
})

test('sameItems は、ラベルとフォルダが同じで本文だけが違う項目も、フォルダだけが違う項目も、違うとみなす', () => {
  expect(sameItems([a, b], [{ ...a, send: 's2' }, b])).toBe(false)
  expect(sameItems([a, b], [a, { ...b, folder: 'G' }])).toBe(false)
  expect(sameItems([a, b], [{ ...a, folder: 'F' }, b])).toBe(false)
})

test('waiting は、今のファイルから作られ、本文だけ違う下書きも、フォルダだけ違う下書き（フォルダへ移す、バーへ戻す）も、取り込み待ちとする', () => {
  expect(waiting({ base: 'h', items: [{ ...a, send: 's2' }, b] }, 'h', [a, b])).toBe(true)
  expect(waiting({ base: 'h', items: [a, { ...b, folder: 'G' }] }, 'h', [a, b])).toBe(true)
  expect(waiting({ base: 'h', items: [a, { label: 'b', send: 't' }] }, 'h', [a, b])).toBe(true)
})
