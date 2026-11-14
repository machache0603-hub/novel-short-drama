'use strict';
const { validateBaseUrl } = require('./storage.cjs');
const messages = {
  invalid_pairing:'连接信息格式不正确。请复制网站「画布协议连接」中的完整连接信息，并填写连接名称。',
  wrong_bridge_code:'这是 Chrome 本地引擎连接信息。请使用网站「画布协议连接」生成的一次性配对码。',
  task_active:'本机有任务正在处理，原连接已保留。请等待当前处理结束后再连接。',
  claim_in_flight:'本机正在领取任务，原连接已保留。请等待本次领取结束后再连接。',
  profile_checking:'本机正在核对或操作配置，原连接已保留。请稍后重试连接。',
  pairing_in_flight:'正在连接，请等待本次操作完成。',
  update_installing:'正在安装或核对更新，请完成更新操作后再连接。',
  pairing_rejected:'配对码无效、已使用或已过期。请在网站重新创建连接码，5 分钟内使用一次。',
  pairing_unavailable:'网站未接受本次连接。请核对网站地址、连接名称和网站中的连接数量，再创建新的连接码。',
  transport_timeout:'暂时无法连接网站，原连接和任务均已保留。请检查网站地址和网络；若配对码已使用，请重新创建。',
  local_storage_unavailable:'本机连接记录未能安全保存，原任务未移除。请检查磁盘和目录权限后重新连接。',
  pairing_state_changed:'原连接记录发生变化，已停止替换。请稍后重新连接；原任务和会话仍保留。',
  pairing_failed:'本次连接未完成，原连接和任务均已保留。请检查网络并重新创建连接码。',
};
function parsePairing(input) {
  if (!input || typeof input.code!=='string' || typeof input.name!=='string' || typeof input.baseUrl!=='string') throw Error('invalid_pairing');
  const text=input.code.trim();let parsed;
  try { parsed=JSON.parse(text); } catch {}
  if (parsed?.protocol==='mojian-local-chrome-v1') throw Error('wrong_bridge_code');
  if (parsed!==undefined && (!parsed || typeof parsed!=='object' || Array.isArray(parsed) || typeof parsed.site!=='string' || typeof parsed.code!=='string')) throw Error('invalid_pairing');
  const code=parsed?parsed.code.trim():text,name=Array.from(input.name.trim()).slice(0,40).join('');
  if (!code || code.length>512 || !name) throw Error('invalid_pairing');
  let baseUrl;try { baseUrl=validateBaseUrl(parsed?parsed.site:input.baseUrl); } catch { throw Error('invalid_pairing'); }
  return {baseUrl,name,code};
}
function pairingBlocker(state) {
  if (state.active) return 'task_active';
  if (state.claimInFlight) return 'claim_in_flight';
  if (state.maintenanceInFlight) return 'profile_checking';
  if (state.updating) return 'update_installing';
  return null;
}
function pairingFailure(error) {
  let code=Object.hasOwn(messages,error?.message)?error.message:'pairing_failed';
  if (error?.reason==='session_unavailable') code='pairing_rejected';
  else if (error?.reason==='transport_timeout') code='transport_timeout';
  else if (error?.reason==='worker_error') code='pairing_unavailable';
  return {ok:false,error:{code,message:messages[code]}};
}
async function replacePairing({input,activity,pair,current,preserve,replace}) {
  const request=parsePairing(input);
  let blocker=pairingBlocker(activity());if(blocker)throw Error(blocker);
  const original=current();
  // The old credential is never sent to the newly entered website.
  const result=await pair(request);
  if (!result || typeof result.token!=='string' || !result.token || typeof result.deviceId!=='string' || !/^[A-Za-z0-9_-]{1,128}$/.test(result.deviceId)) throw Error('pairing_failed');
  blocker=pairingBlocker(activity());if(blocker)throw Error(blocker);
  await preserve(original);
  if(current()!==original)throw Error('pairing_state_changed');
  await replace({baseUrl:request.baseUrl,name:request.name,token:result.token,deviceId:result.deviceId});
}
module.exports={parsePairing,pairingBlocker,pairingFailure,replacePairing};
