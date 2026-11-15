'use strict';
const ids = ['base-url','name','code','pair','badge','message','task','error','toggle','open','pair-form','pair-error','retained-connections','version','check-update','update-message','update-progress','download-update','install-update','recheck-update','update-blockers','profile-capacity','profile-apply','chrome-connection-code','copy-chrome-code','chrome-pools','profile-pool-panel','open-original','pair-status','toggle-feedback','open-feedback','original-feedback','profile-feedback','copy-feedback','update-feedback','profile-applied','profile-hint','profile-draft-status','summary-connection','summary-active','summary-capacity','action-toast'];
const elements = Object.fromEntries([...ids,'disconnect','disconnect-confirm','confirm-disconnect','cancel-disconnect','disconnect-feedback','stop-install-update','stop-install-confirm','confirm-stop-install','cancel-stop-install'].map(id => [id, document.getElementById(id)]));
const { validateCapacity, actionError, createActions } = window.CanvasHelperFeedback;
let current = {}, capacityDirty = false, toastTimer, copyTimer, activeUpdateButton;
const feedbackIds = { cache:'cache-feedback', pair:'pair-status', toggle:'toggle-feedback', open:'open-feedback', original:'original-feedback', capacity:'profile-feedback', copy:'copy-feedback', update:'update-feedback',disconnect:'disconnect-feedback' };
const actions = createActions({ changed: syncControls, slow: key => feedback(key, '仍在处理，请稍候；本次操作尚未结束。', 'pending') });
function text(id, value) { if (elements[id]) elements[id].textContent = value; }
function feedback(key, message, tone = 'success', announce = false) {
  const node = elements[feedbackIds[key]] || document.getElementById(feedbackIds[key]);
  if (node) { node.textContent = message; node.dataset.tone = tone; node.hidden = !message; }
  if(tone==='pending'&&elements['action-toast']){clearTimeout(toastTimer);elements['action-toast'].hidden=true;}
  if (announce && elements['action-toast']) {
    clearTimeout(toastTimer);
    text('action-toast', message); elements['action-toast'].dataset.tone = tone; elements['action-toast'].hidden = false;
    toastTimer = setTimeout(() => { elements['action-toast'].hidden = true; }, 5000);
  }
}
function button(id, disabled, label, busy) {
  const node = elements[id];
  node.disabled = disabled || busy; node.textContent = label;
  node.dataset.busy = String(busy); node.setAttribute('aria-busy', String(busy));
}
function syncControls() {
  const update = current.update || {}, updateBusy = ['checking','downloading','installing','inspecting'].includes(update.phase);
  button('pair', actions.busy('disconnect')||actions.busy('update'), actions.busy('pair') ? '正在连接…' : '连接', actions.busy('pair'));
  for (const id of ['base-url', 'name', 'code']) elements[id].disabled = actions.busy('pair');
  button('toggle', !current.connected, actions.busy('toggle') ? '正在切换…' : current.enabled ? '暂停领取' : '开始领取', actions.busy('toggle'));
  button('open', false, actions.busy('open') ? '正在打开…' : '打开豆包 / 检查会话', actions.busy('open'));
  button('open-original', false, actions.busy('original') ? '正在打开…' : '查看原有会话', actions.busy('original'));
  button('disconnect',!current.connected||actions.busy('update'),actions.busy('disconnect')?'正在停止并解除…':'停止任务并解除连接',actions.busy('disconnect'));
  button('confirm-disconnect',actions.busy('update'),'确认停止并解除',actions.busy('disconnect'));
  elements['cancel-disconnect'].disabled=actions.busy('disconnect');
  const capacity = validateCapacity(elements['profile-capacity'].value);
  elements['profile-capacity'].setAttribute('aria-invalid', String(!capacity.ok));
  elements['profile-capacity'].disabled = actions.busy('capacity');
  button('profile-apply', !current.connected || !capacity.ok, actions.busy('capacity') ? '正在保存…' : '应用', actions.busy('capacity'));
  button('copy-chrome-code', !current.chromeConnectionCode, actions.busy('copy') ? '正在复制…' : elements['copy-chrome-code'].dataset.copied === 'true' ? '已复制' : '复制本机连接信息', actions.busy('copy'));
  const updateLock = updateBusy || actions.busy('update');
  button('check-update', updateLock, update.phase === 'checking' || actions.busy('update') && activeUpdateButton === 'check-update' ? '正在检查…' : '检查更新', update.phase === 'checking' || actions.busy('update') && activeUpdateButton === 'check-update');
  button('download-update', updateLock, update.phase === 'downloading' ? '正在下载…' : '下载更新', update.phase === 'downloading' || actions.busy('update') && activeUpdateButton === 'download-update');
  button('install-update', updateLock || update.blocked === true, update.phase === 'installing' ? '正在启动安装…' : '安装更新并重启', update.phase === 'installing' || actions.busy('update') && activeUpdateButton === 'install-update');
  button('recheck-update', updateLock, update.phase === 'inspecting' ? '正在核对…' : '重新核对任务', update.phase === 'inspecting' || actions.busy('update') && activeUpdateButton === 'recheck-update');
  button('stop-install-update',updateLock,actions.busy('update')&&activeUpdateButton==='stop-install-update'?'正在停止并核验…':'停止本机全部任务并安装更新',actions.busy('update')&&activeUpdateButton==='stop-install-update');
  button('confirm-stop-install',updateLock,'确认停止并安装',actions.busy('update')&&activeUpdateButton==='stop-install-update');
  elements['cancel-stop-install'].disabled=updateLock;
  const cacheBusy = actions.busy('cache'), cache = current.referenceCache;
  for (const id of ['cache-enabled','cache-reuse','cache-limit','cache-limit-apply','cache-choose','cache-default','cache-clear']) { const node = document.getElementById(id); if (node) node.disabled = cacheBusy || !cache || (!cache.enabled && !['cache-enabled','cache-reuse'].includes(id)); }
}
function render(state) {
  current = state;
  text('error', '');
  const status = state.connectionState==='revoked'?'已解绑':state.connectionState==='expired'?'连接失效':state.connected ? state.enabled ? '正在领取' : '已暂停领取' : '未连接';
  text('badge', status); elements.badge.dataset.state = state.connected ? state.enabled ? 'active' : 'paused' : 'offline';
  text('version', state.version ? 'v' + state.version : '正在读取版本');
  text('message', state.message || '等待连接');
  text('summary-connection', status); text('summary-active', String(state.activeCount || 0));
  text('task', [state.taskTitle, `正在处理 ${state.activeCount || 0} 项 · 本会话已提交 ${state.sessionAttempts || 0}/2`, state.sessionRetired ? '本会话已停止接收新任务，原任务继续核对；剩余任务保持等待。' : ''].filter(Boolean).join(' · '));
  if (state.baseUrl && !elements['base-url'].value) elements['base-url'].value = state.baseUrl;
  if (state.name && !elements.name.matches(':focus')) elements.name.value = state.name;
  if (state.profilePool) {
    const p = state.profilePool, count = p.activeProfileCount ?? p.profileCount;
    text('task', `正在处理 ${state.activeCount || 0} 项 · EXE 执行配置 ${count}/${p.capacity}${p.retainedCount ? ` · 重试保留 ${p.retainedCount} 份` : ''} · 待回收 ${p.retiredCount || 0}`);
    text('profile-applied', `${p.capacity} 份执行配置`);
    text('summary-capacity', `${count} / ${p.capacity}`);
    if (!capacityDirty && !elements['profile-capacity'].matches(':focus')) elements['profile-capacity'].value = String(p.capacity);
  } else {
    text('profile-applied', state.connected ? '正在读取…' : '连接后显示');
    text('summary-capacity', '—');
  }
  renderCapacityDraft();
  elements['chrome-connection-code'].value = state.chromeConnectionCode || '';
  text('chrome-pools', state.chromeBrokerUnavailable ? '本机桥接端口暂不可用，请检查后重启软件。' : `Chrome 连接 ${state.chromePools?.connections?.length || 0} 个 · 正在处理 ${state.chromePools?.activeCount || 0} 项`);
  elements['profile-pool-panel'].hidden = state.automaticProfiles === false;
  elements['retained-connections'].hidden = !(state.retainedConnectionCount > 0||state.recoveryConnectionCount>0);
  text('retained-connections', [state.retainedConnectionCount>0?`${state.retainedConnectionCount} 份旧连接待核对`:'',state.recoveryConnectionCount>0?`${state.recoveryConnectionCount} 份恢复档案（不参与执行）`:''].filter(Boolean).join('；')+(state.retainedConnectionCount>0||state.recoveryConnectionCount>0?'。已确认结束的旧登记会自动清理，未知记录保留，不向新连接重新提交。':''));
  renderReferenceCache(state.referenceCache);
  renderUpdate(state.update || {});
}
function formatBytes(value) {
  const bytes = Number(value) || 0;
  return bytes >= 1024 ** 3 ? (bytes / 1024 ** 3).toFixed(2) + ' GB' : (bytes / 1024 ** 2).toFixed(1) + ' MB';
}
function renderReferenceCache(cache) {
  const panel = document.getElementById('reference-cache-panel');
  if (!panel) return;
  panel.hidden = !cache;
  if (!cache) return;
  document.getElementById('cache-enabled').checked = cache.enabled === true;
  document.getElementById('cache-reuse').checked = cache.reuseUploads === true;
  text2('cache-directory', cache.directory + (cache.directory === cache.defaultDirectory ? '（默认）' : ''));
  text2('cache-usage', cache.enabled ? `${formatBytes(cache.usedBytes)} / ${formatBytes(cache.maxBytes)} · ${cache.files || 0} 个文件` : '已关闭');
  const limit = document.getElementById('cache-limit');
  if (!limit.matches(':focus')) limit.value = String(Math.round(cache.maxBytes / 1024 ** 3));
  syncControls();
}
function text2(id, value) { const node = document.getElementById(id); if (node) node.textContent = value; }
function cacheAction(id, pending, operation, success) {
  document.getElementById(id).addEventListener(id.startsWith('cache-enabled') || id === 'cache-reuse' ? 'change' : 'click', () => run('cache', pending, operation, state => {
    renderReferenceCache(state); feedback('cache', success(state), 'success', true);
  }, '缓存设置未能保存，原设置保持不变。', () => renderReferenceCache(current.referenceCache)));
}
cacheAction('cache-enabled', '正在保存缓存设置…', () => window.canvasHelper.setReferenceCacheEnabled(document.getElementById('cache-enabled').checked), state => state.enabled ? '已启用本机参考图缓存。' : '已关闭缓存，之后每次都从网站下载；已有缓存文件保留。');
cacheAction('cache-reuse', '正在保存复用设置…', () => window.canvasHelper.setReferenceReuse(document.getElementById('cache-reuse').checked), state => state.reuseUploads ? '已开启同会话复用（实验）。' : '已关闭同会话复用，之后每次正常上传。');
cacheAction('cache-limit-apply', '正在保存容量上限…', () => window.canvasHelper.setReferenceCacheLimit(Number(document.getElementById('cache-limit').value)), state => `容量上限已设为 ${formatBytes(state.maxBytes)}。`);
cacheAction('cache-choose', '正在选择缓存位置…', () => window.canvasHelper.chooseReferenceCacheDirectory(), state => `缓存位置：${state.directory}。原位置的旧文件不会自动删除。`);
cacheAction('cache-default', '正在恢复默认位置…', () => window.canvasHelper.resetReferenceCacheDirectory(), state => `已恢复默认缓存位置：${state.directory}。`);
cacheAction('cache-clear', '正在清空缓存…', () => window.canvasHelper.clearReferenceCache(), () => '已清空缓存（正在使用的文件除外）。');
function renderCapacityDraft() {
  const result = validateCapacity(elements['profile-capacity'].value);
  text('profile-draft-status', capacityDirty ? result.ok ? '有未应用的修改，点击“应用”后生效。' : result.message : '');
  if (elements['profile-draft-status']) elements['profile-draft-status'].dataset.tone = result.ok ? 'info' : 'error';
}
function renderUpdate(update) {
  current.update = update;
  text('update-message', update.message || '点击检查是否有新版本，不会自动下载或安装。');
  elements['download-update'].hidden = !['available','downloading'].includes(update.phase);
  elements['install-update'].hidden = update.phase !== 'ready';
  elements['stop-install-update'].hidden = update.phase !== 'ready';
  if(update.phase!=='ready')elements['stop-install-confirm'].hidden=true;
  elements['recheck-update'].hidden = update.phase !== 'ready' || update.blocked !== true;
  const reasons = { task_active:'任务仍在处理', pending_review:'原任务待核对', pending_task:'原任务尚未结束', state_unknown:'暂时无法读取原任务状态', storage_unknown:'本机记录暂时不可读', connection_unknown:'原连接身份待核对', claim_unknown:'原领取结果尚未确认', profile_intent_unknown:'原配置分配结果尚未确认' };
  const list = elements['update-blockers']; list.replaceChildren();
  for (const row of update.blockers || []) {
    const item = document.createElement('li'), channel = row.runtime === 'electron' ? 'DB3' : row.runtime === 'chrome' ? 'DB4' : '原连接', name = row.title || row.jobId;
    item.textContent = [channel, row.connectionName, name ? `任务「${name}」` : '', reasons[row.code] || '需要核对'].filter(Boolean).join(' · '); list.append(item);
  }
  if (update.blockerCount > (update.blockers?.length || 0)) {
    const item = document.createElement('li'); item.textContent = `另有 ${update.blockerCount - (update.blockers?.length || 0)} 项阻止更新，请在网页处理后重新核对。`; list.append(item);
  }
  list.hidden = !list.children.length;
  elements['update-progress'].hidden = update.phase !== 'downloading';
  elements['update-progress'].value = Number.isFinite(update.progress) ? update.progress : 0;
  syncControls();
}
function run(key, pending, operation, success, fallback, failed) {
  if (actions.busy(key)) return;
  feedback(key, pending, 'pending');
  return actions.run(key, operation, {
    success,
    failure: error => { if (failed) failed(); feedback(key, actionError(error, fallback), 'error', true); }
  });
}
// Use the website from a complete packet without exposing the packet in status.
elements.code.addEventListener('input', () => { try { const value = JSON.parse(elements.code.value); if (value.site) elements['base-url'].value = value.site; } catch {} });
elements['pair-form'].addEventListener('submit', event => {
  event.preventDefault();
  if (actions.busy('pair')) return;
  elements.error.textContent = ''; elements['pair-error'].hidden = true;
  const request = { baseUrl:elements['base-url'].value, name:elements.name.value, code:elements.code.value };
  run('pair', '正在连接网站并保存连接信息…', () => window.canvasHelper.pair(request), result => {
    if (result?.ok !== true) {
      const message = result?.error?.message || '连接操作未完成，原连接和任务均已保留。请稍后重试。';
      text('pair-error', message); elements['pair-error'].hidden = false; feedback('pair', '', 'error');
      return;
    }
    render(result.state); elements.code.value = ''; feedback('pair', '连接成功，已保存到本机。', 'success', true);
  }, '连接操作未完成，原连接和任务均已保留。请检查网络后重试。');
});
elements.toggle.addEventListener('click', () => {
  const enabled = !current.enabled;
  run('toggle', enabled ? '正在开启新任务领取…' : '正在暂停新任务领取…', () => window.canvasHelper.setEnabled(enabled), result => {
    render(result); feedback('toggle', result.enabled ? '已开始领取新任务。' : '已暂停领取新任务，当前任务继续核对。', 'success', true);
  }, '领取状态未能确认，请查看上方执行状态后再操作。');
});
elements.disconnect.addEventListener('click',()=>{elements['disconnect-confirm'].hidden=false;feedback('disconnect','请确认是否停止当前连接任务并解除连接。','info');});
elements['cancel-disconnect'].addEventListener('click',()=>{elements['disconnect-confirm'].hidden=true;feedback('disconnect','已取消解除连接。','info');});
elements['confirm-disconnect'].addEventListener('click',()=>run('disconnect','正在停止当前连接任务并与网站解除连接…',()=>window.canvasHelper.disconnectConnection(),state=>{
  render(state);elements['disconnect-confirm'].hidden=true;feedback('disconnect','已与网站解除连接，原任务与恢复记录已保留。','success',true);
},'解除连接尚未确认，已暂停领取，请检查网站连接状态；原记录仍保留。'));
elements.open.addEventListener('click', () => run('open', '正在打开执行会话…', () => window.canvasHelper.openDoubao(), opened => {
  feedback('open', opened === true ? '已打开执行会话窗口，请在弹出的窗口中查看。' : '暂无可查看的执行配置；有新任务时会自动创建。', opened === true ? 'success' : 'info', true);
}, '会话窗口未能打开，请稍后重试；原任务和会话仍保留。'));
elements['open-original'].addEventListener('click', () => run('original', '正在打开原有会话…', () => window.canvasHelper.openOriginalSession(), opened => {
  feedback('original', opened === true ? '已打开原有会话窗口，请在弹出的窗口中查看。' : '暂时没有可查看的原有会话。', opened === true ? 'success' : 'info', true);
}, '原有会话窗口未能打开，请稍后重试；原会话记录仍保留。'));
for (const [id, method, pending] of [
  ['check-update','checkForUpdates','正在检查更新…'],
  ['download-update','downloadUpdate','正在下载并校验更新，请稍候…'],
  ['install-update','installUpdate','正在核对原任务并启动安装程序…'],
  ['recheck-update','recheckUpdateTasks','正在重新核对原任务，原任务不会重新提交…']
]) elements[id].addEventListener('click', () => {
  if (actions.busy('update')) return;
  activeUpdateButton = id;
  return run('update', pending, () => window.canvasHelper[method](), update => {
    renderUpdate(update);
    const tone = update.phase === 'error' ? 'error' : update.blocked ? 'info' : 'success';
    feedback('update', update.message || '本次更新操作已完成，请查看更新状态。', tone, true);
  }, '更新操作未完成，请查看更新状态并稍后重试；原任务记录仍保留。');
});
elements['stop-install-update'].addEventListener('click',()=>{elements['stop-install-confirm'].hidden=false;feedback('update','请确认停止本软件全部关联任务并安装。上游已受理的生成可能继续。','info');});
elements['cancel-stop-install'].addEventListener('click',()=>{elements['stop-install-confirm'].hidden=true;feedback('update','已取消停止并安装。','info');});
elements['confirm-stop-install'].addEventListener('click',()=>{
  if(actions.busy('update'))return;activeUpdateButton='stop-install-update';
  return run('update','正在停止本机全部关联任务、保存原记录并核验安装条件…',()=>window.canvasHelper.stopAndInstallUpdate(),update=>{
    renderUpdate(update);elements['stop-install-confirm'].hidden=true;feedback('update',update.message||'已完成任务停止与安装核验。',update.phase==='error'?'error':update.blocked?'info':'success',true);
  },'停止或安装尚未完成。已暂停新领取，原任务记录仍保留；请查看状态后重试。');
});
elements['profile-capacity'].addEventListener('input', () => { capacityDirty = true; feedback('capacity', '', 'info'); renderCapacityDraft(); syncControls(); });
elements['profile-apply'].addEventListener('click', () => {
  const result = validateCapacity(elements['profile-capacity'].value);
  if (!result.ok) { feedback('capacity', result.message, 'error', true); syncControls(); return; }
  run('capacity', '正在保存配置数量…', () => window.canvasHelper.setProfileCapacity(result.value), state => {
    if (state.profilePool?.capacity !== result.value) {
      render(state); feedback('capacity', '保存结果尚未确认，请核对“当前生效”的数量后再操作。', 'error', true); return;
    }
    capacityDirty = false; render(state);
    feedback('capacity', `已保存并生效：${state.profilePool.capacity} 份执行配置。降低数量会等待已有任务结束。`, 'success', true);
  }, '配置数量保存尚未确认，请核对上方“当前生效”的数量，并检查磁盘空间和目录权限。');
});
elements['copy-chrome-code'].addEventListener('click', () => {
  if (actions.busy('copy')) return;
  const packet = elements['chrome-connection-code'].value;
  if (!packet) return;
  clearTimeout(copyTimer); elements['copy-chrome-code'].dataset.copied = 'false';
  run('copy', '正在复制连接信息…', () => navigator.clipboard.writeText(packet), () => {
    elements['copy-chrome-code'].dataset.copied = 'true'; clearTimeout(copyTimer);
    copyTimer = setTimeout(() => { elements['copy-chrome-code'].dataset.copied = 'false'; syncControls(); }, 2500);
    feedback('copy', '已复制，请粘贴到 Chrome 桥接扩展。', 'success', true);
  }, '自动复制未完成，已选中连接信息，请按 Ctrl+C 复制。', () => {
    elements['chrome-connection-code'].focus(); elements['chrome-connection-code'].select();
  });
});
window.canvasHelper.onState(render);
window.canvasHelper.state().then(render).catch(() => { text('error', '暂时无法读取软件状态，请稍候；可关闭软件窗口后重新打开，原任务记录仍保留。'); });
