import { join } from './path.ts'

// worktree の .git ファイル（"gitdir: <path>"）を読む。相対のパスは、.git ファイルの
// あるフォルダから見たもの。
export function gitDirFromFile(content: string, dotGitParent: string): string | undefined {
  const m = /^gitdir:\s*(.+?)\s*$/m.exec(content)
  if (!m || m[1] === undefined) return undefined
  return m[1].startsWith('/') ? m[1] : join(dotGitParent, m[1])
}

export function branchFromHead(head: string): string | undefined {
  const m = /^ref:\s*refs\/heads\/(.+?)\s*$/.exec(head.trim())
  return m ? m[1] : undefined
}

// pattern は userConfig の branchPattern。名前の無いキャプチャグループは使わない。どの
// プレースホルダの値かが分からない。オブジェクトだと、constructor という名前のプレースホルダが
// Object.prototype のものを読んでしまうので、Map にする。
export function valuesFromBranch(branch: string, pattern: RegExp): Map<string, string> {
  const groups = pattern.exec(branch)?.groups ?? {}
  return new Map(Object.entries(groups).filter(([, v]) => typeof v === 'string'))
}
