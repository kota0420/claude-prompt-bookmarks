export function parentDir(p: string): string | undefined {
  const i = p.replace(/\/+$/, '').lastIndexOf('/')
  if (i < 0) return undefined
  return i === 0 ? '/' : p.slice(0, i)
}

export function join(dir: string, rel: string): string {
  return dir.endsWith('/') ? dir + rel : `${dir}/${rel}`
}
