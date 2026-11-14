'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const tools=require('./upload-diagnostics.js');

test('SDK stage, numeric HTTP response and safe class survive without raw response data',()=>{
 const event={stage:'process',res:{status:503,body:'private response',header:'Cookie=private'},extra:{errorCode:'4000',message:'private signed URL',error:'private'}};
 assert.deepEqual(tools.capture(event),{uploadError:'server',uploadCode:4000,uploadStage:'transfer',httpStatus:503});
 assert.equal(tools.capture({extra:{errorCode:4000}}).uploadError,'unknown');
 assert.equal(tools.capture({stage:'preUpload',extra:{res:{status:403},errorCode:100026}}).uploadError,'authorization');
 assert.equal(tools.capture({res:{status:0},extra:{errorCode:1001000}}).uploadError,'transport');
 assert.equal(tools.capture({res:{status:429},extra:{errorCode:100018}}).uploadError,'rate_limit');
 assert.equal(tools.capture({extra:{errorCode:100006}}).uploadError,'timestamp');
});

test('unexpected stages, codes and getters cannot leak arbitrary diagnostic strings',()=>{
 let reads=0;const event={stage:'https://private.example',extra:{errorCode:Infinity,message:'secret'}};Object.defineProperty(event,'res',{get(){reads++;throw Error('private');}});
 assert.deepEqual(tools.capture(event),{uploadError:'unknown'});assert.equal(reads,0);
 const value=tools.sanitize({stage:'reference_upload',referenceIndex:0,uploadState:'sdk_error',uploadCode:4000,uploadStage:'private URL',uploadError:'private reason',uploadRevision:1,uploadSdkStatus:99,token:'secret',uploadHistory:[{referenceIndex:0,revision:1,state:'sdk_error',code:4000,token:'secret'}]});
 assert.equal(JSON.stringify(value).includes('private'),false);assert.equal(JSON.stringify(value).includes('secret'),false);assert.equal(value.uploadHistory[0].code,4000);
});

test('first actual upload failure stays immutable while later recovery observations are bounded and deduplicated',()=>{
 const first={referenceIndex:0,revision:0,state:'sdk_error',code:4000,stage:'prepare'};
 let value={stage:'reference_upload',referenceIndex:0,uploadState:'sdk_error',uploadFirst:first,uploadHistory:[first]};
 for(let revision=1;revision<=12;revision++)value=tools.merge(value,{stage:'reference_upload',referenceIndex:0,uploadState:'upload_timeout',uploadRevision:revision,uploadFirst:{...first,code:1},uploadHistory:[{referenceIndex:0,revision,state:'upload_timeout',error:'timeout'}],token:'must-not-leak'});
 assert.equal(value.uploadFirst.code,4000);assert.equal(value.uploadHistory.length,8);assert.equal(value.uploadHistory.at(-1).revision,12);assert.equal(value.httpStatus,undefined);assert.equal(JSON.stringify(value).includes('must-not-leak'),false);
 assert.deepEqual(tools.merge(value,value),value);
 assert.equal(tools.sanitize({stage:'reference_upload',uploadFirst:{...first,state:'upload_completed'}}).uploadFirst,undefined);
});

test('SDK inventory probe reads only the original task and file without starting or cancelling anything',()=>{
 const file=new File(['fixture'],'reference.png'),task={status:3,options:{file},task:{tasks:[]},currentTask:1},instance={tasks:{original:task},taskList:{original:[{index:0},{index:1}]}};
 const uploader={getInstance:()=>instance,upload:()=>assert.fail('no new upload'),resume:()=>assert.fail('no resume during inspection')};
 const bound=tools.binding(uploader,'original',file);assert.equal(tools.probe(uploader,'original',bound).state,'paused');
 task.status=1;assert.equal(tools.probe(uploader,'original',bound).state,'resume_active');task.status=0;assert.equal(tools.probe(uploader,'original',bound).state,'resume_completed');task.status=3;task.isBreak=true;assert.equal(tools.probe(uploader,'original',bound).state,'resume_blocked');delete task.isBreak;
 instance.tasks.original={...task};assert.equal(tools.probe(uploader,'original',bound).state,'resume_identity');instance.tasks.original=task;task.options.file=new File(['fixture'],'reference.png');assert.equal(tools.probe(uploader,'original',bound).state,'resume_identity');task.options.file=file;
 delete instance.tasks.original;assert.equal(tools.probe(uploader,'original',bound).state,'resume_missing');assert.equal(tools.probe(uploader,'original',undefined).state,'resume_unsupported');
});

test('stored evidence comparison ignores Chrome storage key ordering but rejects extra or changed data',()=>{
 const value={stage:'reference_upload',uploadState:'sdk_error',uploadFirst:{referenceIndex:0,revision:0,state:'sdk_error',code:4000}};
 const reordered={uploadFirst:{code:4000,state:'sdk_error',revision:0,referenceIndex:0},uploadState:'sdk_error',stage:'reference_upload'};
 assert.equal(tools.equal(value,reordered),true);assert.equal(tools.equal(value,{...reordered,rawError:'private'}),false);
 assert.equal(tools.equal(value,{...reordered,uploadFirst:{...reordered.uploadFirst,code:1}}),false);
});
