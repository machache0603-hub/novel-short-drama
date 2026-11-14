'use strict';
// 两个真实客户端页面同时执行，所有网站、生成接口和视频均为隔离夹具。
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const os = require('node:os');
const http = require('node:http');
const { createHash } = require('node:crypto');
const root = path.resolve(__dirname,'../../..');
const { _electron, chromium } = require(require.resolve('playwright',{paths:[path.join(root,'services/doubao-host')]}));
const clone = value => structuredClone(value);
const movie = workspace => Buffer.from('0000ftypisom0000000000000000'+workspace);
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

function upstream(state, pathname, body) {
  if (pathname.startsWith('/samantha/')) return {};
  if (pathname.endsWith('/doc/create')) {
    const workspace='workspace'+(++state.creates);
    state.workspaces[workspace]={};
    return {conversation_id:'conversation-'+workspace,snapshot:{canvas_workspace_id:workspace}};
  }
  const workspace=body?.req?.canvas_workspace_id, record=state.workspaces[workspace];
  if (!record) throw Error('unknown_workspace');
  if (pathname.endsWith('/doc/get')) return {snapshot:{canvas_workspace_id:workspace,version:'3',doc:{items:record.node?{[record.node.id]:record.node}:{}}},idgen_session:'Abc1234567'};
  if (pathname.endsWith('/doc/actions')) {
    if (record.node) throw Error('duplicate_node');
    record.node=body.req.actions[0].target_item;
    return {is_success:true,results:[{result_code:0,result_item:record.node}]};
  }
  if (pathname.endsWith('/tool/exec')) {
    if (record.submitted) throw Error('duplicate_submit');
    record.submitted=true;state.submits++;
    record.node.asset={status:1,gen_task_info:{request_id:body.req.execute_request.request_id,extras:{canvas_id:'task-'+workspace,canvas_sub_id:'sub-'+workspace}},video_info:{video_model:JSON.stringify({video_list:{main:{main_url:btoa('https://media.doubaocdn.com/'+workspace+'.mp4?lr=unwatermarked')}}})}};
    if (state.submits===2) for (const record of Object.values(state.workspaces)) if(record.node?.asset.gen_task_info)record.node.asset.status=2;
    return {canvas_workspace_id:workspace,binding_item:record.node,task_snapshot:{request_id:body.req.execute_request.request_id}};
  }
  throw Error('unknown_path');
}

