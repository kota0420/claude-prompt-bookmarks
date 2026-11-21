// 自動の取り込みも使うもの（編集ページの記録と下書きの読み書き、編集画面の行の state）は、
// editor-store.ts と editor-notice.ts に分ける。このファイルが自動の取り込みを import するため。
import type { EngineInterface, RenderElement, RenderInput } from 'claude-code'

import { AFTER_SAVE, freshWatch, waiting, type Pass } from '../src/autoimport.ts'
import { assemble, DECLARATION, deniedText, DRAFT, draftOf, isObject, PAGE_MODULES, PAGE_TEMPLATE, type Denial, type EditorRecord } from '../src/editor.ts'
import { sha256 } from '../src/hash.ts'
import { join, parentDir } from '../src/path.ts'
import { notFilled } from '../src/rules.ts'
import { plain } from '../src/shared.js'
import type { EditorNotice, Rebase, Watch } from '../types'
import { busyNow, claimForPress, importDraft, keepWatch, release, watchNow } from './autoimport/import.ts'
import { closeForm, hold } from './band-state.ts'
import { onBand, pageRowShown } from './band.tsx'
import { editorNow, setEditorNotice, setTools } from './editor-notice.ts'
import { call, editorPath, getDraft, keepRecord, record, type Draft } from './editor-store.ts'
import { snapshot, type Snapshot } from './file.ts'
import { addToBox } from './placeholders.tsx'
import { noticeRow } from './rows.tsx'

type $ = EngineInterface

const PAGE_HASH_CHARS = 16

// 中身から名前を付け、二度と書かない。セッションが公開したファイルが後で変わると、その
// セッションの次のターンでモデルに見せられ、mod にはファイルを消す手段が無い。
async function buildPageFile($: $, unique = ''): Promise<{ ok: true; path: string; local: string } | { ok: false; why: string }> {
  const modules: { path: string; text: string }[] = []
  for (const path of PAGE_MODULES) modules.push({ path, text: await $.fs.read(join($.plugin.root, path)) })
  const html = assemble(await $.fs.read(join($.plugin.root, PAGE_TEMPLATE)), modules)
  if (typeof html !== 'string') return { ok: false, why: `編集画面を組み立てられませんでした（${html.error}）` }
  const local = await sha256(html)
  const path = join(parentDir(await editorPath($)) ?? '.', `page-${local.slice(0, PAGE_HASH_CHARS)}${unique}.html`)
  if (!(await $.fs.exists(path))) await $.fs.write(path, html)
  return { ok: true, path, local }
}

type Failure = { kind: 'denied'; denial: Denial } | { kind: 'mismatch' | 'other'; why: string }

// 読めない下書きには、新しいページを勧める。ページが無くなっているかもしれない。
async function stopAtDraftRead($: $, failure: Failure): Promise<null> {
  return failure.kind === 'denied' ? stop($, unprepared(failure.denial)) : stop($, failure.why, 'remake')
}

async function stop($: $, why: string, act?: 'redraft' | 'remake'): Promise<null> {
  await setEditorNotice($, { text: why, quiet: false, act, ask: true })
  return null
}

async function stopWithoutAsk($: $, why: string): Promise<null> {
  await setEditorNotice($, { text: why, quiet: false })
  return null
}

function unprepared(d: Denial, imported = false): string {
  return `${imported ? '取り込みました。' : ''}編集画面を用意できませんでした。${deniedText(d)}`
}

function failedText(failure: Failure, what: string): string {
  return failure.kind === 'denied' ? unprepared(failure.denial) : `${what}（${failure.why}）`
}

const notEditable = (cur: Snapshot) => `${cur.path} にエラーか警告があるので、編集画面を開けません。先にファイルを直してください`

