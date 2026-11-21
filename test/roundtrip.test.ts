import { expect, test } from 'claude-code/testing'

import { decode, encode, hasError } from '../src/bookmarks.ts'
import { draftOf } from '../src/editor.ts'
import { fromDoc } from '../src/editor/model.js'
import { normalized } from '../src/shared.js'
import type { Bookmark } from '../types'

// 利用者のファイルから decode が受けるものを encode が書き戻せることを確かめるので、
// TOML の文字列のどの書き方も使ってファイルを作る。種を決めてあるのは、落ちたときに
// 毎回同じファイルを指すため。
const SEED = 20261110
const FILES = 1000

function random(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// Unicode のスカラー値だけ。ファイルは厳密な UTF-8 として読むので、対の無いサロゲートは
// ファイルから来ない。
const TRICKY = ['\n', '\r', '"', "'", '\\', '\t', ' ', '\u0000', '\u0001', '\b', '\f', '\u001f', '\u007f', ' ', ' ', '﻿', '😀', '𝄞', 'あ', '全', '{', '}', '#', '=', '[', ']', '/', 'a', 'Z', '0']

function isControl(c: string): boolean {
  const code = c.codePointAt(0) ?? 0
  return code < 0x20 || code === 0x7f
}

function hex(code: number, width: number, upper: boolean): string {
  const h = code.toString(16).padStart(width, '0')
  return upper ? h.toUpperCase() : h
}

type Form = 'basic' | 'literal' | 'multilineBasic' | 'multilineLiteral'
const FORMS: Form[] = ['basic', 'literal', 'multilineBasic', 'multilineLiteral']

function maker(next: () => number) {
  const int = (n: number) => Math.floor(next() * n)
  const pick = <T>(xs: readonly T[]): T => xs[int(xs.length)]!
  const chance = (p: number) => next() < p

  const scalar = (): string => {
    const r = next()
    if (r < 0.4) return pick(TRICKY)
    if (r < 0.7) return String.fromCodePoint(0x20 + int(0x5f))
    if (r < 0.85) {
      const code = 0x80 + int(0xffff - 0x80 + 1 - 0x800)
      return String.fromCodePoint(code >= 0xd800 ? code + 0x800 : code)
    }
    return String.fromCodePoint(0x10000 + int(0x110000 - 0x10000))
  }

  const escaped = (c: string): string => {
    const code = c.codePointAt(0) ?? 0
    const upper = chance(0.5)
    if (code <= 0xffff && chance(0.5)) return `\\u${hex(code, 4, upper)}`
    return `\\U${hex(code, 8, upper)}`
  }

  const basicPiece = (c: string, multiline: boolean): string => {
    if (c === '\\') return '\\\\'
    if (c === '"') return multiline && chance(0.3) ? '"' : chance(0.5) ? '\\"' : escaped(c)
    if (c === '\n') return multiline && chance(0.6) ? '\n' : chance(0.5) ? '\\n' : escaped(c)
    if (c === '\r') return chance(0.5) ? '\\r' : escaped(c)
    if (c === '\t') return pick(['\t', '\\t', escaped(c)])
    if (c === '\b') return chance(0.5) ? '\\b' : escaped(c)
    if (c === '\f') return chance(0.5) ? '\\f' : escaped(c)
    if (isControl(c)) return escaped(c)
    return chance(0.75) ? c : escaped(c)
  }

  const blank = () => pick(['', ' ', '\t', '  '])
  const newline = () => (chance(0.7) ? '\n' : '\r\n')

  const body = (form: Form, pieces: number, allowed: (c: string) => boolean): string => {
    let out = ''
    let lastQuote = false
    for (let n = 0; n < pieces; n++) {
      if (form === 'multilineBasic' && chance(0.08)) {
        out += `\\${blank()}${newline()}${chance(0.5) ? blank() : newline() + blank()}`
        lastQuote = false
        continue
      }
      if ((form === 'multilineBasic' || form === 'multilineLiteral') && chance(0.08)) {
        out += newline()
        lastQuote = false
        continue
      }
      const c = scalar()
      if (!allowed(c)) continue
      if (form === 'basic' || form === 'multilineBasic') {
        const piece = basicPiece(c, form === 'multilineBasic')
        // " が 3 つ続くと、複数行の basic string がそこで閉じてしまう。
        if (piece === '"' && lastQuote) continue
        out += piece
        lastQuote = piece === '"'
        continue
      }
      const quote = c === "'"
      if (form === 'literal' && (quote || c === '\n' || c === '\r' || (isControl(c) && c !== '\t'))) continue
      if (form === 'multilineLiteral' && (c === '\r' || (isControl(c) && c !== '\t' && c !== '\n') || (quote && lastQuote))) continue
      out += c
      lastQuote = quote
    }
    return out
  }

  const value = (pieces: number, allowed: (c: string) => boolean): string => {
    const form = pick(FORMS)
    const text = body(form, pieces, allowed)
    if (form === 'basic') return `"${text}"`
    if (form === 'literal') return `'${text}'`
    const open = chance(0.5) ? newline() : ''
    return form === 'multilineBasic' ? `"""${open}${text}"""` : `'''${open}${text}'''`
  }

  const comment = () => (chance(0.2) ? ` # ${body('literal', int(4), () => true)}` : '')

  return (): string => {
    const folders: string[] = []
    const entries: string[] = []
    const count = 1 + int(4)
    for (let n = 0; n < count; n++) {
      const lines = [`[[bookmark]]${comment()}`]
      const keys = [`label${blank()}=${blank()}${value(1 + int(6), () => true)}${comment()}`, `send${blank()}=${blank()}${value(1 + int(8), () => true)}${comment()}`]
      if (chance(0.6)) {
        // "/" は decode がエラーにする。
        const folder = folders.length > 0 && chance(0.4) ? pick(folders) : value(1 + int(4), c => c !== '/')
        folders.push(folder)
        keys.push(`folder${blank()}=${blank()}${folder}${comment()}`)
      }
      if (chance(0.5)) keys.reverse()
      lines.push(...keys)
      entries.push(lines.join(newline()))
    }
    return (chance(0.1) ? '﻿' : '') + (chance(0.3) ? `# prompt-bookmarks${newline()}${newline()}` : '') + entries.join(newline() + newline()) + newline()
  }
}

type Case = { file: string; b: Bookmark[] }

function takenIn(): { made: number; taken: Case[] } {
  const make = maker(random(SEED))
  const taken: Case[] = []
  for (let n = 0; n < FILES; n++) {
    const file = make()
    const d = decode(file)
    if (!hasError(d.problems)) taken.push({ file, b: d.bookmarks })
  }
  return { made: FILES, taken }
}

test('decode が受けたファイルは、encode して decode し直しても同じに戻る（決まった種から 1,000 ファイル）', () => {
  const { made, taken } = takenIn()
  expect(taken.length).toBeGreaterThanOrEqual(made / 2)
  for (const { file, b } of taken) {
    const again = decode(encode(b))
    expect([file, again.problems, again.bookmarks]).toEqual([file, [], b])
  }
})

// 編集画面や登録欄が、normalized の前に持ちうる値で作る。
function rawLists(next: () => number): () => Bookmark[] {
  const int = (n: number) => Math.floor(next() * n)
  const pick = <T>(xs: readonly T[]): T => xs[int(xs.length)]!
  const spaces = () => pick(['', ' ', '  ', '\t', '\u3000', ' \u3000'])
  const middle = () => pick(['', ' ', 'a b', '"', '\\', '\r', '\n', '\r\n', '{x}', 'あ', '😀', '\u2028', '\uFEFF'])
  const newlines = () => Array.from({ length: int(4) }, () => pick(['\n', '\r\n'])).join('')
  return () =>
    Array.from({ length: 1 + int(4) }, (_, n) => {
      const label = `${spaces()}x${n}${middle()}y${spaces()}`
      const send = `${pick(['', ' ', '\n'])}s${middle()}t${pick(['', ' ', '\t', '\r'])}${newlines()}`
      const folder = pick([undefined, 'F', ' G ', '全'])
      return folder === undefined ? { label, send } : { label, folder, send }
    })
}

test('normalized は 2 回目に何も変えず、ファイル・下書き・編集画面が一覧を normalized と同じ値で受ける（決まった種から 1,000 件）', () => {
  const make = rawLists(random(SEED))
  for (let n = 0; n < FILES; n++) {
    const b = make()
    const want = b.map(normalized)
    const draft = draftOf({ base: 'b', items: b })
    const doc = fromDoc({ items: b })
    expect([b, want.map(normalized), decode(encode(want)), typeof draft === 'string' ? draft : draft.items, typeof doc === 'string' ? doc : doc.items]).toEqual([
      b,
      want,
      { bookmarks: want, problems: [] },
      want,
      want,
    ])
  }
})
