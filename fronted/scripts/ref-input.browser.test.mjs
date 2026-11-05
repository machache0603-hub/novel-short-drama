// Real contenteditable regression tests; no API requests or dev server needed.
// Use an installed Playwright, or set PLAYWRIGHT_MODULE to its module path.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { before, after, test } from 'node:test'
import ts from 'typescript'

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const source = readFileSync(new URL('../src/pages/storyboard-flow/logic/refInput.ts', import.meta.url), 'utf8')
const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText
let browser, page, editor
before(async () => {
  browser = await chromium.launch({ headless: true, channel: 'chrome' })
  page = await browser.newPage()
  await page.setContent('<div id="editor" contenteditable="true" style="white-space:pre-wrap"></div>')
  await page.evaluate(async code => {
    const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }))
    window.refs = await import(url); URL.revokeObjectURL(url)
  }, code)
  editor = page.locator('#editor')
})
after(async () => { await browser?.close() })
const read = () => editor.evaluate(el => window.refs.refHtmlToText(el))
const render = (text, refs = []) => editor.evaluate((el, { text, refs }) => { el.innerHTML = window.refs.refTextToHtml(text, refs) }, { text, refs })

test('storage round trips preserve line endings, whitespace, literal escapes and special characters', async () => {
  for (const text of ['', '\n', '\n\n', 'A\n', 'A\n\n', 'A\r\nB\r\n', 'A\rB\r', '\n\n  镜头\n\n\n  缩进\t\n<&> "\' 🌙\u00a0\u3000 \\n\\t ${原文}\n\n']) {
    for (let cycle = 0; cycle < 3; cycle++) {
      await render(text)
      assert.equal(await read(), text, JSON.stringify(text))
    }
  }
  assert.equal(await editor.locator('script').count(), 0)
})

test('real Enter and Shift+Enter preserve leading, interior and trailing empty lines', async () => {
  for (const key of ['Enter', 'Shift+Enter']) {
    for (const steps of [[], [key], [key, key], ['甲', key], ['甲', key, key], ['甲', key, key, '乙'], [key, key, '甲', key, '乙', key]]) {
      await editor.fill(''); await editor.focus()
      let expected = ''
      for (const step of steps) {
        if (step === key) { await page.keyboard.press(key); expected += '\n' }
        else { await page.keyboard.insertText(step); expected += step }
        assert.equal(await read(), expected, JSON.stringify(steps))
      }
      await render(expected); assert.equal(await read(), expected)
      await editor.focus(); await page.keyboard.press('Control+End'); await page.keyboard.insertText('续')
      assert.equal(await read(), expected + '续', 'typing after reopen must not swallow the final line')
    }
  }
})

test('pasting text and editing a reopened blank line keep all characters', async () => {
  const text = '\n\n首行\n\n\n尾行\t<&>\\n\u00a0\u3000\n\n'
  await editor.fill(''); await editor.focus()
  await page.evaluate(text => document.execCommand('insertText', false, text), text)
  assert.equal(await read(), text)
  await render(text); await editor.focus(); await page.keyboard.press('Control+End')
  await page.keyboard.press('Backspace'); assert.equal(await read(), text.slice(0, -1))
  await page.keyboard.insertText('末尾'); assert.equal(await read(), text.slice(0, -1) + '末尾')
})

test('reference chips keep exact stored tokens and adjacent newlines when labels change', async () => {
  const text = '\n{{附件： 录 音.wav }}\n\n{{图片:node:旧名称.png}}\n{{参考图:asset}}\n'
  const metas = [{ nodeId: 'node', token: '{{图片:node:旧名称.png}}', name: '当前名称 <&>', thumb: '', kind: 'img' }, { token: '{{参考图:asset}}', name: '人物', thumb: '', kind: 'img' }]
  await render(text, metas)
  assert.equal(await read(), text)
  assert.equal(await editor.locator('.att-ref').count(), 3)
  await editor.evaluate((el, metas) => window.refs.refreshReferenceChips(el, metas), metas.map(meta => ({ ...meta, name: '改名 🐈' })))
  assert.equal(await read(), text)
  await editor.focus(); await page.keyboard.press('Control+End'); await page.keyboard.insertText('下一行')
  assert.equal(await read(), text + '下一行')
})

test('browser block and line-break variants serialize without adding placeholder lines', async () => {
  for (const [html, expected] of [
    ['<br>', ''], ['<div><br></div>', ''], ['甲<div><br></div>', '甲\n'],
    ['<div>甲</div><div><br></div><div>乙</div>', '甲\n\n乙'],
    ['<p>甲</p><p><br></p><p>乙</p>', '甲\n\n乙'],
    ['甲<br><br>乙<br><br>', '甲\n\n乙\n'],
    ['<div>甲<div>乙</div></div><div>丙</div>', '甲\n乙\n丙'],
    ['<div>甲</div>乙', '甲\n乙'],
  ]) {
    await editor.evaluate((el, html) => { el.innerHTML = html }, html)
    assert.equal(await read(), expected, html)
  }
})

test('mixed typing, line breaks and deletion match a plain textarea', async () => {
  const oracle = await browser.newPage()
  await oracle.setContent('<textarea></textarea>')
  const textarea = oracle.locator('textarea')
  await editor.fill(''); await editor.focus(); await textarea.focus()
  let seed = 37
  const actions = ['甲', '乙', ' ', '\u00a0', 'Enter', 'Shift+Enter', 'Backspace', 'Delete', 'ArrowLeft', 'ArrowRight', 'Control+End']
  try {
    for (let i = 0; i < 150; i++) {
      seed = (seed * 16807) % 2147483647
      const action = actions[seed % actions.length]
      for (const target of [page, oracle]) {
        if (action.length > 1) await target.keyboard.press(action)
        else await target.keyboard.insertText(action)
      }
      assert.equal(await read(), await textarea.inputValue(), `step ${i}: ${action}; ${await editor.innerHTML()}`)
      if (i % 17 === 16) {
        await render(await textarea.inputValue())
        await page.keyboard.press('Control+End'); await oracle.keyboard.press('Control+End')
      }
    }
  } finally { await oracle.close() }
})