// 押すと仕事を始めるだけで戻る。こうして始まる仕事を、このファイルと hooks/autoimport/ では
// 「画面で編集」の処理と呼ぶ。仕事は渡さずに名前で選ぶ（$ の決まりは hooks/register.tsx の先頭）。
function startEditor($: $, work: 'open' | 'remake' | 'redraft'): void {
  void (async () => {
    if (!(await claimForPress($))) return
    await closeForm($)
    await setEditorNotice($, { text: '編集画面を準備しています…', quiet: true })
    let next: Watch | null = null
    try {
      if (work === 'open') next = await openEditor($)
      else if (work === 'remake') next = await remakeEditor($)
      else next = await redraftEditor($)
    } catch (err) {
      await setEditorNotice($, { text: `編集画面を開けませんでした（${String(err)}）`, quiet: false, ask: true })
    } finally {
      // ページを開いたら、ここから自動の取り込みが始まる。途中で止まった「画面で編集」の
      // 処理は watch を終える。続けると、取り込みの通知が、ここで言ったこと（作り直す）を覆って
      // しまう。keepWatch が throw しても busy は放す。持ったままだと「準備中…」が
      // いつまでも残る。
      try {
        await keepWatch($, next)
      } catch (err) {
        // 通知を上書きするのは、watch を始められなかったときだけ。途中で止まった仕事は
        // すべきことを通知に言ってあり、書けずに残った前の watch は期限で終わる。
        if (next !== null) await setEditorNotice($, { text: `自動反映を始められませんでした（${String(err)}）。編集画面で保存した内容は、次に「画面で編集」を押したときに取り込みます`, quiet: false, ask: true })
      } finally {
        await release($)
      }
    }
  })()
}

async function openEditor($: $): Promise<Watch | null> {
  const recorded = await record($)
  if (!recorded.ok) return stop($, `${await editorPath($)} を読めません（${recorded.why}）`)
  if (recorded.rec === null) return makeEditor($)
  const rec = recorded.rec
  const cur = await snapshot($)
  if (cur.problems.length > 0) return stopWithoutAsk($, notEditable(cur))
  // 保存されてまだ取り込んでいない下書きは、importDraft で先に取り込む。その watch は新し
  // いもの（seen: null。そこにある下書きを新しいものと数えるため）で、前の watch がまだ
  // 持つ rebase を引き継ぐ。
  const before = await importDraft($, freshWatch(await $.clock.now(), (await watchNow($))?.rebase ?? null))
  if (before.outcome.kind === 'denied') return stop($, unprepared(before.outcome.denial, before.outcome.imported))
  return place($, rec, { kind: 'afterImport', pass: before })
}

type Placing = { kind: 'afterImport'; pass: Pass } | { kind: 'newPage' } | { kind: 'fromFile' }

async function place($: $, first: EditorRecord, how: Placing): Promise<Watch | null> {
  // 下書きの base と項目は 1 回の読み込みから取る。間に手で直されたものが、それを含まな
  // い base の下に紛れ込まないように。
  const cur = await snapshot($)
  if (cur.problems.length > 0) return stopWithoutAsk($, notEditable(cur))
  const base = await sha256(cur.bytes)
  const draft = await getDraft($, first.url)
  if (!draft.ok) return stopAtDraftRead($, draft)
  // 新しいページは、mod が今組み立てるページからすぐ前に公開したもの。組み立て直しても
  // 同じになる。
  const rec = how.kind === 'newPage' ? first : await updatePage($, first)
  if (rec === null) return null
  const kept = keptDraft(draft, base, how)
  const watch = freshWatch(await $.clock.now(), kept.keep ? kept.owed : null)
  if (!kept.keep) {
    const items = cur.bookmarks.map(plain)
    const placed = await call($, { tool: 'ArtifactData', action: 'set', url: rec.url, ...DRAFT, data: { base, items }, ...(draft.found ? { if_version: draft.version } : {}) })
    if (!placed.ok) {
      const text = failedText(placed, '下書きを置けませんでした')
      return placed.kind === 'mismatch' ? stopWithoutAsk($, text) : stop($, text)
    }
  }
  const opened = await call($, { tool: 'Artifact', action: 'open', url: rec.url })
  const laid: Laid = kept.keep ? { kind: 'kept', waiting: draft.found && waiting(draftOf(draft.data), base, cur.bookmarks) } : { kind: 'placed', replaced: draft.found }
  await setEditorNotice($, placedNotice(opened.ok, rec.url, laid, how))
  return watch
}

async function updatePage($: $, rec: EditorRecord): Promise<EditorRecord | null> {
  const page = await buildPageFile($)
  if (!page.ok) return stop($, page.why)
  if (page.local === rec.local) return rec
  const next = await republish($, rec, page)
  if (!next.ok) return stop($, next.why)
  return next.rec
}

