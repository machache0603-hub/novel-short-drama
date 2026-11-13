'use strict';
const el = Object.fromEntries(['site','name','code','pair','form','badge','status','task','toggle','open','media','error','engine-code','engine-connect','engine-capacity','engine-apply','open-original'].map(id => [id, document.getElementById(id)]));
let state = {};
let capacityDirty=false;
function baseUrl(value) {
  const url = new URL(value); const local = ['localhost','127.0.0.1'].includes(url.hostname);
  if (url.username || url.password || url.pathname !== '/' || url.search || url.hash || (url.protocol !== 'https:' && !(local && url.protocol === 'http:'))) throw Error('invalid_service_url');
  return url.origin;
}
async function send(type, value) { const result = await chrome.runtime.sendMessage({ target: 'canvas-worker', type, ...value }); if (!result?.ok) throw Error('operation_failed'); return result.value; }
function render(value) {
  state = value; el.badge.textContent = value.connected ? value.enabled ? '正在领取' : '已暂停' : '未连接';
  el.status.textContent = value.message || '等待任务'; el.task.textContent = [value.taskTitle,`正在处理 ${value.activeCount || 0} 项 · 本会话已提交 ${value.sessionAttempts || 0}/2`,value.sessionRetired?'本会话已停止接收新任务，原任务继续核对。':''].filter(Boolean).join(' · ');
  el.toggle.disabled = !value.connected; el.toggle.textContent = value.enabled ? '暂停领取' : '开始领取'; el.media.hidden = !value.mediaOrigin;
  if(value.localEngine&&value.pool){
    el.task.textContent=`正在处理 ${value.pool.activeCount||0} 项 · 独立配置 ${value.pool.profileCount||0}/${value.pool.capacity||3}`;
    if(!capacityDirty&&!el['engine-capacity'].matches(':focus'))el['engine-capacity'].value=String(value.pool.capacity||3);
  }
  el['engine-connect'].disabled=!value.connected;
  el['engine-apply'].disabled=!value.localEngine;
  if (value.baseUrl && !el.site.value) el.site.value = value.baseUrl;
  if (value.name && !el.name.matches(':focus')) el.name.value = value.name;
}
el.code.addEventListener('input', () => { try { const value = JSON.parse(el.code.value); if (value.site) el.site.value = baseUrl(value.site); } catch {} });
el.form.addEventListener('submit', async event => {
  event.preventDefault(); el.error.textContent = ''; el.pair.disabled = true;
  try {
    let parsed; try { parsed = JSON.parse(el.code.value); } catch {}
    if(parsed?.protocol==='mojian-local-chrome-v1')throw Error('invalid_pairing');
    const site = baseUrl(parsed?.site || el.site.value);
    const granted = await chrome.permissions.request({ origins: [site + '/*'] });
    if (!granted) throw Error('permission_denied');
    render(await send('pair', { baseUrl: site, name: el.name.value, code: parsed?.code || el.code.value.trim() })); el.code.value = '';
  } catch { el.error.textContent = '连接未完成。请核对地址、配对码和权限；原任务未结束时，请先在网页处理或结束原任务。'; }
  finally { el.pair.disabled = false; }
});
el.toggle.addEventListener('click', async () => { try { render(await send('enabled', { enabled: !state.enabled })); } catch { el.error.textContent = '操作未完成，请稍后再试。'; } });
el['open-original'].addEventListener('click',async()=>{try{await send('open-original');}catch{el.error.textContent='无法打开原有会话。';}});
el.open.addEventListener('click', async () => { try { await send('open'); } catch { el.error.textContent = '无法打开豆包页面。'; } });
el.media.addEventListener('click', async () => {
  try {
    if (state.mediaOrigin && await chrome.permissions.request({ origins: [state.mediaOrigin + '/*'] })) render(await send('media-authorized'));
  } catch { el.error.textContent = '未获得本次成片域名权限；原任务已保留。'; }
});
el['engine-connect'].addEventListener('click',async()=>{
  el.error.textContent='';el['engine-connect'].disabled=true;
  try{
    const engine=JSON.parse(el['engine-code'].value);
    if(engine.protocol!=='mojian-local-chrome-v1')throw Error('invalid_engine');
    if(!await chrome.permissions.request({origins:['http://127.0.0.1/*']}))throw Error('permission_denied');
    render(await send('connect-engine',{engine}));el['engine-code'].value='';
  }catch{el.error.textContent='本地引擎未连接，请保持新版辅助程序运行并检查本机连接信息。';}
  finally{el['engine-connect'].disabled=!state.connected;}
});
el['engine-capacity'].addEventListener('input',()=>{capacityDirty=true;});
el['engine-apply'].addEventListener('click',async()=>{try{const result=await send('pool-capacity',{capacity:Number(el['engine-capacity'].value)});capacityDirty=false;render(result);}catch{el.error.textContent='配置数量未保存，请检查本地引擎。';}});
send('state').then(render).catch(() => { el.error.textContent = '无法读取连接状态。'; });
chrome.storage.onChanged.addListener((changes, area) => { if (area === 'local' && changes.view?.newValue) render(changes.view.newValue); });
