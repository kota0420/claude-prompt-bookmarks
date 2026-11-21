// ブックマークのファイルへの書き込みは、すべてここの rewrite を通す。band が描くもとに
// する最後の読み込みは、band ではなくここに持つ。書いた後はファイルを読み直して最後の
// 読み込みを置き換えるので、書く関数と同じファイルに置く（atom の決まりは hooks/register.tsx
// の先頭）。
import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import { sameItems } from '../src/autoimport.ts'
import { decode, decodeBytes, encode, hasError } from '../src/bookmarks.ts'
import { join } from '../src/path.ts'
import type { Bookmark, Loaded } from '../types'

type $ = EngineInterface

// 再描画は state が変わったときにしか起きないので、ファイルをポーリングし、変わったら state
// に書く。
const FILE_POLL_MS = 2000

const loaded = atom({ plugin: 'prompt-bookmarks', key: 'loaded' } as const, null)

export async function modDir($: $): Promise<string> {
  const config = (await $.env.get('CLAUDE_CONFIG_DIR')) || join((await $.env.get('HOME')) ?? '', '.claude')
  return join(config, 'prompt-bookmarks')
}

async function filePath($: $): Promise<string> {
  const override = await $.env.get('PROMPT_BOOKMARKS_FILE')
  if (override) return override
  return join(await modDir($), 'bookmarks.toml')
}

async function mtime($: $, path: string): Promise<number | null> {
  return (await $.fs.exists(path)) ? (await $.fs.stat(path)).mtimeMs : null
}

export async function loadedNow($: $): Promise<Loaded | null> {
  return read($, loaded)
}

// state には持たない。バイトが要るのは読んだ本人だけ（rewrite を参照）。
export type Snapshot = Omit<Loaded, 'unreadable'> & { bytes: Uint8Array }

export async function snapshot($: $): Promise<Snapshot> {
  const path = await filePath($)
  const mtimeMs = await mtime($, path)
  if (mtimeMs === null) return { path, bytes: new Uint8Array(), bookmarks: [], problems: [], mtimeMs }
  // 文として読むと、正しくない UTF-8 がもう置き換えられているので、バイトで読む。
  const { base64 } = await $.fs.read(path, { as: 'bytes' })
  const bytes = Uint8Array.fromBase64(base64)
  return { path, bytes, ...decodeBytes(bytes), mtimeMs }
}

// 失敗した読み込み（ファイルの場所を決めるところも含む）は、throw せず、band が描くもとに
// 残す。前に読めたときのバーを出すと、ファイルにもう無いかもしれないものを勧めてしまう。
// セッションの開始で throw すると、編集画面の開始とポーリングの開始より前で止まる。
async function load($: $): Promise<Loaded> {
  let path = ''
  try {
    path = await filePath($)
    const s = await snapshot($)
    return { path: s.path, bookmarks: s.bookmarks, problems: s.problems, mtimeMs: s.mtimeMs, unreadable: null }
  } catch (err) {
    return { path, bookmarks: [], problems: [], mtimeMs: null, unreadable: String(err) }
  }
}

// 最後の読み込みが失敗している間は、mtime にかかわらず読む。権限を直しても mtime は変わ
// らない。stat が失敗したときも読み、理由は load が言う。
async function refresh($: $): Promise<void> {
  const last = await read($, loaded)
  if (last !== null && last.unreadable === null && last.mtimeMs === (await mtime($, last.path).catch(() => undefined))) return
  await reload($)
}

// mtime にかかわらず読み、読めてから band が描くもとを置き換える。先に空にすると、その間
// の再描画で band がまったく出なくなる。
async function reload($: $): Promise<void> {
  const next = await load($)
  await update($, loaded, () => next)
}

// ファイルにエラーか警告（未知のキーなど）があれば拒否する。読んだデータから書き直す
// と、それらが消える。書く前にファイルを読み直さない。呼び出し側がその読み込みで確かめ
// たものの上に書き、その後の変更は mtime に出て拒否される。
export async function rewrite($: $, cur: Snapshot, mutate: (list: Bookmark[]) => Bookmark[] | string): Promise<{ ok: true; written: string } | { ok: false; why: string }> {
  if (cur.problems.length > 0) {
    const list = cur.problems.map(p => `${p.severity === 'error' ? 'エラー' : '警告'}: ${p.message}`).join('\n')
    return { ok: false, why: `${cur.path} にエラーか警告があるので、書き直しませんでした。先に手で直してください:\n${list}` }
  }
  const next = mutate(cur.bookmarks)
  if (typeof next === 'string') return { ok: false, why: next }
  const text = encode(next)
  const check = decode(text)
  if (hasError(check.problems)) return { ok: false, why: check.problems.map(p => p.message).join('\n') }
  // 正規化していないリストは、書いた文を読み戻すと別の値になるので、ここで拒否する。そう
  // しないと、読み戻すと別物になるファイルと、二度と一致しない下書きが残る。
  if (!sameItems(check.bookmarks, next)) return { ok: false, why: '書いた文を読み戻すと、書こうとした項目と別の値になるので、書き直しませんでした' }
  if ((await mtime($, cur.path)) !== cur.mtimeMs) {
    return { ok: false, why: `${cur.path} が書き直しの途中で変わったので、書き直しませんでした。もう一度やってください` }
  }
  await $.fs.write(cur.path, text)
  // mtime にかかわらず読み直す。時刻の粗いファイルシステムでは、書いても読んだときの
  // mtime のままのことがある。
  await reload($)
  return { ok: true, written: text }
}

export async function fileSessionStart($: $): Promise<void> {
  // mtime が同じでも読み直す。mod を読み直すと、同じバイトを別に解釈することがある。
  await reload($)
  $.clock.every(FILE_POLL_MS, () => void refresh($))
}
