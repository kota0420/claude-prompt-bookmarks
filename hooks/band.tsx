// band は編集画面のことを知らない。編集画面が band に求めるものは名前付きの関数にする（ここの
// pageRowShown と onBand、band-state.ts の closeForm）。atom と $ の決まり（hooks/register.tsx の
// 先頭）のため。
import type { ButtonProps, EngineInterface, On, PluginOptions, RenderElement, RenderInput } from 'claude-code'

import { add, remove, update as change } from '../src/bookmarks.ts'
import { fill, placeholders, notFilled, pastedMarker } from '../src/rules.ts'
import { bar, check, flawText, folderName, isBlank, move, normalized, type Entry } from '../src/shared.js'
import type { Bookmark, Form, HeldTexts, Loaded, View } from '../types'
import {
  clearNotice,
  closeFolder,
  closeForm,
  dropHeld,
  enterEditing,
  heldNow,
  noticeNow,
  openForm,
  resetView,
  setForm,
  setOpenFolder,
  settings,
  tell,
  useOptions,
  viewNow,
} from './band-state.ts'
import { loadedNow, rewrite, snapshot } from './file.ts'
import { addToBox, askPlaceholders, closePlaceholders, giveBack, registerPlaceholders, send } from './placeholders.tsx'
import { noticeRow } from './rows.tsx'

type $ = EngineInterface

// hotkey は数字 1 文字か英小文字 1 文字で、それ以外があるとツリー全体が拒否される。空の入力欄
// から効くのは数字だけなので、開いたフォルダの最初の 9 項目に 1〜9 を付け、残りには付け
// ない。
const HOTKEYS = 9

function whyBroken(loaded: Loaded): string | null {
  if (loaded.unreadable !== null) return loaded.path === '' ? `ブックマークのファイルの場所を決められません（${loaded.unreadable}）` : `${loaded.path} を読めません（${loaded.unreadable}）`
  const errors = loaded.problems.filter(p => p.severity === 'error')
  if (errors.length === 0) return null
  const more = errors.length > 1 ? `（ほか ${errors.length - 1} 件）` : ''
  return `${loaded.path} にエラーがあります: ${errors[0]?.message}${more}。手で直すか、Claude に直すよう頼んでください`
}

// band の描くボタンと、入力欄に文を入れる編集画面の行のボタンは、押すと必ず最初にここを
// 通り、人が残したとおりの入力欄で動く。
// 退避した文は、開いている穴埋め欄からではなく atom から取る。unload で消えた穴埋め欄には
// 「閉じる」が来ないので、退避した文は atom に残ったままになる。
export async function onBand($: $, act: (left: string | null) => unknown): Promise<void> {
  const left = await giveBack($, await closePlaceholders($))
  await act(left?.text ?? null)
}

async function press($: $, b: Bookmark): Promise<void> {
  await clearNotice($)
  const box = await $.prompt.read()
  const names = placeholders(b.send)
  if (names.length > 0) return askPlaceholders($, b, names, box)
  const text = fill(b.send, {})
  // 送れなかった理由は通知に出す。文はボタンのもので、ボタンがまだ持っている。
  if (!settings().appends || isBlank(box.text)) {
    const unsent = await send($, text)
    if (unsent !== null) await tell($, { text: unsent.why, quiet: unsent.quiet })
    return
  }
  const out = await addToBox($, text)
  if (out !== null) await tell($, { text: notFilled(out.cause, text), quiet: false })
}

const SUGGESTED_LABEL_CHARS = 20

// ラベルの欄を空のまま保存したときのラベル。その欄に値として入れず `placeholder` 属性に出すの
// で、打てば置き換わり、長い既定の値を先に消さなくてよい。
function suggestedLabel(send: string): string {
  const [firstLine = ''] = send.split('\n')
  return [...firstLine.trim()].slice(0, SUGGESTED_LABEL_CHARS).join('').trim()
}