// 同じバイトから作った下書きは、ファイルと揃っているか、自動の取り込みが取り込めなかっ
// たものを持つ。そのまま残し、後者なら、ファイルから作り直すかは人が選ぶ。ポーリングの
// 1 回がファイルを書いた後に base を動かせなかった下書きも残す。その後のページからの保存を
// 持っているかもしれず、作り直すと落とす。残る rebase は watch に引き継ぎ、
// watch がまずそれを片付ける。
function keptDraft(draft: Draft, base: string, how: Placing): { keep: true; owed: Rebase | null } | { keep: false } {
  if (!draft.found || how.kind === 'fromFile') return { keep: false }
  const owed = how.kind === 'afterImport' ? (how.pass.watch?.rebase ?? null) : null
  const from = isObject(draft.data) ? draft.data.base : undefined
  return from === base || owed !== null ? { keep: true, owed } : { keep: false }
}

type Laid = { kind: 'kept'; waiting: boolean } | { kind: 'placed'; replaced: boolean }

// 開けたときも URL を出す。開くのは Claude Code が動くマシンの上で、人のブラウザのある
// マシンとは限らない。
function placedNotice(opened: boolean, url: string, laid: Laid, how: Placing): EditorNotice {
  const where = opened ? '編集画面を開きました' : '編集画面を開けませんでした'
  const link = opened ? `ブラウザに出ないときは ${url} を開いてください` : `${url} をブラウザで開いてください`
  const outcome = how.kind === 'afterImport' ? how.pass.outcome : undefined
  if (laid.kind === 'kept' && laid.waiting) {
    const why = outcome?.kind === 'unfit' ? `（${outcome.why}）` : ''
    return { text: `${where}。前の下書きは取り込めないので、そのまま表示しています${why}。${AFTER_SAVE}。${link}`, quiet: true, act: 'redraft' }
  }
  const took = outcome?.kind === 'imported' ? '下書きを取り込みました。' : ''
  // 作り直した理由は言わない。その後のファイルの変更、拒否された rebase、ほかの
  // セッションの下書きは、ここでは見分けが付かない。
  const remade = (laid.kind === 'placed' && laid.replaced && how.kind !== 'fromFile') || outcome?.kind === 'changed' ? '（下書きを、今のファイルから作り直しました）' : ''
  return { text: `${took}${where}${remade}。${AFTER_SAVE}。${link}`, quiet: true }
}

// 新しいバージョンの mod は新しいページを組み立てる。同じ URL に重ねて公開し、人が持つページを
// 1 つに保ち、ストアの下書きも保つ。
async function republish($: $, rec: EditorRecord, page: { path: string; local: string }): Promise<{ ok: true; rec: EditorRecord } | { ok: false; why: string }> {
  const publish = () => call($, { tool: 'Artifact', action: 'publish', url: rec.url, file_path: page.path })
  let published = await publish()
  // 1 回だけやり直す。Artifact ツールは、そのセッションで読んでも公開してもいないページへの
  // url 付きの公開を拒み、拒むときに渡すページの今の中身で「読んだ」扱いにする。新しい
  // セッションの最初の公開はこうして拒まれる。先に read を呼ぶのでは足りない（大きなページは
  // read では「読んだ」扱いにならない）。ページは自分の新しいバージョンを保存しない（下書きは
  // ストアに置く）ので、上書きしてよい。拒否されたときはやり直さない。拒んだもの（フックや
  // ホストの制限など）は、同じ呼び出しを同じく拒むと見る。
  if (!published.ok && published.kind !== 'denied') published = await publish()
  if (!published.ok) return { ok: false, why: failedText(published, '編集画面の新しいバージョンを公開できませんでした') }
  const next = { ...rec, local: page.local }
  const saved = await recordPublished($, next)
  return saved.ok ? { ok: true, rec: next } : saved
}

// 公開の後に記録を書けないと、次の「画面で編集」の処理がそのページを見つけられず、別のページを作る。
// 作ったページを見つけられるよう、URL を出す。
async function recordPublished($: $, rec: EditorRecord): Promise<{ ok: true } | { ok: false; why: string }> {
  try {
    await keepRecord($, rec)
    return { ok: true }
  } catch (err) {
    return { ok: false, why: `記録（editor.json）を書けませんでした（${String(err)}）。編集画面は ${rec.url} に公開してあります` }
  }
}

