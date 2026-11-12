import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { canvasReadinessPage, canvasRefreshSafetyPage } from '../doubao-browser/canvas-readiness.js'
import { nativeFixture } from './native-video-fixture.mjs'

function fixture() {
  const f = nativeFixture(), p = f.add()
  f.sandbox.getComputedStyle = () => ({ visibility: 'visible' })
  const probe = vm.runInContext(`(${canvasReadinessPage.toString()})`, f.sandbox)
  const safety = vm.runInContext(`(${canvasRefreshSafetyPage.toString()})`, f.sandbox)
  const call = () => probe({ sessionURL: f.canvasURL, nodeId: p.nodeId, job: p.job })
  const inspect = nodes => safety({ url: f.canvasURL, nodes: nodes || [{ nodeId: p.nodeId }] })
  return { ...f, p, call, inspect }
}
test('只读核验真实运行时和目标参数，无须输入框或模拟点击', async () => {
  const f = fixture(), a = await f.call(), b = await f.call()
  assert.equal(a.ready, true); assert.equal(a.documentId, b.documentId); assert.equal(a.canvasId, 'canvas')
  assert.match(a.accountHash, /^[a-f0-9]{64}$/)
  assert.equal(f.created.length, 0); assert.equal(f.submitted.length, 0); assert.equal(f.drafts.size, 0)
})
test('外壳已存在但运行时和模型配置尚未就绪分别给出诊断', async () => {
  const f = fixture(); f.projection.status.phase = 'loading'
  assert.equal((await f.call()).reason, 'canvas_runtime_not_ready')
  f.projection.status.phase = 'ready'
  f.services.instructionSets.getSnapshot = () => ({ status: 'loading' })
  assert.equal((await f.call()).reason, 'video_parameters_not_ready')
  assert.equal((await f.run('configure', f.p)).reason, 'video_parameters_not_ready')
  assert.equal(f.drafts.size, 0)
})
test('权限、参数错误、切换地址和缺少核验能力均不能当作成功', async () => {
  const f = fixture()
  f.p.job.model = 'seedance-2.0'
  assert.equal((await f.call()).code, 'model_access')
  f.p.job.model = 'unsupported'
  assert.equal((await f.call()).code, 'parameters')
  f.sandbox.location.href += '9'; assert.equal((await f.call()).code, 'page_changed')
  f.sandbox.location.href = f.canvasURL; f.sandbox.__mojianPageRuntimeV1 = undefined
  assert.equal((await f.call()).reason, 'session_probe_unavailable')
})
test('刷新只允许已确认原节点；生成中、人工节点、草稿修改和未决控制器均阻止', async () => {
  const f = fixture(); assert.equal((await f.inspect()).safe, true)
  assert.equal((await f.inspect([{ nodeId: 'missing' }])).safe, false)
  f.items[f.p.nodeId].asset.status = 'generating'; assert.equal((await f.inspect()).safe, false)
  f.items[f.p.nodeId].asset.status = 'init'
  f.props.get(f.p.nodeId).controller.submitInFlight = true; assert.equal((await f.inspect()).safe, false)
  f.props.get(f.p.nodeId).controller.submitInFlight = false
  f.sandbox.__mojianBatchRetryV1 = { entries: [f.p.nodeId] }
  assert.equal((await f.inspect()).safe, false)
  f.sandbox.__mojianBatchRetryV1 = undefined
  f.add('manual'); assert.equal((await f.inspect()).safe, false)
})
test('刷新前比较持久指纹，不能凭有指纹字段就覆盖人工更改', async () => {
  const f = fixture(); await f.run('configure', f.p)
  const draft = await f.run('prepare-native-draft', f.p)
  assert.equal((await f.inspect()).safe, false)
  const nodes = [{ nodeId: f.p.nodeId, fingerprint: draft.fingerprint }]
  assert.equal((await f.inspect(nodes)).safe, true)
  f.drafts.get(f.p.nodeId).prompt += ' manual change'
  assert.equal((await f.inspect(nodes)).safe, false)
})