// left は、穴埋め欄が退避していて入力欄に戻せなかった文。戻っていれば入力欄にあったはず
// の形で登録する。今の入力欄を読んでも、そこには無い。
async function startAdding($: $, site: string, left: string | null): Promise<void> {
  await clearNotice($)
  await resetView($)
  const text = left ?? (await $.prompt.read()).text
  const marker = pastedMarker(text)
  if (marker) {
    const why = `貼り付けた文は入力欄では ${marker} と表示されていて、そのままでは中身を登録できません。入力欄を空にして ＋ を押すと、登録欄で本文を書けます`
    await tell($, { text: why, quiet: true })
    return
  }
  const send = isBlank(text) ? '' : text
  await showForm($, site, { target: null, send, label: '', folder: '' }, send === '' ? 'body' : 'label')
}

async function startEditing($: $, b: Bookmark, site: string): Promise<void> {
  await clearNotice($)
  const fields = { target: { label: b.label, folder: b.folder }, send: b.send, label: b.label, folder: b.folder ?? '' }
  await showForm($, site, fields, 'label')
}

// マウスで押しても、キーボードの入力先は入力欄のまま。エンジンが許せば入力先を登録欄に
// 移し、許さなければ利用者が登録欄をクリックする。
async function showForm($: $, site: string, fields: Pick<Form, 'target' | 'send' | 'label' | 'folder'>, focus: 'body' | 'label'): Promise<void> {
  const opened = await $.clock.now()
  await openForm($, { opened, ...fields, newFolder: null, deleting: false, error: null })
  void $.ui.focus({ requestId: site, key: fieldKey(focus, opened) }).catch(() => undefined)
}

// 登録欄の中の欄（ラベルの欄、本文の欄など）の key には、登録欄を開いた時を入れる。
// それぞれの欄は Enter で自分を空にし、同じ値で描かれる間は空のままなので、key が同じ
// だと、同じブックマークで開き直した登録欄で、それぞれの欄が空に見える。
function fieldKey(name: string, opened: number): string {
  return `form:${name}:${opened}`
}

async function editRowShown($: $): Promise<boolean> {
  const loaded = await loadedNow($)
  if (loaded === null || whyBroken(loaded) !== null) return false
  const view = await viewNow($)
  return view.editing && view.form === null
}

// 0 件のバーには「編集」が無く、編集モードに入れないので、0 件のときは編集モードの外でも
// 「画面で編集」を出す。editRowShown を広げてこれを兼ねない。広げると、押す項目の無い
// バーの上に editModeRow（「編集中: 項目を押すと編集します」）まで出る。
export async function pageRowShown($: $): Promise<boolean> {
  if (await editRowShown($)) return true
  const loaded = await loadedNow($)
  if (loaded === null || whyBroken(loaded) !== null || loaded.bookmarks.length > 0) return false
  return settings().editButton && (await viewNow($)).form === null
}

async function setFormError($: $, error: string | null): Promise<void> {
  await setForm($, { deleting: false, error })
}

async function saveForm($: $): Promise<void> {
  const form = (await viewNow($)).form
  if (!form) return
  // 打つたびではなく、保存のときに正規化する。本文とラベルの欄には `form` の値が出るの
  // で、打つ途中で改行を取ると、次の行を打つ前に消えてしまう。
  const typed = normalized({ label: form.label, send: form.send })
  const b = { ...typed, label: typed.label || (form.target ? '' : suggestedLabel(typed.send)) }
  const flaws = check([b])
  if (flaws.length > 0) return setFormError($, flaws.map(flawText).join('。'))
  const folder = form.newFolder === null ? { name: form.folder } : folderName(form.newFolder)
  if ('refused' in folder) return setFormError($, folder.refused)
  const target = form.target
  if (target) await writeThenClose($, list => change(list, target, { newLabel: b.label, newFolder: folder.name, send: b.send }))
  else await writeThenClose($, list => add(list, { ...b, folder: folder.name || undefined }))
}

// 押すたびにすぐ書き、打った内容のまま登録欄を開いておく。移動はラベルもフォルダも変え
// ないので、target はそのまま使える。
async function moveTarget($: $, by: -1 | 1): Promise<void> {
  const target = (await viewNow($)).form?.target
  if (!target) return
  const moved = await write($, list => move(list, target, by))
  await setFormError($, moved.ok ? null : moved.why)
}

