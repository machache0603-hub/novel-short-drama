import test from 'node:test'
import assert from 'node:assert/strict'
import { currentModelPrice, modelPriceSubmission } from '../src/components/ModelPricing/logic/modelPricingDraft.ts'
import { resolveHash } from '../src/utils/adminRoutes.ts'
test('助手设置地址可直达，原设置缺省地址继续指向并发',()=>{assert.equal(resolveHash('#/settings/agent').route.tab,'agent');assert.equal(resolveHash('#/settings').canonical,'#/settings/concurrency')})
test('模型工具能力三态随文本价格保存，不影响金额或输出参数',()=>{
  const row={model:'test',mode:'per_token',textOutput:{defaultMaxTokens:1024,parameters:['max_tokens']}}
  for(const supportsTools of [undefined,true,false]){const price={mode:'per_token',inputPrice:'1',outputPrice:'2',maxOutputTokens:512,outputTokenParameter:'max_tokens',supportsTools};assert.deepEqual(currentModelPrice(row,price),price);const submitted=modelPriceSubmission([row],{test:price});assert.equal(submitted.error,'');assert.equal(submitted.prices.test.supportsTools,supportsTools)}
})
