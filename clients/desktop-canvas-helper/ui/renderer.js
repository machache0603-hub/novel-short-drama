'use strict';
const elements = Object.fromEntries(['base-url','name','code','pair','badge','message','task','error','toggle','open','pair-form','pair-error','retained-connections','version','check-update','update-message','update-progress','download-update','install-update','recheck-update','update-blockers','profile-capacity','profile-apply','chrome-connection-code','copy-chrome-code','chrome-pools','profile-pool-panel','open-original'].map(id => [id, document.getElementById(id)]));
let current = {};
let capacityDirty=false;
function render(state) {
  current = state; elements.badge.textContent = state.connected ? state.enabled ? '正在领取' : '已暂停领取' : '未连接';
  elements.version.textContent = state.version ? 'v' + state.version : '';
  elements.message.textContent = state.message || '等待连接'; elements.task.textContent = [state.taskTitle,`正在处理 ${state.activeCount || 0} 项 · 本会话已提交 ${state.sessionAttempts || 0}/2`,state.sessionRetired?'本会话已停止接收新任务，原任务继续核对；剩余任务保持等待。':''].filter(Boolean).join(' · ');
  elements.toggle.disabled = !state.connected; elements.toggle.textContent = state.enabled ? '暂停领取' : '开始领取';
  if (state.baseUrl && !elements['base-url'].value) elements['base-url'].value = state.baseUrl;
  if (state.name && !elements.name.matches(':focus')) elements.name.value = state.name;
  if(state.profilePool){
    const p=state.profilePool;
    elements.task.textContent=`正在处理 ${state.activeCount||0} 项 · EXE 执行配置 ${p.activeProfileCount??p.profileCount}/${p.capacity}${p.retainedCount?` · 重试保留 ${p.retainedCount} 份`:''} · 待回收 ${p.retiredCount||0}`;
    if(!capacityDirty&&!elements['profile-capacity'].matches(':focus'))elements['profile-capacity'].value=String(p.capacity);
  }
  elements['profile-apply'].disabled=!state.connected;
  elements['chrome-connection-code'].value=state.chromeConnectionCode||'';
  elements['copy-chrome-code'].disabled=!state.chromeConnectionCode;
  elements['chrome-pools'].textContent=state.chromeBrokerUnavailable?'本机桥接端口暂不可用，请检查后重启软件。':`Chrome 连接 ${state.chromePools?.connections?.length||0} 个 · 正在处理 ${state.chromePools?.activeCount||0} 项`;
  elements['profile-pool-panel'].hidden=state.automaticProfiles===false;
  elements['retained-connections'].hidden=!(state.retainedConnectionCount>0);
  elements['retained-connections'].textContent=state.retainedConnectionCount>0?`已独立保留 ${state.retainedConnectionCount} 份旧连接记录。旧任务不会向新连接重新提交，仍纳入更新前的安全核对。`:'';
  renderUpdate(state.update || {});
}
function renderUpdate(update) {
  const busy = ['checking','downloading','installing','inspecting'].includes(update.phase);
  elements['check-update'].disabled = busy;
  elements['check-update'].textContent = update.phase === 'checking' ? '正在检查…' : '检查更新';
  elements['update-message'].textContent = update.message || '点击检查是否有新版本，不会自动下载或安装。';
  elements['download-update'].hidden = !['available','downloading'].includes(update.phase);
  elements['download-update'].disabled = busy;
  elements['download-update'].textContent = update.phase === 'downloading' ? '正在下载…' : '下载更新';
  elements['install-update'].hidden = update.phase !== 'ready';
  elements['install-update'].disabled = busy || update.blocked === true;
  elements['recheck-update'].hidden = update.phase !== 'ready' || update.blocked !== true;
  elements['recheck-update'].disabled = busy;
  const reasons={task_active:'任务仍在处理',pending_review:'原任务待核对',pending_task:'原任务尚未结束',state_unknown:'暂时无法读取原任务状态',storage_unknown:'本机记录暂时不可读',connection_unknown:'原连接身份待核对',claim_unknown:'原领取结果尚未确认',profile_intent_unknown:'原配置分配结果尚未确认'};
  const list=elements['update-blockers'];list.replaceChildren();
  for(const row of update.blockers||[]){const item=document.createElement('li');const channel=row.runtime==='electron'?'DB3':row.runtime==='chrome'?'DB4':'原连接';const name=row.title||row.jobId;item.textContent=[channel,row.connectionName,name?`任务「${name}」`:'',reasons[row.code]||'需要核对'].filter(Boolean).join(' · ');list.append(item);}
  if(update.blockerCount>(update.blockers?.length||0)){const item=document.createElement('li');item.textContent=`另有 ${update.blockerCount-update.blockers.length} 项阻止更新，请在网页处理后重新核对。`;list.append(item);}
  list.hidden=!list.children.length;
  elements['update-progress'].hidden = update.phase !== 'downloading';
  elements['update-progress'].value = Number.isFinite(update.progress) ? update.progress : 0;
}
function failed() { elements.error.textContent = '操作未完成。请检查连接；若有原任务待核对，请先在网页处理或结束该任务，再重新配对。'; }
elements.code.addEventListener('input', () => { try { const value = JSON.parse(elements.code.value); if (value.site) elements['base-url'].value = value.site; } catch {} });
elements['pair-form'].addEventListener('submit', async event => {
  event.preventDefault(); elements.pair.disabled = true; elements.error.textContent = '';
  elements['pair-error'].hidden=true;
  try {
    const result=await window.canvasHelper.pair({baseUrl:elements['base-url'].value,name:elements.name.value,code:elements.code.value});
    if(result?.ok!==true){elements['pair-error'].textContent=result?.error?.message||'连接操作未完成，原连接和任务均已保留。请稍后重试。';elements['pair-error'].hidden=false;return;}
    render(result.state);elements.code.value='';
  }
  catch { elements['pair-error'].textContent='连接操作未完成，原连接和任务均已保留。请稍后重试。';elements['pair-error'].hidden=false; }
  finally { elements.pair.disabled = false; }
});
elements.toggle.addEventListener('click', async () => { try { render(await window.canvasHelper.setEnabled(!current.enabled)); } catch { failed(); } });
elements['open-original'].addEventListener('click',async()=>{try{await window.canvasHelper.openOriginalSession();}catch{failed();}});
elements.open.addEventListener('click', async () => { try { await window.canvasHelper.openDoubao(); } catch { failed(); } });
for (const [id, method] of [['check-update','checkForUpdates'],['download-update','downloadUpdate'],['install-update','installUpdate'],['recheck-update','recheckUpdateTasks']]) elements[id].addEventListener('click', async () => {
  elements[id].disabled = true;
  try { renderUpdate(await window.canvasHelper[method]()); }
  catch { elements['update-message'].textContent = '更新操作未完成，请稍后重试。'; elements[id].disabled = false; }
});
elements['profile-capacity'].addEventListener('input',()=>{capacityDirty=true;});
elements['profile-apply'].addEventListener('click',async()=>{try{const result=await window.canvasHelper.setProfileCapacity(Number(elements['profile-capacity'].value));capacityDirty=false;render(result);}catch{failed();}});
elements['copy-chrome-code'].addEventListener('click',async()=>{try{await navigator.clipboard.writeText(elements['chrome-connection-code'].value);elements['copy-chrome-code'].textContent='已复制';}catch{elements['chrome-connection-code'].select();}});
window.canvasHelper.onState(render); window.canvasHelper.state().then(render).catch(failed);