async function deleteTarget($: $): Promise<void> {
  const form = (await viewNow($)).form
  if (!form?.target) return
  if (!form.deleting) {
    await setForm($, { deleting: true, error: null })
    return
  }
  const target = form.target
  await writeThenClose($, list => remove(list, target))
}

async function writeThenClose($: $, mutate: (list: Bookmark[]) => Bookmark[] | string): Promise<void> {
  const written = await write($, mutate)
  if (!written.ok) await setFormError($, written.why)
  else await closeForm($)
}

// 全体を catch する。rewrite の書いた後の読み込みは throw しない（file.ts は失敗した読
// み込みを band が言うために残す）ので、書けたファイルを保存できなかったと言うことはない。
async function write($: $, mutate: (list: Bookmark[]) => Bookmark[] | string): Promise<{ ok: true } | { ok: false; why: string }> {
  try {
    const r = await rewrite($, await snapshot($), mutate)
    return r.ok ? { ok: true } : r
  } catch (err) {
    return { ok: false, why: `保存できませんでした（${String(err)}）` }
  }
}

export function registerBand(on: On, options: PluginOptions): void {
  useOptions(options)

  // 開いたままのフォルダがあると、空の入力欄に打った数字 1 文字がその番号のボタンを押すので、
  // 人が送るものはどれもフォルダを閉じる。.catch は付けない。これらのフックは何も守って
  // おらず、失敗したら飛ばされて、送信がそのまま通る必要がある。
  on('prompt.submit', async ($, e, next) => {
    await closeFolder($)
    return next(e)
  })
  on('command.run', async ($, e, next) => {
    await closeFolder($)
    return next(e)
  })
  registerPlaceholders(on)
}

// Input はここを通さない。登録欄に打つのは押すことではない。
function tapped($: $, act: (left: string | null) => unknown): () => Promise<void> {
  return () => onBand($, act)
}

function heldRows($: $, e: RenderInput<'AbovePrompt'>, texts: HeldTexts): RenderElement | null {
  const { Box, Button, Text } = $.ui.resolve(e)
  if (texts.length === 0) return null
  return (
    <Box key="held" flexDirection="column">
      {texts.map(entry => (
        <Box key={`held:${entry.id}`} flexWrap="wrap" columnGap={1}>
          <Text color="yellow">{entry.text}</Text>
          <Button key={`held:close:${entry.id}`} label="閉じる" onPress={tapped($, () => dropHeld($, entry.id))} />
        </Box>
      ))}
    </Box>
  )
}

// この「…」はラベルの一部ではなく薄い子にする。ラベルそのものの文や、ほかで文を切る「…」と見
// 分けられるように。
function itemButton($: $, e: RenderInput<'AbovePrompt'>, key: string, b: Bookmark, isEditing: boolean, hotkey?: string): RenderElement {
  const { Button, Text } = $.ui.resolve(e)
  const pressed = tapped($, () => (isEditing ? startEditing($, b, e.requestId) : press($, b)))
  const props: ButtonProps = { label: b.label, plain: hotkey ? true : undefined, hotkey, dimColor: isEditing, onPress: pressed }
  return placeholders(b.send).length > 0 ? (
    <Button key={key} {...props}>
      {b.label}
      <Text dimColor>…</Text>
    </Button>
  ) : (
    <Button key={key} {...props} />
  )
}

// 行の間を空けずに積むと、デスクトップ版ではボタンが 1 行より高く描かれ、上下の行が重なる。
// sm は端末では 0 行なので、端末の描き方は変わらない（Space の説明を参照）。
const ROW_GAP = 'sm'

