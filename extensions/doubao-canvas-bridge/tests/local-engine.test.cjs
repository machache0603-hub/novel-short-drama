'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const engine=require('../local-engine.js');
test('本机引擎只接受回环地址和独立密钥，不向外站、重定向或 Cookie 发送凭据',async()=>{
 const config={origin:'http://127.0.0.1:19407',token:'a'.repeat(43)};
 for(const origin of ['https://untrusted.invalid','http://localhost:19407','http://127.0.0.1:19407/extra','http://user:pass@127.0.0.1:19407','http://127.0.0.1:19407/?token=x'])assert.throws(()=>engine.validate({...config,origin}));
 const requests=[];
 const client=engine.create({extensionId:'a'.repeat(32),version:'0.1.5',fetch:async(url,options)=>{requests.push({url,options});return {ok:true,json:async()=>({ok:true,value:{deviceId:'device_fixture'}})};}});
 await client.connect(config,{deviceId:'device_fixture',baseUrl:'https://canvas.example',name:'fixture',token:'cv.fixture'});
 await client.state(config,'device_fixture');
 assert.equal(requests[0].url,config.origin+'/connect');assert.equal(requests[0].options.credentials,'omit');assert.equal(requests[0].options.redirect,'error');
 assert.equal(requests[0].options.headers.Authorization,'Bearer '+config.token);assert.equal(requests[0].options.headers['X-Canvas-Extension-ID'],'a'.repeat(32));
 assert.equal(requests[1].url,config.origin+'/state?deviceId=device_fixture');assert.equal(requests[1].options.body,undefined);
 await assert.rejects(engine.create({extensionId:'a'.repeat(32),fetch:async()=>{throw Error('raw credential-bearing error');}}).state(config,'device_fixture'),error=>error.message==='local_engine_unavailable');
});
