import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import ts from 'typescript'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../src/pages/storyboard-flow/logic')
const require = createRequire(import.meta.url), cache = new Map()
function load(path) {
  if (cache.has(path)) return cache.get(path).exports
  const module = { exports: {} }; cache.set(path, module)
  const js = ts.transpileModule(readFileSync(path, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const localRequire = name => {
    if (!name.startsWith('.')) return require(name)
    const base = resolve(dirname(path), name)
    return load([base, base + '.ts'].find(existsSync))
  }
  new Function('require', 'module', 'exports', js)(localRequire, module, module.exports)
  return module.exports
}

const { applyTaskDefaults, applyImageTaskPreset, clearImageTaskPrompt, imageTaskPresets, taskDefaultsContentError, nextImagePresetName, TASK_DEFAULT_KINDS } = load(resolve(root, 'taskDefaults.ts'))
const { changedTaskModel } = load(resolve(root, 'taskDefaultLoading.ts'))
const { imageTaskTitle } = load(resolve(root, 'imageTaskTitle.ts'))

test('目录尚未可用时，正文编辑可保存，新启用或更改模型参数需等待校验', () => {
  const original = { enabled: true, model: 'saved-model', prompt: '旧正文', image: { aspectRatio: '16:9', resolution: '2K' } }
  assert.equal(changedTaskModel({ ...original, prompt: '新正文', title: '新标题' }, original), false)
  assert.equal(changedTaskModel({ enabled: true, prompt: '仅提示词' }), false)
  assert.equal(changedTaskModel({ ...original, enabled: false }, original), false)
  assert.equal(changedTaskModel({ ...original, model: '' }, original), false)
  assert.equal(changedTaskModel(original), true)
  assert.equal(changedTaskModel(original, { ...original, enabled: false }), true)
  assert.equal(changedTaskModel({ ...original, model: 'new-model' }, original), true)
  assert.equal(changedTaskModel({ ...original, image: { ...original.image, resolution: '4K' } }, original), true)
  const video = { enabled: true, model: 'video', prompt: '', video: { durationSec: 5 } }
  assert.equal(changedTaskModel({ ...video, prompt: '新视频正文' }, video), false)
  assert.equal(changedTaskModel({ ...video, video: { durationSec: 10 } }, video), true)
})
const node = role => ({id:'new',role,title:'新任务',model:'recent',input:'',instr:'',x:0,y:0,io:false,reads:[],writes:[],image:{aspectRatio:'1:1',resolution:'2K'},video:{mode:'text',durationSec:5}})
test('六类任务使用独立初始正文和参数，不修改来源', () => {
 const items = Object.fromEntries(TASK_DEFAULT_KINDS.map(({kind}) => [kind,{enabled:true,title:kind,prompt:'  中文 '+kind+'\n',model:'chosen',image:{aspectRatio:'16:9',resolution:'4K',quality:'high'},video:{mode:'omni',durationSec:8,seed:123}}]))
 const defaults={revision:2,items}, before=structuredClone(defaults)
 for(const {kind} of TASK_DEFAULT_KINDS){const source=node(kind), snapshot=structuredClone(source), actual=applyTaskDefaults(source,defaults);assert.equal(actual.title,kind);assert.equal(kind==='image'?actual.image.prompt:actual.input,items[kind].prompt);assert.equal(actual.model,['input','output'].includes(kind)?'recent':'chosen');if(kind==='image')assert.equal(actual.image.resolution,'4K');if(kind==='video')assert.equal(actual.video.seed,123);assert.deepEqual(source,snapshot)}
 assert.deepEqual(defaults,before)
})
test('未启用和素材块保留原对象，未指定模型继承最近参数', () => {
 const source=node('image');assert.equal(applyTaskDefaults(source,{items:{}}),source);assert.equal(applyTaskDefaults(source,{items:{image:{enabled:false,prompt:'x'}}}),source)
 const material={...source,imageDisplayOnly:true};assert.equal(applyTaskDefaults(material,{items:{image:{enabled:true,prompt:'x'}}}),material)
 const actual=applyTaskDefaults(source,{items:{image:{enabled:true,prompt:'新提示词',model:''}}});assert.equal(actual.model,'recent');assert.equal(actual.image.resolution,'2K');assert.equal(actual.image.prompt,'新提示词');assert.equal(actual.title,'新任务')
})
test('明确设置的失效模型仍保留，不静默替换，参数对象互不共享',()=>{
 const defaults={items:{video:{enabled:true,model:'removed',prompt:'x',video:{mode:'text',durationSec:8}}}}
 const a=applyTaskDefaults(node('video'),defaults),b=applyTaskDefaults(node('video'),defaults);a.video.durationSec=2;assert.equal(b.video.durationSec,8);assert.equal(defaults.items.video.video.durationSec,8);assert.equal(b.model,'removed')
})

test('旧配置和删除全部分类不产生预设菜单，分类独立于通用开关', () => {
  assert.deepEqual(imageTaskPresets(), [])
  assert.deepEqual(imageTaskPresets({ items: { image: { enabled: true, prompt: '旧模板' } } }), [])
  const preset = { id: 'a', name: '角色', prompt: '人物' }
  assert.deepEqual(imageTaskPresets({ items: { image: { enabled: false, prompt: '', imagePresets: [preset] } } }), [preset])
  assert.deepEqual(imageTaskPresets({ items: { image: { imagePresets: [] } } }), [])
})

test('选择分类替换正文，模型按分类、通用、最近的顺序继承', () => {
  const source = node('image')
  const preset = { id: 'a', name: '角色三视图', prompt: '  正面\n侧面🌙  ' }
  const common = applyTaskDefaults(source, { items: { image: { enabled: true, title: '通用', prompt: '旧正文', model: 'common', image: { resolution: '4K' } } } })
  const selected = applyImageTaskPreset(common, preset)
  assert.equal(selected.title, '图片')
  assert.deepEqual(selected.imagePreset, { id: 'a', name: '角色三视图' })
  assert.equal(selected.image.prompt, preset.prompt)
  assert.equal(selected.image.resolution, '4K')
  assert.equal(selected.model, 'common')
  assert.equal(applyImageTaskPreset(source, preset).model, 'recent')
  const own = { ...preset, model: 'removed', image: { aspectRatio: '16:9' } }
  const a = applyImageTaskPreset(common, own), b = applyImageTaskPreset(common, own)
  assert.equal(a.model, 'removed')
  assert.equal(a.image.resolution, undefined)
  a.image.aspectRatio = '9:16'
  assert.equal(b.image.aspectRatio, '16:9')
  assert.equal(own.image.aspectRatio, '16:9')
  const blank = clearImageTaskPrompt(selected, source.title)
  assert.equal(blank.image.prompt, '')
  assert.equal(blank.imagePreset, undefined)
  assert.equal(blank.title, source.title)
  assert.equal(blank.model, 'common')
  assert.equal(selected.image.prompt, preset.prompt)
})

test('预设分类和旧初始标题不占用任务名，生成时按编辑栏最终提示词命名', () => {
  const preset = { id: 'person', name: '角色三视图', title: '旧预设任务名称', prompt: '人物名称：林昭，生成角色三视图。' }
  const before = structuredClone(preset)
  const common = applyTaskDefaults(node('image'), { items: { image: { enabled: true, title: '通用模板标题', prompt: '场景名称：营地', model: 'common' } } })
  const created = applyImageTaskPreset(common, preset, '图片')
  assert.equal(created.title, '图片')
  assert.equal(created.image.prompt, preset.prompt)
  assert.equal(imageTaskTitle(created, preset.prompt), '林昭')
  assert.equal(imageTaskTitle(created, '人物名称：林强，生成角色三视图。'), '林强')
  assert.equal(imageTaskTitle(created, '场景名称：青阳镇'), '青阳镇')
  assert.equal(imageTaskTitle(created, '柔和自然光，16:9，4K'), '')
  assert.equal(imageTaskTitle({ ...created, title: '手动名称' }, '人物名称：林强'), '')
  assert.equal(imageTaskTitle({ ...created, title: '林昭' }, '人物名称：林强'), '')
  assert.equal(created.model, 'common')
  assert.deepEqual(preset, before)
  assert.equal(common.title, '通用模板标题')
})

test('分类校验拒绝重名、空名和超限，复制使用独立名称', () => {
  const entry = { id: 'a', name: '角色', prompt: '人物' }
  const doc = entries => ({ items: { image: { prompt: '', imagePresets: entries } } })
  assert.equal(taskDefaultsContentError(doc([entry])), '')
  assert.ok(taskDefaultsContentError(doc([entry, { ...entry, id: 'b', name: ' 角色 ' }])))
  assert.ok(taskDefaultsContentError(doc([{ ...entry, name: '  ' }])))
  assert.ok(taskDefaultsContentError(doc([{ ...entry, prompt: '字'.repeat(50001) }])))
  assert.ok(taskDefaultsContentError(doc(Array.from({length:21},(_,i)=>({...entry,id:String(i),name:String(i)})))))
  assert.equal(nextImagePresetName([entry, { ...entry, name: '角色 2' }], '角色'), '角色 3')
})
