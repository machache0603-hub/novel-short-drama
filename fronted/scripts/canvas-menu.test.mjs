import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import ts from 'typescript'

const path = new URL('../src/pages/storyboard-flow/logic/canvasMenu.ts', import.meta.url)
const js = ts.transpileModule(readFileSync(path, 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText
const { orderedCanvases, filterCanvases } = await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'))
const items = [{ id: 'a', name: '帝国之歌', updatedAt: '2026-11-10T01:00:00Z' }, { id: 'b', name: '同名', updatedAt: '2026-11-10T02:00:00Z' }, { id: 'c', name: '同名', updatedAt: '2026-11-10T03:00:00Z' }]
test('当前画布在前，其余按最近修改排序，同名仍按独立 ID 展示', () => {
  assert.deepEqual(orderedCanvases(items, 'a').map(i => i.id), ['a', 'c', 'b'])
  assert.deepEqual(items.map(i => i.id), ['a', 'b', 'c'])
})
test('菜单打开期间保存、后台更新、新增不会让已有行跳动；删除不保留空行', () => {
  const changed = items.map(i => ({ ...i, updatedAt: i.id === 'b' ? '2026-11-12T00:00:00Z' : i.updatedAt }))
  const frozen = ['a', 'c', 'b']
  assert.deepEqual(orderedCanvases(changed, 'a', frozen).map(i => i.id), frozen)
  assert.deepEqual(orderedCanvases([...changed, { id: 'd', name: '新', updatedAt: '2026-11-13T00:00:00Z' }], 'a', frozen).map(i => i.id), ['a', 'c', 'b', 'd'])
  assert.deepEqual(orderedCanvases(changed.filter(i => i.id !== 'c'), 'a', frozen).map(i => i.id), ['a', 'b'])
  assert.deepEqual(orderedCanvases(changed, 'a').map(i => i.id), ['a', 'b', 'c'])
})
test('搜索支持部分名称、多关键词、全半角和大小写，空结果明确', () => {
  assert.deepEqual(filterCanvases(items, '帝国 歌').map(i => i.id), ['a'])
  assert.equal(filterCanvases(items, '同名').length, 2)
  assert.equal(filterCanvases(items, '不存在').length, 0)
  assert.equal(filterCanvases([{ id: 'x', name: 'ＡＢＣ １２３' }], 'abc 12').length, 1)
})