function barRow($: $, e: RenderInput<'AbovePrompt'>, entries: Entry[], view: View): RenderElement {
  const { Box, Button, Text } = $.ui.resolve(e)
  const add = settings().addButton ? <Button key="add" label="＋" onPress={tapped($, left => startAdding($, e.requestId, left))} /> : null
  const edit = settings().editButton ? <Button key="edit" label="編集" onPress={tapped($, () => (view.editing ? closeForm($) : enterEditing($)))} /> : null
  const tail = [add, edit]
  if (entries.length === 0) {
    return (
      <Box columnGap={1}>
        <Text dimColor>{add ? 'prompt-bookmarks: ブックマークがありません。入力欄に文を打って ＋ を押すと登録できます' : 'prompt-bookmarks: ブックマークがありません。Claude に頼むと登録できます（「＋」のボタンは /config の prompt-bookmarks で出せます）'}</Text>
        {add}
      </Box>
    )
  }
  return (
    <Box flexWrap="wrap" rowGap={ROW_GAP}>
      {entries.map(x =>
        x.kind === 'folder' ? (
          <Button
            key={`folder:${x.name}`}
            label={x.name === view.open ? `📂 ${x.name} ▴` : `📁 ${x.name} ▾`}
            onPress={tapped($, () => setOpenFolder($, x.name === view.open ? null : x.name))}
          />
        ) : (
          itemButton($, e, `item:${x.bookmark.label}`, x.bookmark, view.editing)
        ),
      )}
      {tail}
    </Box>
  )
}

async function editModeRow($: $, e: RenderInput<'AbovePrompt'>): Promise<RenderElement | null> {
  const { Box, Button, Text } = $.ui.resolve(e)
  if (!(await editRowShown($))) return null
  return (
    <Box columnGap={1}>
      <Text>編集中: 項目を押すと編集します</Text>
      <Button key="edit:cancel" label="やめる" onPress={tapped($, () => closeForm($))} />
    </Box>
  )
}

async function editForm($: $, patch: Partial<Form>): Promise<void> {
  await setForm($, { ...patch, deleting: false, error: null })
}

function formRows($: $, e: RenderInput<'AbovePrompt'>, form: Form, entries: Entry[]): RenderElement {
  const { Box, Input, Text } = $.ui.resolve(e)
  const save = () => saveForm($)
  const names = placeholders(form.send)
  return (
    <Box flexDirection="column">
      <Text dimColor>{form.target ? `編集: ${form.target.folder ? `${form.target.folder} / ` : ''}${form.target.label}` : '登録'}（本文の改行は \ のあと Enter）</Text>
      <Input key={fieldKey('body', form.opened)} label="本文" rows={3} value={form.send} submitLabel="保存" onInput={v => editForm($, { send: v })} onSubmit={save} />
      {names.length > 0 ? (
        <Text dimColor>
          本文に {names.map(n => `{${n}}`).join(' ')} があるので、ボタンを押すと穴埋め欄が出ます
          {settings().branchRule.kind === 'empty' ? '（ブランチ名からプレースホルダに値を入れる設定: /config の prompt-bookmarks）' : ''}
        </Text>
      ) : null}
      <Input
        key={fieldKey('label', form.opened)}
        label="ラベル"
        value={form.label}
        placeholder={form.target ? undefined : suggestedLabel(form.send)}
        submitLabel="保存"
        autoFocus
        onInput={v => editForm($, { label: v })}
        onSubmit={save}
      />
      {folderPicker($, e, form, entries)}
      {form.newFolder !== null ? (
        <Input key={fieldKey('newfolder', form.opened)} label="新しいフォルダ名" value={form.newFolder ?? ''} submitLabel="保存" onInput={v => editForm($, { newFolder: v })} onSubmit={save} />
      ) : null}
      {formButtons($, e, form)}
    </Box>
  )
}

function folderPicker($: $, e: RenderInput<'AbovePrompt'>, form: Form, entries: Entry[]): RenderElement {
  const { Box, Button, Text } = $.ui.resolve(e)
  const folders = entries.flatMap(x => (x.kind === 'folder' ? [x.name] : []))
  // フォルダは Select ではなく Button で選ぶ。Button は端末でクリックを受けることが分か
  // っている。打って選ばせると、どんな名前のフォルダがあるかが分からない。
  const choice = (key: string, name: string, selected: boolean, pick: () => unknown) => (
    <Button key={key} label={selected ? `● ${name}` : name} onPress={tapped($, pick)} />
  )
  const isNew = form.newFolder !== null
  return (
    <Box flexWrap="wrap" columnGap={1}>
      <Text>フォルダ:</Text>
      {/* フォルダでない 2 つには、フォルダの名前からは作れない key を付ける。 */}
      {choice('form:bar', 'バーに直接', !isNew && form.folder === '', () => editForm($, { folder: '', newFolder: null }))}
      {folders.map(x => choice(`form:folder:${x}`, x, !isNew && form.folder === x, () => editForm($, { folder: x, newFolder: null })))}
      {choice('form:newfolder', '新しいフォルダ', isNew, () => editForm($, { newFolder: form.newFolder ?? '' }))}
    </Box>
  )
}

