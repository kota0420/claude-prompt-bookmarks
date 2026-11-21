// editor.tsx と分ける理由は hooks/editor.tsx の先頭。
import { atom, read, update } from 'claude-code'
import type { EngineInterface } from 'claude-code'

import type { Editor, EditorNotice } from '../types'

type $ = EngineInterface

const editor = atom({ plugin: 'prompt-bookmarks', key: 'editor' } as const, { tools: false, notice: null })

export async function editorNow($: $): Promise<Editor> {
  return read($, editor)
}

export async function setEditorNotice($: $, notice: EditorNotice | null): Promise<void> {
  await update($, editor, x => ({ ...x, notice }))
}

export async function setTools($: $, tools: boolean): Promise<void> {
  await update($, editor, x => ({ ...x, tools }))
}
