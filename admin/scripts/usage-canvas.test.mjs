import test from 'node:test'
import assert from 'node:assert/strict'
import { usageCanvasView, usageLogEmptyMessage, usageHistoryNotice } from '../src/pages/dashboard/usage-records/logic/canvasUsage.ts'
import { usageTaskLabel, usageDuration, receiptNotice } from '../src/pages/dashboard/usage-records/logic/format.ts'

const base = { id: 'ur_canvas_test', userId: 1, userName: '测试', kind: 'video', title: '82', status: 'running', executionMode: 'canvas_protocol_personal', createdAt: '2026-11-13T14:03:08+08:00', durationMs: 0, walletTracked: false }
const canvas = { logVersion: 1, runtime: 'electron', connectionName: '原执行器', clientVersion: '0.1.7', submission: 'accepted', referenceCount: 4, uploadedCount: 4, registeredCount: 4, taskIds: { canvas_id: 'task', canvas_sub_id: 'sub' } }

test('运行中空日志不再误称历史导入，旧协议快照明确日志缺失', () => {
  assert.equal(usageLogEmptyMessage({ ...base, canvas }), '尚未产生阶段日志。')
  assert.match(usageLogEmptyMessage(base), /未保存阶段日志.*无法还原/)
  assert.doesNotMatch(usageLogEmptyMessage(base), /历史记录/)
  assert.match(usageLogEmptyMessage({ ...base, historical: true }), /历史记录/)
  assert.equal(usageLogEmptyMessage({ ...base, executionMode: 'personal_browser', status: 'failed' }), '此请求没有保存执行日志。')
  assert.match(usageHistoryNotice({ ...base, historical: true, canvas }), /中途开始记录/)
})

test('DB3和DB4按真实运行方式分类，未知不猜渠道', () => {
  assert.match(usageCanvasView({ ...base, canvas }).facts[0].value, /DB3/)
  assert.match(usageCanvasView({ ...base, canvas: { ...canvas, runtime: 'chrome' } }).facts[0].value, /DB4/)
  assert.doesNotMatch(usageCanvasView({ ...base, canvas: { ...canvas, runtime: '' } }).facts[0].value, /DB[1-4]/)
  assert.equal(usageCanvasView(base), null)
})

test('已受理的双任务编号用于展示，不创建费用回执', () => {
  const record = { ...base, canvas }
  assert.equal(usageTaskLabel(record), 'task / sub')
  assert.equal(usageTaskLabel({ ...base, canvas: { ...canvas, taskIds: {} } }), '未取得')
  assert.equal(usageTaskLabel({ ...base, executionMode: 'api', usage: { taskId: 'api-task' } }), 'api-task')
  assert.match(receiptNotice(record), /本站不扣模型费用/)
  assert.equal(record.usage, undefined)
})

test('任务82已有安全码作为只读诊断显示，零值保留', () => {
  const view = usageCanvasView({ ...base, canvas: { ...canvas, logVersion: undefined, snapshotOnly: true, diagnostic: { stage: 'generation_poll', httpStatus: 200, businessCode: 0, assetStatus: 3, taskCode: 2 } } })
  assert.equal(view.snapshotOnly, true)
  assert.match(view.diagnosticTitle, /已受理后/)
  assert.deepEqual(view.fields, [{ label: '诊断阶段', value: '查询生成结果' }, { label: 'HTTP 状态', value: '200' }, { label: '业务码', value: '0' }, { label: '素材状态', value: '3' }, { label: '任务码', value: '2' }])
})

test('DB3/DB4已失败的原任务显示已核实的审核含义，旧诊断及日志不改写', () => {
  for (const runtime of ['electron', 'chrome']) {
    const record = { ...base, status: 'failed', events: [{ message: '原始失败日志' }], canvas: { ...canvas, runtime, snapshotOnly: true, diagnostic: { stage: 'generation_poll', assetStatus: 3, taskCode: 2 } } }
    const before = structuredClone(record)
    const view = usageCanvasView(record)
    assert.deepEqual(view.fields.at(-1), { label: '失败原因', value: '内容审核未通过（REVIEW_FAIL）' })
    assert.match(view.diagnosticNotice, /提示词及参考素材/)
    assert.match(view.diagnosticNotice, /无法确定具体哪一项/)
    assert.deepEqual(record, before)
  }
})

test('业务码、素材码、未受理、活动任务和其他通道不被误标成审核失败', () => {
  const diagnostic = { stage: 'generation_poll', assetStatus: 3, taskCode: 2 }
  const verified = { ...base, status: 'failed', canvas: { ...canvas, diagnostic } }
  for (const record of [
    { ...verified, status: 'running' },
    { ...verified, executionMode: 'api' },
    { ...verified, canvas: { ...canvas, submission: 'rejected', diagnostic } },
    ...[
      { stage: 'generation_submit', assetStatus: 3, taskCode: 2 },
      { stage: 'generation_poll', assetStatus: 3, businessCode: 2 },
      { stage: 'generation_poll', assetStatus: 3, assetCode: 2 },
      { stage: 'generation_poll', taskCode: 2 },
      { stage: 'generation_poll', assetStatus: 3, taskCode: '2' },
      { stage: 'generation_poll', assetStatus: 3, taskCode: 999 },
    ].map(d => ({ ...verified, canvas: { ...canvas, diagnostic: d } })),
  ]) {
    const view = usageCanvasView(record)
    assert.equal(view.fields.some(field => field.label === '失败原因'), false)
    assert.doesNotMatch(view.diagnosticNotice, /REVIEW_FAIL|提示词及参考素材/)
  }
})

test('任意阶段文本、异常正文和非法数字不进入诊断', () => {
  const view = usageCanvasView({ ...base, canvas: { ...canvas, submission: 'rejected', diagnostic: { stage: 'https://secret.invalid/?token=secret', httpStatus: 999, businessCode: Infinity, assetStatus: 4, taskCode: '秘密异常正文', assetCode: 9007199254740992 } } })
  assert.deepEqual(view.fields, [])
  assert.doesNotMatch(JSON.stringify(view), /secret|秘密异常/)
  assert.match(view.diagnosticTitle, /提交被拒绝/)
})

test('旧协议耗时只根据已有起止时间计算，不补执行开始或改写记录', () => {
  const record = { ...base, status: 'failed', finishedAt: '2026-11-13T14:05:51+08:00' }
  const before = structuredClone(record)
  assert.equal(usageDuration(record), '2 分 43 秒')
  assert.deepEqual(record, before)
  assert.equal(usageDuration({ ...record, executionMode: 'api' }), '0.0 秒')
  assert.equal(usageDuration({ ...base, canvas }), '执行中')
})