function formButtons($: $, e: RenderInput<'AbovePrompt'>, form: Form): RenderElement {
  const { Box, Button, Text } = $.ui.resolve(e)
  return (
    <Box flexWrap="wrap" columnGap={1}>
      <Button key="form:save" label="保存" onPress={tapped($, () => saveForm($))} />
      <Button key="form:cancel" label="やめる" onPress={tapped($, () => closeForm($))} />
      {form.target
        ? [
            <Button key="form:up" label="前へ" onPress={tapped($, () => moveTarget($, -1))} />,
            <Button key="form:down" label="後ろへ" onPress={tapped($, () => moveTarget($, 1))} />,
            <Button key="form:delete" label={form.deleting ? 'もう一度押すと削除' : '削除'} onPress={tapped($, () => deleteTarget($))} />,
          ]
        : null}
      {form.error ? <Text color="red">{form.error}</Text> : null}
    </Box>
  )
}

function folderRow($: $, e: RenderInput<'AbovePrompt'>, folder: Extract<Entry, { kind: 'folder' }>, isEditing: boolean): RenderElement {
  const { Box } = $.ui.resolve(e)
  const { digits } = settings()
  return (
    // plain の Button は "1: label" を括弧なしで描くので、離すために間を空ける。digits
    // でなければ plain にしない。hotkey の無い plain の Button はラベルだけになり、押せ
    // ることが分からない。
    <Box flexWrap="wrap" columnGap={digits ? 2 : 0} rowGap={ROW_GAP}>
      {folder.items.map((b, i) => itemButton($, e, `open:${folder.name}:${b.label}`, b, isEditing, digits && i < HOTKEYS ? String(i + 1) : undefined))}
    </Box>
  )
}

export async function bandTree($: $, e: RenderInput<'AbovePrompt'>): Promise<RenderElement | null> {
  const loaded = await loadedNow($)
  if (loaded === null) return null
  const { Box, Button, Text } = $.ui.resolve(e)
  const notice = await noticeNow($)
  // band が何を出していても（壊れたファイルでも）描く。最後に押したことの通知が隠れない
  // ように。
  const noticeLine = notice ? noticeRow($, e, 'notice', notice, <Button key="notice:close" label="閉じる" onPress={tapped($, () => clearNotice($))} />) : null
  const held = heldRows($, e, await heldNow($))
  const broken = whyBroken(loaded)
  if (broken !== null) {
    return (
      <Box flexDirection="column-reverse" rowGap={ROW_GAP}>
        <Text dimColor>prompt-bookmarks: {broken}</Text>
        {noticeLine}
        {held}
      </Box>
    )
  }
  const view = await viewNow($)
  const entries = bar(loaded.bookmarks)
  // band は上へ伸びるので、登録欄と開いたフォルダの行はバーの上に置く。下に描くとバーを押し
  // 上げ、ポインタの下のボタンが動く。
  if (view.form) {
    return (
      <Box flexDirection="column-reverse" rowGap={ROW_GAP}>
        {barRow($, e, entries, view)}
        {noticeLine}
        {held}
        {formRows($, e, view.form, entries)}
      </Box>
    )
  }
  const folder = entries.find(x => x.kind === 'folder' && x.name === view.open)
  return (
    <Box flexDirection="column-reverse" rowGap={ROW_GAP}>
      {barRow($, e, entries, view)}
      {noticeLine}
      {held}
      {await editModeRow($, e)}
      {folder && folder.kind === 'folder' ? folderRow($, e, folder, view.editing) : null}
    </Box>
  )
}
