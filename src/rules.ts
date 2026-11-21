// TOML のパーサーもエンジンも要らず、編集画面が使わない決まりを置く。編集画面も
// 使うものは shared.js に置く。

import { isBlank } from './shared.js'

export function separator(box: string): string {
  return box === '' || /\s$/.test(box) ? '' : ' '
}

// 入力欄から読むと、貼り付けや画像は中身でなく代わりの表記になる。そのまま登録すると
// "[Pasted text #1 +30 lines]" が文として保存される。
export function pastedMarker(text: string): string | undefined {
  return /\[(?:Pasted text|Image) #\d+[^\]\n]*\]/.exec(text)?.[0]
}

// cause はエンジンが拒否した理由か、例外を投げた呼び出しの文。エンジンが cause を付ける
// のは自分で拒否したときだけで、フックが弾いたときには無い。
export function notFilled(cause: string | undefined, text?: string): string {
  const why = cause === 'dialog' ? '（ダイアログが開いています）' : cause === 'no_composer' ? '（このセッションには入力欄がありません）' : cause ? `（${cause}）` : ''
  return `入力欄に入れられませんでした${why}${text ? `: ${text}` : ''}`
}

// /name の実行を拒否されたとき。知らない名前での拒否だけは、エンジンの理由の文言で
// 見分ける。ほかの理由（ターンが待つフック、Stop の後、ホストの制限）は、実行できな
// かったと言う。
export function notRun(name: string, reason: string): string {
  return reason.includes(`no command named /${name}`) ? `/${name} はこのセッションにありません（${reason}）` : `/${name} を実行できませんでした（${reason}）`
}

export function preview(text: string, n: number): string {
  const [firstLine = ''] = text.split('\n')
  const cut = text.includes('\n') || [...firstLine].length > n
  return [...firstLine].slice(0, n).join('') + (cut ? ' …' : '')
}

type Segment = { text: string } | { name: string; raw: string }

// 空のオブジェクトやブロック、行の終わりで開く波括弧をエスケープ無しで書けるように、
// プレースホルダにしない波括弧がある。記法は src/bookmarks.ts の SEND_RULES。
function segments(send: string): Segment[] {
  const out: Segment[] = []
  let lit = ''
  for (let i = 0; i < send.length; i++) {
    if (send.startsWith('{{', i) || send.startsWith('}}', i)) {
      lit += send[i]
      i++
      continue
    }
    const m = send[i] === '{' ? /^\{([^{}\r\n\u2028\u2029]+)\}/.exec(send.slice(i)) : null
    const name = m?.[1]?.trim()
    if (m && name) {
      if (lit) out.push({ text: lit })
      lit = ''
      out.push({ name, raw: m[0] })
      i += m[0].length - 1
      continue
    }
    lit += send[i]
  }
  if (lit) out.push({ text: lit })
  return out
}

export function placeholders(send: string): string[] {
  return [...new Set(segments(send).flatMap(s => ('name' in s ? [s.name] : [])))]
}

// 空のプレースホルダがある文は送らない。/summarize や /deploy が引数なしで実行されてしまう。
export function emptyPlaceholders(send: string, values: Record<string, string>): string[] {
  return placeholders(send).filter(n => isBlank(values[n] ?? ''))
}

// 値の無いプレースホルダは書いたとおり（{ issue } なら { issue }）に残す。入力欄に入れた文で、
// まだ埋めていない所が見えるように。
export function fill(send: string, values: Record<string, string>): string {
  return segments(send)
    .map(s => ('text' in s ? s.text : isBlank(values[s.name] ?? '') ? s.raw : values[s.name]))
    .join('')
}
