// 穴埋め欄。送ることと入力欄に足すこともここに置く。バー（band.tsx）もここの関数で送っ
// て足し、このファイルはバーを import しない。
import { atom, read, update } from 'claude-code'
import type { EngineInterface, On, PromptFillArgs, RenderElement, RenderInput } from 'claude-code'

import { sendAs } from '../src/bookmarks.ts'
import { branchFromHead, gitDirFromFile, valuesFromBranch } from '../src/branch.ts'
import { join, parentDir } from '../src/path.ts'
import { emptyPlaceholders, fill, notFilled, notRun, pastedMarker, preview, separator } from '../src/rules.ts'
import { isBlank } from '../src/shared.js'
import type { Asking, Bookmark, Kept } from '../types'
import { closeFolder, hold, reopenFolder, settings, tell } from './band-state.ts'

type $ = EngineInterface

const PANE = 'placeholders'
// placeholdersPane の、プレースホルダごとの欄のほかの行: クリックを促す行、埋めた文、ボタン。
const ROWS_BESIDE_FIELDS = 3
const PREVIEW_CHARS = 100
// 名前をそのままラベルにしない。1 行の JSON やコードは長い名前の欄になり、ラベルが折り返す
// と、穴埋め欄の行（欄の数 + ROWS_BESIDE_FIELDS）に収まらない。
const LABEL_CHARS = 24

const asking = atom({ plugin: 'prompt-bookmarks', key: 'asking' } as const, null)

// currentBranch は git を動かさずに .git からブランチを読む。mod にプロセスを動かす権限
// が要らないように。.git へは自分でたどる。$.fs.ancestors は .md の指示のファイルしか見
// つけない。
async function currentBranch($: $): Promise<string | undefined> {
  try {
    let dir: string | undefined = await $.session.cwd()
    while (dir !== undefined) {
      const dotGit = join(dir, '.git')
      if (await $.fs.exists(dotGit)) {
        const st = await $.fs.stat(dotGit)
        const gitDir = st.kind === 'dir' ? dotGit : gitDirFromFile(await $.fs.read(dotGit), dir)
        if (gitDir === undefined) return undefined
        return branchFromHead(await $.fs.read(join(gitDir, 'HEAD')))
      }
      dir = parentDir(dir)
    }
  } catch {
    // 読めないリポジトリはブランチ無しとし、穴埋め欄は人が埋める。
  }
  return undefined
}

// lost: 入力欄にも文が無く、ほかのどこにも残らない。
type Unsent = { why: string; quiet: boolean; lost: boolean }

// フォルダは、ここと穴埋め欄を開く所で閉じ、足すときは開いたままにする。そのフォルダの
// ほかの項目も足せるように。mod 自身の送信は自分の prompt.submit フック（hooks/band.tsx の
// registerBand を参照）には届かない。
export async function send($: $, text: string): Promise<Unsent | null> {
  const how = sendAs(text)
  const was = await closeFolder($)
  if (how.kind === 'command') {
    try {
      await $.command.run({ command: how.command, args: how.args })
      return null
    } catch (err) {
      // フォルダのほかの項目のために開き直す。実行の後ではなく前に閉じる。ダイアログを開
      // くコマンドの実行は、ダイアログが閉じるまで返らない。
      await reopenFolder($, was)
      return { why: notRun(how.command, String(err)), quiet: false, lost: true }
    }
  }
  if (how.kind === 'slash') {
    // 入力欄が空のときだけ入れる。人がそこに打ったものは人のもの。
    let box: string
    try {
      box = (await $.prompt.read()).text
    } catch (err) {
      return { why: notFilled(String(err)), quiet: false, lost: true }
    }
    if (!isBlank(box)) return { why: '/ で始まる文はボタンからは送れません。入力欄を空にして押すと、入力欄に入ります', quiet: false, lost: true }
    const out = await put($, { text })
    if (out !== null) return { why: notFilled(out.cause), quiet: false, lost: true }
    return { why: '/ で始まる文はボタンからは送れないので、入力欄に入れました。Enter で送ってください', quiet: true, lost: false }
  }
  try {
    const r = await $.prompt.submit({ text: how.text, asUser: true })
    return r.drop === undefined ? null : { why: `送れませんでした（${r.drop}）`, quiet: false, lost: true }
  } catch (err) {
    return { why: `送れませんでした（${String(err)}）`, quiet: false, lost: true }
  }
}

