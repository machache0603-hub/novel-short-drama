// Browser plugin is unavailable; isolated Playwright Chromium exercises actual
// MAIN serialization, DOM visibility and React context identity. No real API.
import test from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from '../../services/doubao-host/node_modules/playwright/index.mjs'
import progress from './progress.js'
import fixture from './tests/reference-browser-fixture.cjs'
const cp = { jobId:'cv_progress',attempt:1,submission:'accepted',conversationId:'conversation-1',workspaceId:'workspace-1',itemId:'item-1',requestId:'request-1',taskIds:{canvas_id:'canvas-1',canvas_sub_id:'sub-1'} }
test('MAIN reads only the bound native overlay and never percentages from prompts or other nodes',async()=>{
  const browser=await chromium.launch({headless:true})
  try{
    const context=await browser.newContext(),page=await context.newPage()
    const calls=[]
    await context.route('**/*',async route=>{
      const url=new URL(route.request().url());calls.push(url.pathname)
      assert.equal(url.origin,'https://www.doubao.com')
      if(url.pathname==='/fixture/progress-state')return route.fulfill({json:{node:{id:cp.itemId,ext:{mojian_canvas_protocol_v1:'cv_progress:1'}},percent:37.5}})
      if(url.pathname==='/chat/conversation-1')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><body><p>Prompt: 98%</p><script>'+fixture.progressScript()+'</script>'})
      if(url.pathname==='/favicon.ico')return route.fulfill({status:204})
      assert.fail('unexpected progress request '+url.pathname)
    })
    await page.goto('https://www.doubao.com/chat/conversation-1')
    await page.locator('[data-id="item-1"] [role="status"]').waitFor()
    await page.evaluate(()=>clearInterval(window.__fixtureProgressTimer))
    assert.equal(await page.evaluate(source=>(0,eval)('('+source+')')('probe',{id:'cv_progress',attempt:1}),progress.pageProgress.toString()).then(value=>value.state),'can_open')
    const sample=(checkpoint=cp)=>page.evaluate(({source,checkpoint})=>(0,eval)('('+source+')')('read',{id:'cv_progress',attempt:1,checkpoint}),{source:progress.pageProgress.toString(),checkpoint})
    assert.equal((await sample()).generationPercent,37.5)
    const status=page.locator('[data-id="item-1"] [role="status"]')
    for(const text of ['0%','100%','37％']){await status.evaluate((el,text)=>el.innerText=text,text);assert.equal((await sample()).generationPercent,Number.parseFloat(text))}
    for(const text of ['-1%','101%','37% 38%','0.5.37%','NaN%','generation started']){await status.evaluate((el,text)=>el.innerText=text,text);assert.equal((await sample()).state,'unavailable')}
    await status.evaluate(el=>el.innerText='37%')
    for(const patch of [{itemId:'other'},{workspaceId:'other'},{attempt:2},{submission:'unknown'}])assert.equal((await sample({...cp,...patch})).state,'unavailable')
    await page.evaluate(()=>{window.__fixtureProgressState.document.itemsById['item-1'].ext.mojian_canvas_protocol_v1='different:1'})
    assert.equal((await sample()).state,'unavailable')
    await page.evaluate(()=>{window.__fixtureProgressState.document.itemsById['item-1'].ext.mojian_canvas_protocol_v1='cv_progress:1'})
    await status.evaluate(el=>el.setAttribute('aria-label','等待生成视频'));assert.equal((await sample()).state,'unavailable')
    await status.evaluate(el=>{el.setAttribute('aria-label','正在生成视频');el.style.display='none'});assert.equal((await sample()).state,'unavailable')
    await status.evaluate(el=>el.style.display='')
    await page.evaluate(()=>{const p=document.createElement('progress');p.max=100;p.value=37;document.querySelector('[data-id="item-1"] [role="status"]').append(p)})
    assert.equal((await sample()).generationPercent,37)
    await page.evaluate(()=>document.querySelector('progress').value=38);assert.equal((await sample()).state,'unavailable')
    await page.evaluate(()=>{const b=document.createElement('button');b.textContent='登录';document.body.append(b)})
    const probe=await page.evaluate(source=>(0,eval)('('+source+')')('probe',{id:'cv_progress',attempt:1}),progress.pageProgress.toString())
    assert.equal(probe.state,'unavailable')
    assert.ok(calls.every(path=>['/chat/conversation-1','/fixture/progress-state','/favicon.ico'].includes(path)))
    await context.close()
  }finally{await browser.close()}
})
