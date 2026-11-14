import assert from 'node:assert/strict'
import test from 'node:test'
import {parseReferenceLimits,referenceLimitDefaults,referenceLimitDraft,referenceLimitSummary,MiB} from '../src/pages/dashboard/image-models/logic/referenceLimits.ts'

test('empty draft and reset preserve protocol defaults without materializing overrides',()=>{
  for(const protocol of ['image-tasks','xuetianai']){
    const parsed=parseReferenceLimits(referenceLimitDraft(),protocol)
    assert.equal(parsed.error,'');assert.deepEqual(parsed.limits,{})
    assert.deepEqual(parsed.effective,referenceLimitDefaults(protocol))
    assert.match(referenceLimitSummary({protocol}),/默认限制.*14 张.*50MB.*80MB/)
  }
  const edited=referenceLimitDraft({maxReferences:32,maxImageBytes:100*MiB,maxTotalBytes:300*MiB,autoCompress:false})
  assert.equal(edited.maxImageBytes,'100');assert.equal(edited.autoCompress,'off')
  assert.equal(parseReferenceLimits(referenceLimitDraft(),'image-tasks').effective.autoCompress,true)
})

test('form validates numeric ranges and dependent limits; explicit false survives save payload',()=>{
  for(const [field,value] of [['maxReferences','33'],['maxReferences','1.5'],['maxImageBytes','101'],['maxTotalBytes','301'],['maxRequestBytes','513'],['compressionThresholdBytes','0.249'],['compressionMaxEdge','511'],['compressionMaxEdge','8193']])assert.ok(parseReferenceLimits({...referenceLimitDraft(),[field]:value},'image-tasks').error,field)
  assert.match(parseReferenceLimits({...referenceLimitDraft(),maxImageBytes:'100'},'image-tasks').error,/合计/)
  assert.match(parseReferenceLimits({...referenceLimitDraft(),maxImageBytes:'1',maxTotalBytes:'1'},'image-tasks').error,/阈值/)
  const parsed=parseReferenceLimits({...referenceLimitDraft(),maxReferences:'32',maxImageBytes:'100',maxTotalBytes:'300',maxRequestBytes:'48',autoCompress:'off',compressionThresholdBytes:'0.25',compressionMaxEdge:'8192'},'image-tasks')
  assert.equal(parsed.error,'');assert.equal(parsed.limits.autoCompress,false)
  assert.equal(parsed.limits.compressionThresholdBytes,256*1024);assert.match(parsed.warning,/1.37/)
  assert.deepEqual(parseReferenceLimits({...referenceLimitDraft(),autoCompress:'off',compressionMaxEdge:'8192'},'xuetianai').limits,{})
})

test('effective summary distinguishes defaults, explicit overrides and synchronous body cap',()=>{
  assert.match(referenceLimitSummary({protocol:'image-tasks',referenceLimits:{maxReferences:20,autoCompress:false}}),/自定义限制.*20 张.*压缩关闭/)
  assert.match(referenceLimitSummary({protocol:'xuetianai'}),/请求体不额外限制/)
  assert.match(referenceLimitSummary({protocol:'xuetianai',referenceLimits:{maxRequestBytes:72*MiB}}),/72MB/)
})