// プレースホルダは band ではなく穴埋め欄で聞く。band の Input は Escape を受けられず、空の入力欄の上で開い
// た穴埋め欄はキーを受ける。入力欄に文があると、穴埋め欄はキーを受けずに開き、Enter で
// その文が送られてしまう。そこで穴埋め欄を開いている間は文を asking に退避し、入力欄を空
// にする。
export async function askPlaceholders($: $, b: Bookmark, names: string[], box: Kept): Promise<void> {
  // 退避しない。退避して戻すと文が変わる（addToBox の上を参照）。
  const marker = pastedMarker(box.text)
  if (marker) {
    const why = `入力欄の書きかけにある貼り付けは ${marker} と表示されていて、一度取り出して戻すとその文字に変わるので、穴埋め欄を開きません。先に送るか、入力欄を空にしてから押してください`
    return tell($, { text: why, quiet: true })
  }
  await closeFolder($)
  const values = await prefill($, names)
  // 何かあれば（空白だけでも）空にして、穴埋め欄がキーを受けるようにする。退避するのは
  // 空白より多いときだけ。空白は戻すほどのものではない。
  if (box.text !== '') {
    const out = await put($, { text: '' })
    if (out !== null) return tell($, { text: notFilled(out.cause), quiet: false })
  }
  const typed = isBlank(box.text) ? null : { text: box.text, cursor: box.cursor }
  const opened = await $.clock.now()
  // 前の退避を残す。短い間に 2 回押すと、2 回目は 1 回目が空にした入力欄を読んで typed が
  // null になり、そのまま置くと 1 回目の退避が消える。ふつうは onBand が先に穴埋め欄を閉じ、
  // prev は null。
  await update($, asking, prev => ({ opened, bookmark: b, names, values, error: null, typed: typed ?? prev?.typed ?? null }))
  const placed = await $.ui.open({ id: PANE, title: b.label, focus: true, closeOnEscape: true, rows: names.length + ROWS_BESIDE_FIELDS }).then(
    r => r.isPlaced,
    () => false,
  )
  if (!placed) await submitPlaceholders($, 'toBox')
}

async function prefill($: $, names: string[]): Promise<Record<string, string>> {
  const rule = settings().branchRule
  if (rule.kind === 'invalid') {
    await tell($, { text: `ブランチ名からプレースホルダに入れる正規表現（/config の prompt-bookmarks）が正しくないので、穴埋め欄に値を入れていません（${rule.why}）`, quiet: false })
  }
  const branch = rule.kind === 'valid' ? await currentBranch($) : undefined
  const found = rule.kind === 'valid' && branch !== undefined ? valuesFromBranch(branch, rule.pattern) : new Map<string, string>()
  return Object.fromEntries(names.map(x => [x, found.get(x) ?? '']))
}

async function takePlaceholders($: $): Promise<Asking | null> {
  let ask: Asking | null = null
  await update($, asking, x => {
    ask = x
    return null
  })
  return ask
}

// 穴埋め欄の値と退避したものは、1 回の書き込みで取り出す。ここと ui.close フックの両方
// で取り出し、mod 自身の閉じる操作もそのフックに届くことがある（claude plugin test では
// 届かなかった）。どちらが先でも、打ったものを返すのは 1 回だけ。
export async function closePlaceholders($: $): Promise<Asking | null> {
  const ask = await takePlaceholders($)
  // 閉じられなかったことは言わない。フックに閉じる操作を弾かれると穴埋め欄は残るが、
  // 「閉じてかまいません」とだけ描かれ、人が閉じればよい。退避したものは呼び出し側が同じように返す。
  if (ask) await $.ui.close({ id: PANE }).catch(() => undefined)
  return ask
}

export async function giveBack($: $, ask: Asking | null): Promise<Unfilled | null> {
  if (!ask?.typed) return null
  const out = await addToBox($, ask.typed.text, ask.typed.cursor)
  if (out === null) return null
  await hold($, notFilled(out.cause, ask.typed.text))
  return { text: ask.typed.text, cause: out.cause }
}

function toBoxLabel(ask: Asking): string {
  return ask.typed ? '足す' : '入力欄へ'
}

