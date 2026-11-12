'use strict';
const elements = Object.fromEntries(['base-url','name','code','pair','badge','message','task','error','toggle','open','pair-form','version','check-update','update-message','update-progress','download-update','install-update'].map(id => [id, document.getElementById(id)]));
let current = {};
function render(state) {
  current = state; elements.badge.textContent = state.connected ? state.enabled ? '正在领取' : '已暂停领取' : '未连接';
  elements.version.textContent = state.version ? 'v' + state.version : '';
  elements.message.textContent = state.message || '等待连接'; elements.task.textContent = [state.taskTitle,`正在处理 ${state.activeCount || 0} 项 · 本会话已提交 ${state.sessionAttempts || 0}/2`,state.sessionRetired?'本会话已停止接收新任务，原任务继续核对；剩余任务保持等待。':''].filter(Boolean).join(' · ');
  elements.toggle.disabled = !state.connected; elements.toggle.textContent = state.enabled ? '暂停领取' : '开始领取';
  if (state.baseUrl && !elements['base-url'].value) elements['base-url'].value = state.baseUrl;
  if (state.name && !elements.name.matches(':focus')) elements.name.value = state.name;
  renderUpdate(state.update || {});
}
function renderUpdate(update) {
  const busy = ['checking','downloading','installing'].includes(update.phase);
  elements['check-update'].disabled = busy;
  elements['check-update'].textContent = update.phase === 'checking' ? '正在检查…' : '检查更新';
  elements['update-message'].textContent = update.message || '点击检查是否有新版本，不会自动下载或安装。';
  elements['download-update'].hidden = !['available','downloading'].includes(update.phase);
  elements['download-update'].disabled = busy;
  elements['download-update'].textContent = update.phase === 'downloading' ? '正在下载…' : '下载更新';
  elements['install-update'].hidden = update.phase !== 'ready';
  elements['install-update'].disabled = busy;
  elements['update-progress'].hidden = update.phase !== 'downloading';
  elements['update-progress'].value = Number.isFinite(update.progress) ? update.progress : 0;
}
function failed() { elements.error.textContent = '操作未完成。请检查连接；若有原任务待核对，请先在网页处理或结束该任务，再重新配对。'; }
elements.code.addEventListener('input', () => { try { const value = JSON.parse(elements.code.value); if (value.site) elements['base-url'].value = value.site; } catch {} });
elements['pair-form'].addEventListener('submit', async event => {
  event.preventDefault(); elements.pair.disabled = true; elements.error.textContent = '';
  try { render(await window.canvasHelper.pair({ baseUrl: elements['base-url'].value, name: elements.name.value, code: elements.code.value })); elements.code.value = ''; }
  catch { failed(); } finally { elements.pair.disabled = false; }
});
elements.toggle.addEventListener('click', async () => { try { render(await window.canvasHelper.setEnabled(!current.enabled)); } catch { failed(); } });
elements.open.addEventListener('click', async () => { try { await window.canvasHelper.openDoubao(); } catch { failed(); } });
for (const [id, method] of [['check-update','checkForUpdates'],['download-update','downloadUpdate'],['install-update','installUpdate']]) elements[id].addEventListener('click', async () => {
  elements[id].disabled = true;
  try { renderUpdate(await window.canvasHelper[method]()); }
  catch { elements['update-message'].textContent = '更新操作未完成，请稍后重试。'; elements[id].disabled = false; }
});
window.canvasHelper.onState(render); window.canvasHelper.state().then(render).catch(failed);
