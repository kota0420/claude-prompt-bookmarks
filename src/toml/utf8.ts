// 不正な UTF-8 は置き換えずにエラーにする。TOML は正しい UTF-8 を求めており、置き換える
// と、ブックマークの文が黙って変わり、そのまま送られる。
export function decodeUtf8(bytes: Uint8Array): { text: string } | { badOffset: number } {
  let out = ''
  let i = 0
  while (i < bytes.length) {
    const b0 = bytes[i]
    let cp: number
    let n: number
    if (b0 === undefined) {
      return { badOffset: i }
    } else if (b0 < 0x80) {
      cp = b0
      n = 1
    } else if (b0 >= 0xc2 && b0 <= 0xdf) {
      cp = b0 & 0x1f
      n = 2
    } else if (b0 >= 0xe0 && b0 <= 0xef) {
      cp = b0 & 0x0f
      n = 3
    } else if (b0 >= 0xf0 && b0 <= 0xf4) {
      cp = b0 & 0x07
      n = 4
    } else {
      return { badOffset: i }
    }
    if (i + n > bytes.length) {
      return { badOffset: i }
    }
    for (let k = 1; k < n; k++) {
      const b = bytes[i + k]
      if (b === undefined || (b & 0xc0) !== 0x80) {
        return { badOffset: i }
      }
      cp = (cp << 6) | (b & 0x3f)
    }
    const overlong = (n === 3 && cp < 0x800) || (n === 4 && cp < 0x10000)
    if (overlong || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) {
      return { badOffset: i }
    }
    out += String.fromCodePoint(cp)
    i += n
  }
  return { text: out }
}