// old は置き換えられるページ。新しいページには、どのセッションも公開していないパスを
// 与え（buildPageFile の unique）、公開が古いページの新しいバージョンではなく、別のページに
// なるようにする。
async function makeEditor($: $, old?: string): Promise<Watch | null> {
  const page = await buildPageFile($, old === undefined ? '' : `-${await $.clock.now()}`)
  if (!page.ok) return stop($, page.why)
  const published = await call($, {
    tool: 'Artifact',
    action: 'publish',
    file_path: page.path,
    capabilities: DECLARATION,
    icon: 'bookmark',
    description: 'prompt-bookmarks のブックマークを並べ替え・編集する画面',
  })
  if (!published.ok) return stop($, failedText(published, '編集画面を作れませんでした'))
  const url = published.result !== undefined && 'url' in published.result ? published.result.url : undefined
  // URL が無いときは記録しない。記録すると、以後の「画面で編集」の処理がたどり着けないページへ送ら
  // れる。
  if (typeof url !== 'string' || url === '') return stop($, '編集画面を公開しましたが、URL を受け取れませんでした')
  const rec = { url, local: page.local }
  const saved = await recordPublished($, rec)
  if (!saved.ok) return stop($, saved.why)
  return place($, rec, { kind: 'newPage' })
}

async function remakeEditor($: $): Promise<Watch | null> {
  const recorded = await record($)
  return makeEditor($, recorded.ok ? recorded.rec?.url : undefined)
}

async function redraftEditor($: $): Promise<Watch | null> {
  const recorded = await record($)
  if (!recorded.ok || recorded.rec === null) return openEditor($)
  return place($, recorded.rec, { kind: 'fromFile' })
}

export async function editorSessionStart($: $): Promise<void> {
  let tools: boolean | undefined
  try {
    const names = new Set((await $.tool.list()).map(t => t.name))
    tools = names.has('Artifact') && names.has('ArtifactData')
  } catch {
    // 一覧が取れないときは、編集画面の行を前のままにする（最初の開始では隠れたまま）。
    // バーそのものは一覧を使わない。
  }
  if (tools !== undefined) await setTools($, tools)
  // busy は一覧の結果にかかわらず、「画面で編集」の処理がまだ働いていても放す。mod の読み直し
  // （/config やファイルの変更）はセッションを始め直し、置き換えられたモジュールが残した
  // busy は「画面で編集」を押せなくする。通知は残す。band の通知も読み直しを越えて残る。
  await release($)
}

const ASK_HEAD = 'prompt-bookmarks の、入力欄の上の編集画面の行に次の通知が出ました。原因を調べて:'

function askClaude($: $, text: string): Promise<void> {
  return onBand($, async () => {
    const asked = `${ASK_HEAD}\n${text}`
    const out = await addToBox($, asked)
    if (out !== null) await hold($, notFilled(out.cause, asked))
  })
}

export async function editorRows($: $, e: RenderInput<'AbovePrompt'>): Promise<RenderElement> {
  const { Box, Button } = $.ui.resolve(e)
  let pageRow = null
  let noticeLine = null
  // 行だけを catch する。ここで throw すると band のツリーごと落ちる。通知は、band の通知と
  // 同じく band が何を出していても描く（band.tsx の bandTree）。
  try {
    const editor = await editorNow($)
    const busy = await busyNow($)
    const notice = editor.notice
    pageRow =
      editor.tools && (await pageRowShown($)) ? (
        <Box columnGap={1}>
          <Button key="editor:page" label={busy === 'open' ? '準備中…' : '画面で編集'} onPress={() => startEditor($, 'open')} />
        </Box>
      ) : null
    noticeLine = notice
      ? noticeRow($, e, 'editor:notice', notice, [
          notice.act === 'redraft' ? <Button key="editor:notice:redraft" label="捨てて作り直す" onPress={() => startEditor($, 'redraft')} /> : null,
          notice.act === 'remake' ? <Button key="editor:notice:remake" label="作り直す" onPress={() => startEditor($, 'remake')} /> : null,
          notice.ask ? <Button key="editor:notice:ask" label="Claude に聞く" onPress={() => askClaude($, notice.text)} /> : null,
          <Button key="editor:notice:close" label="閉じる" onPress={() => setEditorNotice($, null)} />,
        ])
      : null
  } catch {
    pageRow = noticeLine = null
  }
  // 行があっても無くても、自分の Box に入れる。ツリーの形が変わると、登録欄の中の欄が作り
  // 直され、打った内容が消えることがある。
  return (
    <Box flexDirection="column-reverse">
      {pageRow}
      {noticeLine}
    </Box>
  )
}
