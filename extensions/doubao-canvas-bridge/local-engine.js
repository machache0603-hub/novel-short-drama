(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.CanvasLocalEngine=api;})(globalThis,function(){
 'use strict';
 const validId=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(value);
 function validate(value){
  const url=new URL(value?.origin);
  if(url.protocol!=='http:'||url.hostname!=='127.0.0.1'||!url.port||url.username||url.password||url.pathname!=='/'||url.search||url.hash||!/^[-_A-Za-z0-9]{43}$/.test(value?.token||''))throw Error('local_engine_invalid');
  return {origin:url.origin,token:value.token};
 }
 function create({fetch,extensionId,version}){
  async function call(config,path,body){
   if(!/^[a-p]{32}$/.test(extensionId))throw Error('local_engine_invalid');
   const engine=validate(config);let response,value;
   try{response=await fetch(engine.origin+path,{method:body==null?'GET':'POST',headers:{Authorization:'Bearer '+engine.token,'X-Canvas-Extension-ID':extensionId,...(body==null?{}:{'Content-Type':'application/json'})},body:body==null?undefined:JSON.stringify(body),credentials:'omit',redirect:'error',signal:AbortSignal.timeout(15000)});value=await response.json();}catch{throw Error('local_engine_unavailable');}
   if(!response.ok||value?.ok!==true)throw Error('local_engine_unavailable');return value.value;
  }
  return {
   state:(config,id)=>{if(!validId(id))throw Error('local_engine_invalid');return call(config,'/state?deviceId='+encodeURIComponent(id));},
   connect:(config,connection)=>{if(!validId(connection.deviceId)||!/^\d+\.\d+\.\d+$/.test(version||''))throw Error('local_engine_invalid');return call(config,'/connect',{deviceId:connection.deviceId,baseUrl:connection.baseUrl,name:connection.name,token:connection.token,clientVersion:version});},
   settings:(config,id,settings)=>{if(!validId(id))throw Error('local_engine_invalid');return call(config,'/settings',{deviceId:id,...(typeof settings.enabled==='boolean'?{enabled:settings.enabled}:{}),...(settings.capacity!==undefined?{capacity:settings.capacity}:{})});},
   open:(config,id)=>{if(!validId(id))throw Error('local_engine_invalid');return call(config,'/open',{deviceId:id});},
  };
 }
 return {validate,create};
});