async function run(runtime) {
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'canvas-parallel-'+runtime+'-'));
  const state={creates:0,submits:0,workspaces:{}};
  const jobs=new Map(['a','b'].map(name=>['cv_parallel_'+name,{id:'cv_parallel_'+name,attempt:1,title:'并行任务 '+name,prompt:'isolated '+name,params:{mode:'text',durationSec:15,aspectRatio:'16:9'},phase:'queued'}]));
  const receipts=new Map(),permits=new Set(),uploads=[],errors=[];
  let attempts=0, sessionId;
  const server=http.createServer(async(req,res)=>{
    try {
      const chunks=[];for await(const chunk of req)chunks.push(chunk);const bytes=Buffer.concat(chunks);
      let body;try{body=JSON.parse(bytes);}catch{}
      let data=null;
      if(req.url.endsWith('/pair')) data={token:'cv.parallel-test',deviceId:runtime+'-fixture'};
      else {
        assert.equal(req.headers.authorization,'Bearer cv.parallel-test');
        if(req.url.endsWith('/claim-next')) {
          sessionId ||= body.sessionId;assert.equal(sessionId,body.sessionId);
          let job=receipts.has(body.requestId)?jobs.get(receipts.get(body.requestId)):[...jobs.values()].find(j=>!body.active.includes(j.id)&&!['done','failed','review','attention'].includes(j.phase));
          if(job){job.sessionId=sessionId;receipts.set(body.requestId,job.id);}
          data={job:job?clone(job):null,session:{id:sessionId,attempts,retired:attempts>=2}};
        } else {
          const id=req.url.match(/\/jobs\/([^/]+)/)?.[1],job=jobs.get(id);assert.ok(job);
          assert.equal(req.headers['x-canvas-session-id'],sessionId);
          if(req.url.endsWith('/events')) {
            if(body.checkpoint){assert.equal(body.checkpoint.jobId,id);job.checkpoint=clone(body.checkpoint);}
            job.phase=body.phase;
            assert.ok(!['failed','attention','review'].includes(job.phase),JSON.stringify(body));
          } else if(req.url.endsWith('/permit')) {
            const key=id+':'+body.stage;data={allowed:!permits.has(key)};
            if(data.allowed){permits.add(key);if(body.stage==='exec_intent')attempts++;}
            assert.ok(attempts<=2);
          } else if(req.url.endsWith('/result')) {
            assert.equal(state.submits,2,'第二项必须在第一项完成前已提交');
            const expected=movie(job.checkpoint.workspaceId);assert.equal(hash(bytes),hash(expected),'成片必须属于本项工作区');
            uploads.push(id);job.phase='done';
          } else data={...clone(job),reclaimable:job.phase==='done'};
        }
      }
      res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify({code:0,data}));
    }catch(error){errors.push(error.message);res.writeHead(500,{'content-type':'application/json'});res.end(JSON.stringify({code:999}));}
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const site='http://127.0.0.1:'+server.address().port;
  const html='<!doctype html><meta charset="utf-8"><title>Isolated parallel fixture</title><script>fetch("/samantha/environment?aid=fixture&device_id=existing-profile")</script>';
  let application,context,ui;
  try {
    if(runtime==='electron') {
      const arg=process.argv.indexOf('--electron');assert.ok(arg>=0);
      application=await _electron.launch({executablePath:process.argv[arg+1],args:[path.join(root,'clients/desktop-canvas-helper'),'--single-session','--data-dir='+path.join(directory,'data')],timeout:30000});
      await application.evaluate(({session},input)=>{
        const state=globalThis.__parallelFixture={creates:0,submits:0,workspaces:{}};
        const upstream=eval('('+input.source+')');
        session.fromPartition('persist:canvas-protocol-v1').protocol.handle('https',async req=>{
          const url=new URL(req.url);
          if(url.origin==='https://media.doubaocdn.com')return new Response(Buffer.from('0000ftypisom0000000000000000'+url.pathname.slice(1,-4)),{headers:{'content-type':'video/mp4'}});
          if(url.origin!=='https://www.doubao.com')return new Response('blocked',{status:403});
          if(req.headers.has('authorization'))throw Error('credential_escape');
          if(url.pathname.startsWith('/chat/'))return new Response(input.html,{headers:{'content-type':'text/html'}});
          const body=req.method==='POST'?await req.json():null;
          return new Response(JSON.stringify({code:0,data:upstream(state,url.pathname,body)}),{headers:{'content-type':'application/json'}});
        });
      },{source:upstream.toString(),html});
      // 测试端只读取计数，生成状态保存在 Electron 主进程的独立夹具。
      const timer=setInterval(()=>{void application.evaluate(()=>({creates:globalThis.__parallelFixture.creates,submits:globalThis.__parallelFixture.submits})).then(v=>Object.assign(state,v)).catch(()=>{});},20);
      application.__fixtureTimer=timer;
      ui=await application.firstWindow();
    } else {
      const extension=path.join(directory,'extension');
      await fs.cp(path.join(root,'extensions/doubao-canvas-bridge'),extension,{recursive:true,filter:file=>!file.includes(path.sep+'tests')});
      const manifestPath=path.join(extension,'manifest.json');
      const manifest=JSON.parse(await fs.readFile(manifestPath,'utf8'));
      manifest.host_permissions.push(site+'/*','https://media.doubaocdn.com/*');
      await fs.writeFile(manifestPath,JSON.stringify(manifest));
      await fs.mkdir(path.join(extension,'shared'),{recursive:true});
      for(const file of ['upload-diagnostics.js','core.js','client.js','references.js','reference-transfer.js','progress.js','scheduler.js'])await fs.copyFile(path.join(root,'packages/canvas-protocol',file),path.join(extension,'shared',file));
      for(const workspace of ['workspace1','workspace2'])await fs.writeFile(path.join(extension,workspace+'.mp4'),movie(workspace));
      const offscreen=path.join(extension,'offscreen.js');
      await fs.writeFile(offscreen,`const actualFetch=fetch;globalThis.fetch=(url,options)=>String(url).startsWith('https://media.doubaocdn.com/')?actualFetch(chrome.runtime.getURL(new URL(url).pathname.slice(1)),options):actualFetch(url,options);\n`+await fs.readFile(offscreen,'utf8'));
      context=await chromium.launchPersistentContext(path.join(directory,'profile'),{channel:'chromium',headless:true,args:['--disable-extensions-except='+extension,'--load-extension='+extension,'--host-resolver-rules=MAP www.doubao.com ~NOTFOUND, MAP media.doubaocdn.com ~NOTFOUND']});
      await context.route('https://**/*',async route=>{
        try {
          const req=route.request(),url=new URL(req.url());assert.equal(req.headers().authorization,undefined);
          if(url.origin!=='https://www.doubao.com')return route.abort();
          if(url.pathname.startsWith('/chat/'))return route.fulfill({contentType:'text/html',body:html});
          return route.fulfill({json:{code:0,data:upstream(state,url.pathname,req.method()==='POST'?req.postDataJSON():null)}});
        }catch(error){errors.push(error.message);return route.abort();}
      });
      const worker=context.serviceWorkers()[0]||await context.waitForEvent('serviceworker');
      await worker.evaluate(()=>{const create=chrome.tabs.create.bind(chrome.tabs);chrome.tabs.create=async details=>{if(!details.url?.startsWith('https://www.doubao.com/'))return create(details);const tab=await create({...details,url:'about:blank'});await new Promise(resolve=>setTimeout(resolve,600));return chrome.tabs.update(tab.id,{url:details.url});};});
      ui=await context.newPage();await ui.goto('chrome-extension://'+new URL(worker.url()).host+'/popup.html');
    }
    await ui.locator('#code').fill(JSON.stringify({site,code:'isolated-parallel'}));
    await ui.locator('#pair').click();
    const deadline=Date.now()+45000;
    while(uploads.length<2&&Date.now()<deadline&&!errors.length)await new Promise(resolve=>setTimeout(resolve,100));
    assert.deepEqual(errors,[]);assert.equal(uploads.length,2,'两个并行任务均回传');
    assert.equal(state.creates,2);assert.equal(state.submits,2);assert.equal(attempts,2);
    assert.equal(new Set([...jobs.values()].map(j=>j.checkpoint.workspaceId)).size,2);
    assert.equal(new Set([...jobs.values()].map(j=>j.checkpoint.requestId)).size,2);
    await ui.screenshot({path:path.join(directory,'parallel.png')});
    return {runtime,passed:true,submits:2,uploads:2,isolatedWorkspaces:2,realGeneration:false,screenshot:path.join(directory,'parallel.png')};
  } finally {
    if(application){clearInterval(application.__fixtureTimer);await application.close();}
    if(context)await context.close();
    await new Promise(resolve=>server.close(resolve));
  }
}
(async()=>{for(const runtime of ['electron','chrome'])console.log(JSON.stringify(await run(runtime)));})().catch(error=>{console.error(error);process.exitCode=1;});
