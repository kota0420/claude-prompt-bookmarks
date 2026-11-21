// editor.tsx と分ける理由は hooks/editor.tsx の先頭。
import type { EngineInterface, ToolCallArgs, ToolResultOf } from 'claude-code'

import { DRAFT, parseDraft, readRecord, type Denial, type EditorRecord } from '../src/editor.ts'
import { join } from '../src/path.ts'
import { modDir } from './file.ts'

type $ = EngineInterface

type ClaudeAi = 'Artifact' | 'ArtifactData'

// 答えに result が無いときや、オブジェクトでないときは undefined にする（エンジンの型は
// この場合を含まない）。
type Called<T extends ClaudeAi> =
  | { ok: true; result: ToolResultOf<T> | undefined; text: string }
  | { ok: false; kind: 'denied'; denial: Denial }
  | { ok: false; kind: 'mismatch' | 'other'; why: string }

// ツールは型引数で名指す。入力から推論させると、result に型の無い overload が選ばれる。
export async function call<T extends ClaudeAi>($: $, input: Extract<ToolCallArgs, { tool: T }>): Promise<Called<T>> {
  let why: string
  try {
    const answer = await $.tool.call<T>(input)
    if (answer.deny !== undefined) return { ok: false, kind: 'denied', denial: denialOf(input, answer.deny) }
    if (!answer.isError) {
      const result = typeof answer.result === 'object' && answer.result !== null ? answer.result : undefined
      return { ok: true, result, text: String(answer.text ?? '') }
    }
    why = String(answer.text ?? answer.result ?? '')
  } catch (err) {
    why = String(err)
  }
  // ストアは、バージョンが進んだことをエラーメッセージにしか書かない。
  return { ok: false, kind: why.includes('version_mismatch') ? 'mismatch' : 'other', why }
}

function denialOf(input: { tool: ClaudeAi; action?: string }, why: string): Denial {
  return { tool: input.tool, action: input.action ?? 'publish', why }
}

// ブックマークのファイルの横ではなく、プロフィールの設定の下に置く。ページは
// プロフィールがログインするアカウントのもので、PROMPT_BOOKMARKS_FILE で決めた
// ブックマークのファイルは共有されているかもしれない。
export async function editorPath($: $): Promise<string> {
  const override = await $.env.get('PROMPT_BOOKMARKS_EDITOR_FILE')
  if (override) return override
  return join(await modDir($), 'editor.json')
}

export async function record($: $): Promise<{ ok: true; rec: EditorRecord | null } | { ok: false; why: string }> {
  const path = await editorPath($)
  if (!(await $.fs.exists(path))) return { ok: true, rec: null }
  const rec = readRecord(await $.fs.read(path))
  return typeof rec === 'string' ? { ok: false, why: rec } : { ok: true, rec }
}

export async function keepRecord($: $, r: EditorRecord): Promise<void> {
  await $.fs.write(await editorPath($), JSON.stringify(r, null, 2) + '\n')
}

export type Draft = { found: false } | { found: true; version: number; data: unknown }

function unreadable(why: string): { ok: false; kind: 'other'; why: string } {
  return { ok: false, kind: 'other', why: `下書きを読めませんでした（${why}）` }
}

export async function getDraft($: $, url: string): Promise<({ ok: true } & Draft) | { ok: false; kind: 'denied'; denial: Denial } | { ok: false; kind: 'other'; why: string }> {
  const got = await call($, { tool: 'ArtifactData', action: 'get', url, ...DRAFT })
  if (!got.ok) return got.kind === 'denied' ? got : unreadable(got.why)
  const db = got.result !== undefined && 'db_read' in got.result ? got.result.db_read : undefined
  if (!db?.found) return { ok: true, found: false }
  const version = db.docs?.[0]?.version
  // 結果にバージョン番号が無ければエラーにする（文の中の下書きにもバージョンが無いと、
  // parseDraft は通す）。下書きへの書き込みはどれもこのバージョンに固定し、自動の取り込み
  // は保存をこのバージョンで見分ける。
  if (typeof version !== 'number') return unreadable('読み込みの結果に、下書きのバージョン番号がありません')
  const parsed = parseDraft(got.text, version)
  if ('refused' in parsed) return unreadable(parsed.refused)
  return { ok: true, found: true, version, data: parsed.data }
}

export async function deleteDraft($: $, url: string, version: number): Promise<Called<'ArtifactData'>> {
  return call($, { tool: 'ArtifactData', action: 'delete', url, ...DRAFT, if_version: version })
}
