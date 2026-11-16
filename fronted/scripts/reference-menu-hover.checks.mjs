import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'

export async function verifyReferenceHover({ page, menu, editor, mention, picker, openEditor, until, checks, artifacts, library }) {
  const main = () => menu().locator('[data-reference-main]')
  const sub = () => menu().locator('[data-reference-submenu]')
  const source = name => main().getByRole('option', { name: new RegExp(name) })
  const shot = async name => { if (artifacts) await page.screenshot({ path: resolve(artifacts, name + '.png'), animations: 'disabled' }) }
  const requests = []
  const record = req => { if (new URL(req.url()).pathname === '/api/assets') requests.push(req.url()) }
  library.push(...Array.from({ length: 24 }, (_, index) => ({ ...library[0], id: 'hover-' + index, name: `分镜参考 ${index + 1}.png` })))
  page.on('request', record)
  await page.setViewportSize({ width: 1440, height: 1000 })
  await openEditor('target')
  await page.evaluate(() => document.documentElement.dataset.theme = 'dark')
  await mention('@')
  const before = requests.length
  await source('从资产库选择').hover(); await page.mouse.move(20, 20); await pause(350)
  assert.equal(await sub().count(), 0); assert.equal(requests.length, before)
  checks.push('brief hover does not open a panel or fetch the asset library')

  await source('从画布选择').hover(); await sub().waitFor()
  assert.equal(await menu().getAttribute('data-side'), 'right')
  assert.equal(await main().isVisible(), true)
  assert.notEqual(await main().evaluate(el => getComputedStyle(el).animationName), 'none')
  const from = await source('从画布选择').boundingBox()
  const to = await sub().getByRole('option', { name: /画布场景/ }).boundingBox()
  // A deliberately slow diagonal path crosses another source before entering
  // the child; its content must not be replaced while the mouse is in transit.
  const start = { x: from.x + from.width / 2, y: from.y + from.height / 2 }
  const end = { x: to.x + to.width / 2, y: to.y + to.height / 2 }
  for (let n = 1; n <= 32; n++) { await page.mouse.move(start.x + (end.x - start.x) * n / 32, start.y + (end.y - start.y) * n / 32); await pause(20) }
  await pause(350)
  assert.equal(await sub().getAttribute('data-reference-submenu'), 'canvas')
  assert.equal(requests.length, before)
  await shot('hover-canvas-dark')
  await sub().getByRole('option', { name: /画布场景/ }).click()
  assert.match(await editor().innerText(), /画布场景/)
  assert.equal(await editor().locator('[data-token="{{图片:scene:画布场景}}"]', {}).count(), 1)
  checks.push('hover opens a right-hand canvas panel; diagonal travel preserves it and inserts the original image')

  await mention('资产引用 @'); await source('从资产库选择').hover()
  await sub().getByRole('option', { name: /资产场景.png/ }).waitFor()
  assert.equal(await picker().count(), 0)
  assert.equal(await editor().innerText(), '资产引用 @')
  await sub().evaluate(el => Promise.allSettled(el.getAnimations({ subtree: true }).map(animation => animation.finished)))
  const foot = await sub().getByRole('button', { name: '打开资产库搜索 / 多选' }).boundingBox()
  await sub().locator('[data-mention-scroll]').evaluate(el => { el.scrollTop = 700 })
  assert.ok(await sub().locator('[data-mention-scroll]').evaluate(el => el.scrollTop > 0))
  assert.deepEqual(await sub().getByRole('button', { name: '打开资产库搜索 / 多选' }).boundingBox(), foot)
  await shot('hover-assets-dark')
  await sub().getByRole('option', { name: /资产场景.png/ }).click()
  assert.match(await editor().innerText(), /资产引用 .*资产场景.png/s)
  await mention('@'); await source('从资产库选择').hover()
  await sub().getByRole('button', { name: '打开资产库搜索 / 多选' }).click()
  await picker().waitFor(); await page.keyboard.press('Escape')
  assert.equal(await editor().innerText(), '@')
  checks.push('asset hover previews scroll independently with a fixed footer; direct insertion and full multi-select both preserve the caret')

  await mention('@'); await page.mouse.move(20, 20)
  await editor().press('ArrowDown'); await editor().press('ArrowRight')
  await sub().getByRole('option', { name: /资产人物.png/ }).waitFor()
  await editor().press('ArrowDown'); await editor().press('Enter')
  assert.match(await editor().innerText(), /资产人物.png/)
  await mention('@'); await editor().press('ArrowRight'); await editor().press('ArrowLeft')
  assert.equal(await sub().count(), 0)
  await editor().press('Escape'); assert.equal(await menu().count(), 0)
  await mention('@'); await source('从画布选择').hover(); await sub().waitFor()
  await main().getByRole('option', { name: /资产场景.png/ }).hover()
  await sub().waitFor({ state: 'detached' }); await editor().press('Enter')
  assert.match(await editor().innerText(), /资产场景.png/)
  checks.push('keyboard Right/Left, Up/Down, Enter and Escape navigate the two-level menu without losing editor focus')

  await mention('@')
  await editor().evaluate(el => { el.style.transform = 'translateX(900px)'; window.dispatchEvent(new Event('resize')) })
  await source('从画布选择').hover(); await sub().waitFor()
  assert.equal(await menu().getAttribute('data-side'), 'left')
  let box = await sub().boundingBox(); assert.ok(box.x >= 12 && box.x + box.width <= 1428)
  await shot('hover-edge-left')
  await editor().evaluate(el => { el.style.transform = ''; window.dispatchEvent(new Event('resize')) })
  await editor().press('Escape'); await editor().press('Escape')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.evaluate(() => document.documentElement.dataset.theme = 'light')
  await mention('@'); await source('从画布选择').click(); await sub().waitFor()
  assert.equal(await menu().getAttribute('data-side'), 'inline')
  assert.equal(await main().isVisible(), false)
  box = await sub().boundingBox(); assert.ok(box.x >= 0 && box.x + box.width <= 391 && box.y >= 0 && box.y + box.height <= 845)
  await shot('hover-narrow-light')
  await sub().getByRole('button', { name: '返回参考来源' }).click()
  assert.equal(await main().isVisible(), true)
  checks.push('edge placement opens left; narrow screens use an in-place child with a working back action')

  await page.setViewportSize({ width: 1440, height: 1000 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await source('从画布选择').hover(); await sub().waitFor()
  assert.equal(await main().evaluate(el => getComputedStyle(el).animationName), 'none')
  assert.equal(await sub().locator(':scope > div').evaluate(el => getComputedStyle(el).animationName), 'none')
  await shot('hover-canvas-light-reduced-motion')
  await page.mouse.move(20, 20); await sub().waitFor({ state: 'detached' })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  checks.push('leaving the menu closes only the child; reduced-motion disables entrance and thumbnail animation')

  let delayedStarted = false, failures = 0
  const route = async route => {
    const q = new URL(route.request().url()).searchParams.get('q')
    if (q === '迟到验收') {
      delayedStarted = true; await pause(650)
      await route.fulfill({ json: { code: 0, data: { items: library.slice(0, 1), next: '', total: 1 } } }).catch(() => {})
    } else if (q === '重试验收') {
      failures++
      await route.fulfill({ json: failures === 1 ? { code: 500, message: 'Fixture temporary failure' } : { code: 0, data: { items: library.slice(0, 1), next: '', total: 1 } } })
    } else await route.continue()
  }
  await page.route('**/api/assets?*', route)
  await mention('@迟到验收'); await source('从资产库选择').hover()
  await until(() => delayedStarted); await source('从画布选择').hover()
  await until(async () => await sub().getAttribute('data-reference-submenu') === 'canvas')
  await pause(750)
  assert.equal(await sub().getAttribute('data-reference-submenu'), 'canvas')
  assert.equal(await sub().getByRole('option', { name: /资产人物.png/ }).count(), 0)
  await editor().press('Escape'); await editor().press('Escape')
  await mention('@重试验收'); await source('从资产库选择').hover()
  await sub().getByRole('button', { name: '重试', exact: true }).click()
  await sub().getByRole('option', { name: /资产人物.png/ }).waitFor()
  assert.equal(failures, 2)
  await page.unroute('**/api/assets?*', route)
  await editor().press('Escape'); await editor().press('Escape')
  page.off('request', record)
  checks.push('late asset responses cannot replace another source; failed preview metadata can be retried')
}
