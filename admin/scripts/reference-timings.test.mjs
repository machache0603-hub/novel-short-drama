import test from 'node:test'
import assert from 'node:assert/strict'
import { referenceTimingView } from '../src/pages/dashboard/usage-records/logic/referenceTimings.ts'

const timing=(index,assetId)=>({referenceIndex:index,assetId,sha256:String(index+1).repeat(64),bytes:12345,downloadMs:0,pageTransferMs:25,pageValidationMs:5,sdkUploadMs:140})
test('后台按原序号展示分段毫秒和字节，名称不参与身份，旧记录不补零',()=>{
  assert.deepEqual(referenceTimingView({}),[])
  const values=referenceTimingView({canvas:{diagnostic:{referenceTimings:[timing(1,'same-name-b'),timing(0,'same-name-a')]}}})
  assert.deepEqual(values.map(value=>value.assetId),['same-name-a','same-name-b'])
  assert.equal(values[0].fields.find(value=>value.label==='服务器下载').value,'0 ms')
  assert.equal(values[0].fields.some(value=>value.label==='服务器 POST 上传'),false)
  assert.equal(values[0].fields[0].value,'12,345 字节')
})
test('原生通道只展示已有测量，非法数字不作为耗时',()=>{
  const values=referenceTimingView({browser:{referenceTimings:[{...timing(0,'native-a'),authorizationMs:6,serverUploadMs:250,bindingMs:NaN}]}})
  assert.equal(values[0].fields.find(value=>value.label==='服务器 POST 上传').value,'250 ms')
  assert.equal(values[0].fields.find(value=>value.label==='引用绑定').value,'未记录')
})
