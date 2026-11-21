// TOML の整数は 64 ビットなので、整数は bigint にする。
export type TomlValue = string | bigint | number | boolean | TomlDateTime | TomlValue[] | TomlTable
export type TomlTable = { [key: string]: TomlValue }

export type LocalDate = { year: number; month: number; day: number }
export type LocalTime = { hour: number; minute: number; second: number; nanosecond: number }

// タグを付けたオブジェクトでなくクラスにする。"kind" というキーのあるテーブルを日時と
// 取り違えないように。
export class TomlDateTime {
  constructor(
    readonly kind: 'offset-datetime' | 'local-datetime' | 'local-date' | 'local-time',
    readonly date: LocalDate | undefined,
    readonly time: LocalTime | undefined,
    readonly offsetMinutes: number | undefined,
  ) {}

  toString(): string {
    const parts: string[] = []
    if (this.date) {
      parts.push(`${pad(this.date.year, 4)}-${pad(this.date.month, 2)}-${pad(this.date.day, 2)}`)
    }
    if (this.time) {
      let t = `${pad(this.time.hour, 2)}:${pad(this.time.minute, 2)}:${pad(this.time.second, 2)}`
      if (this.time.nanosecond !== 0) {
        t += '.' + pad(this.time.nanosecond, 9).replace(/0+$/, '')
      }
      parts.push(t)
    }
    let s = parts.join('T')
    if (this.offsetMinutes !== undefined) {
      if (this.offsetMinutes === 0) {
        s += 'Z'
      } else {
        const m = Math.abs(this.offsetMinutes)
        s += `${this.offsetMinutes < 0 ? '-' : '+'}${pad(Math.floor(m / 60), 2)}:${pad(m % 60, 2)}`
      }
    }
    return s
  }
}

function pad(n: number, width: number): string {
  return String(n).padStart(width, '0')
}

export class TomlError extends Error {
  constructor(
    readonly line: number,
    readonly column: number,
    readonly reason: string,
  ) {
    super(`${line} 行目 ${column} 文字目: ${reason}`)
  }
}
