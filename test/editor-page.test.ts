import { expect, test } from 'claude-code/testing'

import { assemble, PAGE_MODULES, PAGE_TEMPLATE } from '../src/editor.ts'
import { files } from './editor-page.generated.ts'

test('編集ページは実際のテンプレートとモジュールから、mod が入れる順に組み立てられる', () => {
  const template = files[PAGE_TEMPLATE]
  const modules = PAGE_MODULES.map(path => ({ path, text: files[path] }))
  expect([template === undefined, modules.filter(m => m.text === undefined).map(m => m.path)]).toEqual([false, []])
  const page = assemble(template!, modules.map(m => ({ path: m.path, text: m.text! })))
  if (typeof page !== 'string') throw new Error(`the page did not build: ${page.error}`)
  const at = PAGE_MODULES.map(path => page.indexOf(`// ${path}\n`))
  expect([at.every(i => i >= 0), at.every((i, n) => n === 0 || i > at[n - 1]!)]).toEqual([true, true])
})

test('編集ページのモジュールが byId で引く id は、どれもテンプレートにある', () => {
  const ids = new Set([...files[PAGE_TEMPLATE]!.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]))
  const looked = [...new Set(PAGE_MODULES.flatMap(path => [...files[path]!.matchAll(/\bbyId\('([^']+)'\)/g)].map(m => m[1]!)))]
  expect(looked.length).toBeGreaterThan(0)
  expect(looked.filter(id => !ids.has(id))).toEqual([])
})
