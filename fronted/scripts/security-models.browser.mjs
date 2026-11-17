// Invoked only by the isolated security fixture. Never sends a generation request.
import assert from 'node:assert/strict'
import path from 'node:path'
import imageCatalog from '../../backend/internal/pkg/publicerr/image_notices.json' with { type: 'json' }

export async function verifyModelSettings({ page, context, auth, guest, adminOrigin, userOrigin, qa, workflowId }) {
 const adminApi = async (url, method = 'GET', data) => {
  const response = await context.request.fetch(adminOrigin + url, { method, data, headers: { Origin: adminOrigin } })
  const result = await response.json(); assert.equal(result.code, 0, `${url}: ${result.message}`); return result.data
 }
 const userApi = async (url, method = 'GET', data) => {
  const response = await guest.request.fetch(userOrigin + url, { method, data, headers: { Origin: userOrigin } })
  const result = await response.json(); assert.equal(result.code, 0, `${url}: ${result.message}`); return result.data
 }
 const upstream = 'https://pricing-fixture.invalid/v1'
 const provider = await adminApi('/api/admin/text-providers', 'POST', { name: '输出上限验收', base: upstream, key: 'fixture-only', models: ['small-window', 'reasoning'] })
 const endpoint = `/api/admin/model-prices/text/${provider.id}`
 await page.route('**/api/admin/model-prices/*/*/catalog', route => route.fulfill({ json: { code: 0, data: { status: 'unavailable', models: [], references: {} } } }))
 await page.goto(adminOrigin + '/admin/#/account-settings/text')
 const card = page.locator('article').filter({ has: page.getByRole('heading', { name: '输出上限验收', exact: true }) })
 await card.getByRole('button', { name: '模型价格', exact: true }).click()
 const dialog = page.getByRole('dialog', { name: '模型价格设置', exact: true })
 const small = dialog.getByRole('group', { name: 'small-window', exact: true })
 const reasoning = dialog.getByRole('group', { name: 'reasoning', exact: true })
 for (const row of [small, reasoning]) {
  await row.getByLabel('输入价格（元 / 百万 Token）').fill('1')
  await row.getByLabel('输出价格（元 / 百万 Token）').fill('2')
 }
 await small.getByLabel('最大输出 Token（可选）').fill('0')
 await dialog.getByRole('button', { name: '保存模型价格', exact: true }).click()
 await dialog.getByRole('alert').filter({ hasText: '1–65536' }).waitFor()
 await small.getByLabel('最大输出 Token（可选）').fill('2048')
 await small.getByLabel('输出上限参数（可选）').selectOption('max_tokens')
 await reasoning.getByLabel('最大输出 Token（可选）').fill('512')
 await reasoning.getByLabel('输出上限参数（可选）').selectOption('max_completion_tokens')
 await dialog.getByRole('button', { name: '保存模型价格', exact: true }).click()
 await dialog.waitFor({ state: 'hidden' })
 const saved = await adminApi(endpoint)
 assert.equal(saved.models.find(row => row.model === 'small-window').price.maxOutputTokens, 2048)
 assert.equal(saved.models.find(row => row.model === 'reasoning').price.outputTokenParameter, 'max_completion_tokens')
 await card.getByRole('button', { name: '模型价格', exact: true }).click()
 assert.equal(await small.getByLabel('最大输出 Token（可选）').inputValue(), '2048')
 assert.equal(await reasoning.getByLabel('输出上限参数（可选）').inputValue(), 'max_completion_tokens')
 await small.getByLabel('最大输出 Token（可选）').scrollIntoViewIfNeeded()
 await page.screenshot({ path: path.join(qa, 'text-output-settings-desktop.png') })
 await page.setViewportSize({ width: 390, height: 844 }); await page.emulateMedia({ colorScheme: 'dark' })
 await small.getByLabel('最大输出 Token（可选）').scrollIntoViewIfNeeded()
 await page.screenshot({ path: path.join(qa, 'text-output-settings-mobile-dark.png') })
 // Clearing only the override inherits the current default, while retaining prices and parameter.
 await small.getByLabel('最大输出 Token（可选）').fill('')
 await dialog.getByRole('button', { name: '保存模型价格', exact: true }).click()
 await dialog.waitFor({ state: 'hidden' })
 const cleared = (await adminApi(endpoint)).models.find(row => row.model === 'small-window')
 assert.equal(cleared.price.maxOutputTokens, undefined); assert.equal(cleared.price.outputTokenParameter, 'max_tokens'); assert.equal(cleared.price.outputPrice, '2')
 await page.setViewportSize({ width: 1440, height: 1000 }); await page.emulateMedia({ colorScheme: 'light' })

 await adminApi(`/api/admin/text-providers/${provider.id}/enabled`, 'PUT', { enabled: true })
 await adminApi('/api/admin/model-routes', 'POST', { kind: 'text', model: 'small-window', name: '平台文字验收', enabled: true, threshold: 5, members: [{ provider: provider.id, priority: 1 }] })
 const videoCatalog = await adminApi('/api/admin/video-providers')
 const videoModel = videoCatalog.modelsByProtocol['seedance-video-tasks'][0]
 assert.ok(videoModel)
 const video = await adminApi('/api/admin/video-providers', 'POST', { name: '视频地址验收', protocol: 'seedance-video-tasks', base: new URL(upstream).origin, key: 'fixture-only', publicBase: '', models: [videoModel] })
 await adminApi(`/api/admin/video-providers/${video.id}/enabled`, 'PUT', { enabled: true })
 await adminApi('/api/admin/model-routes', 'POST', { kind: 'video', model: videoModel, name: '平台视频验收', enabled: true, threshold: 5, members: [{ provider: video.id, priority: 1 }] })
 const ownBase = 'https://user-fixture.invalid/v1'
 await userApi('/api/workflows/models', 'POST', { name: '自建文字验收', base: ownBase, key: 'fixture-only', model: 'own-model' })
 const textList = await userApi('/api/workflows/models'), videoList = await userApi('/api/workflows/video-models')
 const platformText = textList.filter(model => model.source === 'platform'), platformVideo = videoList.list.filter(model => model.source === 'platform')
 assert.ok(platformText.length && platformVideo.length)
 for (const model of [...platformText, ...platformVideo]) assert.equal(Object.hasOwn(model, 'base'), false)
 assert.equal(textList.find(model => model.source === 'user').base, ownBase)

 const created = workflowId ? await userApi(`/api/workflows/${workflowId}`) : await userApi('/api/workflows', 'POST', { name: '模型显示验收' })
 const workflow = created.workflow.id
 const node = { id: 'work-fixture', title: '文字验收节点', role: 'work', icon: '', io: false, x: 100, y: 100, model: 'route-text:small-window', instructions: '', instr: '', input: '仅检查页面，不生成', reads: [], writes: [], inputs: [], outputs: [] }
 await userApi(`/api/workflows/${workflow}`, 'PUT', { name: '模型显示验收', nodes: [node, { ...node, id: 'image-fixture', title: '审核失败验收', role: 'image', x: 560, model: '' }], edges: [], deletedNodeIds: created.workflow.nodes.map(node => node.id) })
 // Simulate a historical raw failure response; no task is submitted or persisted as failed.
 await auth.route(`**/api/workflows/${workflow}**`, async route => {
  if (route.request().method() !== 'GET' || ![`/api/workflows/${workflow}`, `/api/workflows/${workflow}/canvas`].includes(new URL(route.request().url()).pathname)) return route.continue()
  const response = await route.fetch(), body = await response.json()
  body.data.workflow.nodes.find(node => node.id === 'image-fixture').imageGeneration = { id: 'old-fixture', status: 'failed', progress: 0, error: 'upstream_error: HTTP 403: generated images appear to be unsafe' }
  return route.fulfill({ response, json: body })
 })
 await auth.setViewportSize({ width: 1440, height: 1000 })
 await auth.goto(userOrigin + '/#/storyboard-flow')
 const canvasSelector = auth.getByLabel('切换到我的画布', { exact: true })
 await canvasSelector.or(auth.getByLabel('画布顶部工具栏', { exact: true })).first().waitFor()
 if (await canvasSelector.isVisible()) await canvasSelector.selectOption(workflow)
 // 文案只取共享的封闭目录 image_notices.json，不在测试里另写一份。历史原始错误应归为“内容检查”：
 // 卡片只放简短标签，完整说明在详情入口中；任何位置都不出现上游原文、状态码或任务凭据。
 const notice = imageCatalog.notices.content
 const imageCard = auth.locator('[data-node-id="image-fixture"]')
 const trigger = imageCard.locator('[data-task-corner-notice] button').first()
 await trigger.waitFor()
 assert.equal((await trigger.innerText()).trim(), notice.label)
 assert.match(await trigger.getAttribute('aria-label'), new RegExp(`^${notice.label}：.*查看详情与操作$`))
 assert.ok(!(await imageCard.innerText()).includes(notice.message), '卡片本身不铺开完整说明')
 await auth.screenshot({ path: path.join(qa, 'content-review-error.png') })
 await trigger.click()
 const popover = auth.getByRole('dialog', { name: `${notice.label}详情与操作`, exact: true })
 await popover.getByText(notice.message, { exact: true }).waitFor()
 await popover.getByRole('button', { name: '查看详情', exact: true }).click()
 const details = auth.getByRole('dialog', { name: `${notice.label}详情`, exact: true })
 await details.getByText(notice.message, { exact: true }).waitFor()
 await auth.screenshot({ path: path.join(qa, 'content-review-details.png') })
 const leaked = await auth.evaluate(() => document.documentElement.outerHTML)
 for (const secret of ['unsafe', 'upstream_error', 'HTTP 403', 'pricing-fixture.invalid', 'fixture-only']) assert.ok(!leaked.includes(secret), `页面泄露 ${secret}`)
 await details.getByRole('button', { name: '关闭', exact: true }).click()
 await details.waitFor({ state: 'hidden' })
 if (await popover.isVisible()) await popover.getByRole('button', { name: '关闭任务状态' }).click()
 await auth.getByText('仅检查页面，不生成', { exact: true }).first().click({ button: 'right' })
 await auth.getByRole('menuitem', { name: /AI 创建任务块/ }).click()
 await auth.getByRole('button', { name: '管理模型', exact: true }).click()
 const models = auth.getByRole('dialog', { name: '模型设置', exact: true })
 await models.getByText('平台文字验收', { exact: true }).waitFor()
 assert.ok(!(await models.innerText()).includes(upstream)); assert.ok((await models.innerText()).includes(ownBase))
 await auth.screenshot({ path: path.join(qa, 'public-model-settings.png') })
 return ['per-model-settings-save-reopen-reset', 'invalid-limit-rejected', 'desktop-mobile-dark-pricing', 'public-model-apis-omit-base', 'user-owned-base-retained', 'canvas-model-settings-hide-platform-base', 'historical-unsafe-error-render']
}
