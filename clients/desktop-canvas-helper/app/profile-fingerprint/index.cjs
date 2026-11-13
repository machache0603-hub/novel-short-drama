'use strict';
const { normalizeFingerprint,resolveFingerprint,validateFingerprint,userAgentMetadata }=require('./vendor/fingerprint-model');
const { configureFingerprintRuntime }=require('./vendor/fingerprint-runtime');
const { fingerprintInjectionSource }=require('./vendor/fingerprint-bootstrap');
const { surfaceInjectionSource }=require('./vendor/fingerprint-surfaces');

function profileFingerprint(profile,environment){
 const stored=normalizeFingerprint({presetId:'real',canvasMode:'noise',audioMode:'noise',fontMode:'protect',webglMode:'real',webgpuMode:'real',portScanProtection:false,geolocationMode:'deny'});
 if(!validateFingerprint(stored,environment).ok)throw Error('profile_fingerprint_unavailable');
 const resolved=resolveFingerprint(stored,environment);
 resolved.surfaceSeed=profile.fingerprintSeed+profile.id;
 return {stored,resolved,source:fingerprintInjectionSource(resolved,false,stored)+'\n'+surfaceInjectionSource(resolved)};
}
async function applyProfileFingerprint(contents,profile,environment){
 const {stored,resolved,source}=profileFingerprint(profile,environment);
 const api=contents.debugger;
 if(!api.isAttached())api.attach('1.3');
 const debuggerApi={sendCommand:(...args)=>api.sendCommand(...args).catch(()=>{throw Error('profile_fingerprint_unavailable');}),on:(...args)=>api.on(...args),once:(...args)=>api.once(...args),removeListener:(...args)=>api.removeListener(...args)};
 const shim={debugger:debuggerApi};
 const override={userAgent:resolved.userAgent,acceptLanguage:resolved.languages.join(','),platform:resolved.platform};
 const metadata=userAgentMetadata(resolved.userAgent);if(metadata)override.userAgentMetadata=metadata;
 contents.setUserAgent(resolved.userAgent);
 await debuggerApi.sendCommand('Emulation.setUserAgentOverride',override);
 await configureFingerprintRuntime(shim,override,resolved);
 await debuggerApi.sendCommand('Page.enable');
 await debuggerApi.sendCommand('Page.addScriptToEvaluateOnNewDocument',{source});
 return {stored,resolved};
}
module.exports={profileFingerprint,applyProfileFingerprint};
