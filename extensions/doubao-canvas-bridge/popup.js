'use strict';
const el = Object.fromEntries(['site','name','code','pair','form','badge','status','task','toggle','open','media','error'].map(id => [id, document.getElementById(id)]));
let state = {};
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
  if (value.baseUrl && !el.site.value) el.site.value = value.baseUrl;
  if (value.name && !el.name.matches(':focus')) el.name.value = value.name;
}
el.code.addEventListener('input', () => { try { const value = JSON.parse(el.code.value); if (value.site) el.site.value = baseUrl(value.site); } catch {} });
el.form.addEventListener('submit', async event => {
  event.preventDefault(); el.error.textContent = ''; el.pair.disabled = true;
  try {
    let parsed; try { parsed = JSON.parse(el.code.value); } catch {}
    const site = baseUrl(parsed?.site || el.site.value);
    const granted = await chrome.permissions.request({ origins: [site + '/*'] });
    if (!granted) throw Error('permission_denied');
    render(await send('pair', { baseUrl: site, name: el.name.value, code: parsed?.code || el.code.value.trim() })); el.code.value = '';
  } catch { el.error.textContent = '连接未完成。请核对地址、配对码和权限；原任务未结束时，请先在网页处理或结束原任务。'; }
  finally { el.pair.disabled = false; }
});
el.toggle.addEventListener('click', async () => { try { render(await send('enabled', { enabled: !state.enabled })); } catch { el.error.textContent = '操作未完成，请稍后再试。'; } });
el.open.addEventListener('click', async () => { try { await send('open'); } catch { el.error.textContent = '无法打开豆包页面。'; } });
el.media.addEventListener('click', async () => {
  try {
    if (state.mediaOrigin && await chrome.permissions.request({ origins: [state.mediaOrigin + '/*'] })) render(await send('media-authorized'));
  } catch { el.error.textContent = '未获得本次成片域名权限；原任务已保留。'; }
});
send('state').then(render).catch(() => { el.error.textContent = '无法读取连接状态。'; });
chrome.storage.onChanged.addListener((changes, area) => { if (area === 'local' && changes.view?.newValue) render(changes.view.newValue); });
