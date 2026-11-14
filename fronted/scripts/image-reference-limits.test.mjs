import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import ts from 'typescript'

const root=fileURLToPath(new URL('../src/pages/storyboard-flow/logic/',import.meta.url)),cache=new Map()
function load(path){
  if(path.endsWith('/api/asset.ts')||path.endsWith('\\api\\asset.ts'))return{assetPreviewUrl:id=>'/preview/'+id}
  if(cache.has(path))return cache.get(path)
  const module={exports:{}};cache.set(path,module.exports)
  new Function('module','exports','require',ts.transpileModule(readFileSync(path,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText)(module,module.exports,name=>load(resolve(dirname(path),name+'.ts')))
  return module.exports
}
const {imageReferenceLimits,imageReferenceUploadBatches}=load(resolve(root,'imageReferenceLimits.ts'))
const {imageReferenceError,imageFileError}=load(resolve(root,'imageTask.ts'))
const {mentionReferencePatch}=load(resolve(root,'mentionReferencePatch.ts'))
const {imageParameterView}=load(resolve(root,'imageParameters.ts'))
const MiB=1024*1024,image=(id,size=1)=>({assetId:id,name:'同名.png',kind:'img',mime:'image/png',size})

test('missing and malformed limits retain old byte defaults and legacy model count',()=>{
  assert.deepEqual(imageReferenceLimits(),{maxReferences:14,maxImageBytes:50*MiB,maxTotalBytes:80*MiB})
  assert.deepEqual(imageReferenceLimits({maxReferences:9}),{maxReferences:9,maxImageBytes:50*MiB,maxTotalBytes:80*MiB})
  assert.equal(imageReferenceLimits({maxReferences:14,referenceLimits:{maxReferences:NaN,maxImageBytes:-1,maxTotalBytes:0}}).maxImageBytes,50*MiB)
  assert.match(imageReferenceError([image('a',50*MiB)]),/50MB/)
  assert.match(imageReferenceError(Array.from({length:15},(_,i)=>image(String(i)))),/14 张/)
})

test('all limit errors reflect actual values, including raised counts and sizes',()=>{
  const limits={maxReferences:32,maxImageBytes:100*MiB,maxTotalBytes:300*MiB}
  assert.equal(imageReferenceError(Array.from({length:32},(_,i)=>image(String(i))),limits),'')
  assert.equal(imageFileError([{type:'image/png',size:60*MiB}],false,limits),'')
  assert.match(imageReferenceError([image('a',100*MiB)],limits),/100MB/)
  assert.match(imageReferenceError(Array.from({length:4},(_,i)=>image(String(i),75*MiB)),limits),/300MB/)
  assert.match(imageReferenceError(Array.from({length:33},(_,i)=>image(String(i))),limits),/32 张/)
  const strict={maxReferences:2,maxImageBytes:30*MiB,maxTotalBytes:45*MiB}
  assert.match(imageReferenceError([image('a',30*MiB)],strict),/30MB/)
  assert.match(imageReferenceError([image('a',23*MiB),image('b',22*MiB)],strict),/45MB/)
})

test('@ selections reject entire set and preserve result/history, independent of names',()=>{
  const node={id:'task',role:'image',image:{prompt:'保留',references:[image('own',20*MiB)]},attachments:[image('result')],imageCurrentId:'old',imageHistory:[{id:'old',attachment:image('result')}]}
  const before=structuredClone(node),limits={maxReferences:3,maxImageBytes:30*MiB,maxTotalBytes:45*MiB}
  assert.throws(()=>mentionReferencePatch(node,[node],[],[image('a',15*MiB),image('b',15*MiB)],undefined,limits),/45MB/)
  assert.deepEqual(node,before)
  const patch=mentionReferencePatch(node,[node],[],[image('a',10*MiB),image('b',10*MiB)],undefined,limits)
  assert.deepEqual(patch.image.references.map(item=>item.assetId),['own','a','b'])
  assert.deepEqual(node,before)
})

test('parameter count uses dynamic capabilities; batch uploads stay within existing asset cap',()=>{
  const capabilities={resolutions:['1K'],aspectRatios:['1:1'],qualities:[],maxReferences:14,defaultResolution:'1K',referenceLimits:{maxReferences:20,maxImageBytes:100*MiB,maxTotalBytes:300*MiB}}
  assert.equal(imageParameterView({capabilities},{},20,false).parameterError,'')
  assert.match(imageParameterView({capabilities},{},21,false).parameterError,/20 张/)
  const files=[90,90,90,20].map((size,i)=>({name:String(i),size:size*MiB})),before=structuredClone(files)
  const batches=imageReferenceUploadBatches(files)
  assert.deepEqual(batches.map(batch=>batch.map(file=>file.name)),[['0','1'],['2','3']])
  assert.ok(batches.every(batch=>batch.reduce((total,file)=>total+file.size,0)<=256*MiB))
  assert.deepEqual(files,before)
  const boundary=[99,99,58].map(size=>({size:size*MiB}))
  assert.deepEqual(imageReferenceUploadBatches(boundary).map(batch=>batch.length),[2,1])
  assert.ok(imageReferenceUploadBatches(boundary).every(batch=>batch.reduce((total,file)=>total+file.size,0)<=255*MiB))
})
