import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import ts from 'typescript'
import React from 'react'
import { renderToString } from 'react-dom/server'

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..'), require=createRequire(import.meta.url), cache=new Map()
function load(path) {
  if(path.endsWith('.json'))return {__esModule:true,default:JSON.parse(readFileSync(path,'utf8'))}
  if(cache.has(path))return cache.get(path).exports
  const module={exports:{}};cache.set(path,module)
  const code=ts.transpileModule(readFileSync(path,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText
  new Function('require','module','exports',code)(name=>{
    if(name.endsWith('.css'))return new Proxy({},{get:(_,key)=>key==='__esModule'?false:String(key)})
    if(!name.startsWith('.'))return require(name)
    const base=resolve(dirname(path),name);return load([base,base+'.ts',base+'.tsx'].find(existsSync))
  },module,module.exports)
  return module.exports
}
const image=load(resolve(root,'src/utils/imageErrors.ts'))
const {imageNodeFeedback}=load(resolve(root,'src/pages/storyboard-flow/logic/imageTaskFeedback.ts'))
const Notice=load(resolve(root,'src/pages/storyboard-flow/components/TaskCardNotice.tsx')).default
const Content=load(resolve(root,'src/pages/storyboard-flow/components/TaskCardNoticePopover.tsx')).TaskCardNoticeContent
const opened=props=>renderToString(React.createElement(Content,{...props,mode:'pinned',id:'image-notice',lines:[props.message].filter(Boolean),description:'阶段进度',officialUrl:image.useOfficialImageHelp(props.helpUrl)}))
const catalog=JSON.parse(readFileSync(resolve(root,'../backend/internal/pkg/publicerr/image_notices.json'),'utf8'))

test('configured numerical limit messages survive closed presentation without leaking raw diagnostics',()=>{
  for(const raw of ['单张参考图须小于 30MB','参考图合计须小于 120MB','参考图最多 32 张','图片请求超过 72MB，请减少参考图或缩短提示词后重试']){
    assert.equal(image.imagePublicMessage(raw,'reference_size'),raw)
    assert.equal(imageNodeFeedback({role:'image',imageGeneration:{status:'failed',error:raw}}).message,raw)
    for(const bad of [raw+' https://private.example',raw+'<script>','private '+raw])assert.equal(image.imagePublicMessage(bad,'reference_size'),catalog.notices.reference_size.message)
  }
})

test('backend and browser classify the same historical and local errors',()=>{
  const cases=JSON.parse(readFileSync(resolve(root,'../backend/internal/pkg/publicerr/testdata/image_cases.json'),'utf8'))
  for(const item of cases)assert.equal(image.imageErrorCode(item.raw,undefined,item.businessCode),item.want,item.raw)
  assert.equal(image.imageErrorCode('unsafe','https://evil.example'), 'content')
  assert.equal(image.imageErrorCode('','constructor'), undefined)
})

test('all 37 messages render complete text, with only applicable official URLs',()=>{
  assert.equal(Object.keys(catalog.notices).length,37)
  for(const [code,item] of Object.entries(catalog.notices)){
    assert.equal(image.imageErrorCode(item.message),code)
    const props=image.imageErrorNotice(code,'route-image:b/gpt-image-2')
    const html=renderToString(React.createElement(Notice,props))
    assert.ok(html.includes(item.message),code)
    assert.doesNotMatch(html,/<p>|<a |data-task-notice-popover/)
    const expanded=opened(props)
    assert.ok(expanded.includes(item.message),code)
    if(item.doc){assert.ok(expanded.includes('href="'+catalog.docs[item.doc]+'"'));assert.ok(expanded.includes('>'+catalog.docs[item.doc]+'</a>'));assert.match(expanded,/noopener noreferrer/)}
    else assert.doesNotMatch(expanded,/<a /)
    assert.equal(image.imageErrorNotice(code,'managed-image:legacy:gpt-image-2').helpUrl,props.helpUrl)
    for(const model of ['route-image:gemini-3.1-flash-image-preview','user:my-image',''])assert.equal(image.imageErrorNotice(code,model).helpUrl,undefined)
  }
  for(const url of ['javascript:alert(1)','https://developers.openai.com.evil.test/help','https://private.example/key=secret',catalog.docs.image+'?key=secret'])assert.doesNotMatch(opened({label:'错误',helpUrl:url}),/<a /)
})

test('pending delivery and paused states do not become failed or acquire retry generation actions',()=>{
  const node={model:'route-image:gpt-image-2',imageGeneration:{id:'same',status:'running',phase:'downloading',progress:80,noticeCode:'download_failed',notice:catalog.notices.download_failed.message}}
  const before=structuredClone(node), feedback=imageNodeFeedback(node)
  assert.equal(feedback.tone,'status');assert.equal(feedback.progress,80)
  assert.equal(feedback.label,'生成图片获取失败');assert.equal(feedback.helpUrl,undefined)
  assert.deepEqual(node,before)
  assert.equal(imageNodeFeedback({...node,imageGeneration:{...node.imageGeneration,paused:true}}).tone,'paused')
  assert.equal(imageNodeFeedback({...node,imageGeneration:{...node.imageGeneration,status:'succeeded'}}),undefined)
  assert.equal(imageNodeFeedback({...node,imageGeneration:{status:'failed',errorCode:'content',error:'unsafe private.example'}}).message,catalog.notices.content.message)
})

test('explicit upstream no-image failure is distinct from successful results awaiting retrieval',()=>{
  const raw='服务商图片任务 imgtask_fixture 失败：invalid_upstream_response: upstream returned no usable image data'
  const node={model:'route-image:gpt-image-2.5-sunburst',imageGeneration:{id:'same',status:'failed',error:raw}}
  const before=structuredClone(node), notice=imageNodeFeedback(node)
  assert.equal(notice.label,'模型未生成图片')
  assert.equal(notice.message,catalog.notices.result_no_image.message)
  assert.equal(notice.helpUrl,catalog.docs.image)
  assert.equal(notice.tone,'error')
  assert.deepEqual(node,before)
  assert.equal(imageNodeFeedback({...node,model:'route-image:gemini-3.1-flash-image-preview'}).helpUrl,undefined)
  const pending={...node,imageGeneration:{id:'same',status:'running',phase:'generating',progress:30,notice:'服务商已生成但未返回图片，将继续获取原任务 invalid_upstream_response'}}
  assert.equal(imageNodeFeedback(pending).label,catalog.notices.result_missing.label)
  assert.equal(imageNodeFeedback(pending).tone,'status')
})