async function submitPlaceholders($: $, how: 'send' | 'toBox'): Promise<void> {
  const shown = await read($, asking)
  if (!shown) return
  const empty = how === 'send' ? emptyPlaceholders(shown.bookmark.send, shown.values) : []
  if (empty.length > 0) {
    await update($, asking, x => x && { ...x, error: `空の欄（${empty.map(n => `「${n}」`).join('')}）があるので送りません。埋めるか「${toBoxLabel(shown)}」を押してください` })
    return
  }
  // 送る前に閉じ、理由を書いたまま開いておくことはしない。コマンドがセッションのものか
  // は実行してみないと分からず（src/bookmarks.ts の sendAs を参照）、実行には先に
  // 穴埋め欄を閉じる必要がある。送れなかったものは代わりに退避する。
  const ask = await closePlaceholders($)
  if (!ask) return
  const text = fill(ask.bookmark.send, ask.values)
  // 送る前に返す。ダイアログを開くコマンドを送ると、その後は入力欄が文を受け取れない。
  const left = await giveBack($, ask)
  if (how === 'send') {
    const unsent = await send($, text)
    if (unsent?.lost) await hold($, `${unsent.why}: ${text}`)
    else if (unsent) await tell($, { text: unsent.why, quiet: unsent.quiet })
    return
  }
  // 穴埋め欄が退避した文を入力欄が拒否したときは、埋めた文だけを足すことはしない。埋めた
  // 文はその後に続くものなので、代わりに同じ理由でその横に退避する。
  if (left !== null) return hold($, notFilled(left.cause, text))
  const out = await addToBox($, text)
  if (out !== null) await hold($, notFilled(out.cause, text))
}

type Unfilled = { text: string; cause: string | undefined }

type Refused = { cause: string | undefined }

// throw した fill は、そのエラーを理由として拒否されたものとする。どちらでも文は入力欄に
// 無く、呼び出し側が持つ。
async function put($: $, args: PromptFillArgs): Promise<Refused | null> {
  try {
    const r = await $.prompt.fill(args)
    return r.isFilled ? null : { cause: r.refusal }
  } catch (err) {
    return { cause: String(err) }
  }
}

// 入力欄の中身を上書きせず、後に足す。読んだ文で上書きすると、貼り付けや画像が
// [Pasted text …] のような表記に変わる（src/rules.ts の pastedMarker）。cursor は text の中での位置で、
// 入力欄全体での位置ではない。
export async function addToBox($: $, text: string, cursor?: number): Promise<Refused | null> {
  let box: string
  try {
    box = (await $.prompt.read()).text
  } catch (err) {
    return { cause: String(err) }
  }
  const lead = separator(box)
  const at = cursor === undefined ? {} : { cursor: box.length + lead.length + cursor }
  return put($, { text: lead + text, mode: 'append', ...at })
}

export function registerPlaceholders(on: On): void {
  on('ui.close', { id: PANE }, async ($, e, next) => {
    const ask = await takePlaceholders($)
    try {
      return await next(e)
    } finally {
      await giveBack($, ask)
    }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => placeholdersPane($, e))
}

async function placeholdersPane($: $, e: RenderInput<'Pane'>): Promise<RenderElement> {
  const { Box, Button, Input, Text } = $.ui.resolve(e)
  const ask = await read($, asking)
  if (!ask) return <Text dimColor>prompt-bookmarks: 閉じてかまいません</Text>
  const set = (name: string, v: string) => update($, asking, x => x && { ...x, values: { ...x.values, [name]: v }, error: null })
  // 1 行に描き、穴埋め欄の端で切る。空白で折り返すと、送らない改行を持っているように見
  // える。
  const sample = preview(fill(ask.bookmark.send, ask.values), PREVIEW_CHARS)
  const toBox = toBoxLabel(ask)
  // 書きかけがあり append を選んでいるときは、穴埋め欄からも送らない。送りたい人は、
  // 押す前に ctrl+s で文をしまえばよい。
  const sends = !(ask.typed && settings().appends)
  // band がキーを持っているとき（ctrl+x tab と Enter で押したとき）に開いた穴埋め欄はキー
  // を受けず、打ったものは入力欄に行く。
  return (
    <Box flexDirection="column">
      {e.props.isFocused ? null : <Text color="yellow">穴埋め欄をクリックしてから打ってください</Text>}
      {ask.names.map((name, i) => (
        <Input
          key={`placeholder:${name}:${ask.opened}`}
          label={preview(name, LABEL_CHARS)}
          value={ask.values[name] ?? ''}
          submitLabel={sends ? '送る' : toBox}
          autoFocus={i === 0 ? true : undefined}
          onInput={v => set(name, v)}
          onSubmit={() => submitPlaceholders($, sends ? 'send' : 'toBox')}
        />
      ))}
      <Text dimColor wrap="truncate-end">
        {sample}
      </Text>
      <Box flexWrap="wrap" columnGap={1}>
        {sends ? <Button key="placeholder:send" label="送る" onPress={() => submitPlaceholders($, 'send')} /> : null}
        <Button key="placeholder:box" label={toBox} onPress={() => submitPlaceholders($, 'toBox')} />
        <Button key="placeholder:cancel" label="やめる" onPress={() => closePlaceholders($).then(ask => giveBack($, ask))} />
        {ask.error ? <Text color="red">{ask.error}</Text> : null}
      </Box>
    </Box>
  )
}
