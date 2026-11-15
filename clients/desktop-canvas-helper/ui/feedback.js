'use strict';
(function (root) {
  function validateCapacity(value) {
    const text = String(value ?? '').trim();
    if (!text) return { ok: false, message: '请填写配置数量，支持 1～16 的整数。' };
    if (!/^\d+$/.test(text) || !Number.isSafeInteger(Number(text)) || Number(text) < 1 || Number(text) > 16) {
      return { ok: false, message: '配置数量须为 1～16 的整数；输入值尚未生效。' };
    }
    return { ok: true, value: Number(text) };
  }

  // Only recognize closed sentinel codes, including Electron's IPC prefix.
  // Never show the exception, internal path, connection packet or token.
  function actionError(error, fallback) {
    const messages = {
      not_connected: '尚未连接网站，请先完成上方配对。',
      connection_control_unavailable: '服务器尚未支持连接停止与同步，请更新服务器后再操作；原记录仍保留。',
      connection_unavailable: '暂时无法确认网站连接状态，已停止本次操作，请检查网络后重试。',
      connection_expired: '连接已失效或已被网站解除，请重新配对；原任务记录仍保留。',
      task_active: '原任务仍在结束处理中，已暂停新领取，请稍后重试；原记录保留。',
      invalid_profile_capacity: '配置数量须为 1～16 的整数；输入值尚未生效。',
      invalid_reference_cache_limit: '缓存上限须为 1～200 的整数（GB）；输入值尚未生效。',
      invalid_reference_cache_directory: '所选缓存位置不可用，原设置保持不变。',
      reference_cache_busy: '正在保存其他缓存设置，请稍候再试。',
      update_installing: '正在核对更新或处理其他设置，请等待当前操作完成。若已暂停领取，可在核对后手动开始领取。',
      pairing_in_flight: '正在连接网站，请等待本次连接完成。',
      profile_not_found: '暂无可查看的执行配置，有新任务时会自动创建。',
      profile_storage_unavailable: '本机配置暂时不可读，请检查磁盘空间和目录权限；本次保存尚未确认。',
      profile_identity_conflict: '原会话记录需要核对，请保留原数据并在网页查看任务状态。',
      profile_tasks_unsettled: '原任务仍待核对，请在网页查看任务状态后再操作。'
    };
    const message = typeof error?.message === 'string' ? error.message : '';
    for (const [code, safe] of Object.entries(messages)) {
      if (message === code || message.endsWith(': Error: ' + code)) return safe;
    }
    return fallback;
  }

  // A slow action stays locked until its original promise settles. A status
  // tick or display timeout must never permit a second IPC write.
  function createActions({ changed = () => {}, slow = () => {}, delay = 10000,
    setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
    const pending = new Map();
    return Object.freeze({
      busy: key => pending.has(key),
      run(key, operation, { success = () => {}, failure = () => {} } = {}) {
        if (pending.has(key)) return pending.get(key);
        let timer;
        const promise = Promise.resolve().then(operation).then(success).catch(failure).finally(() => {
          clearTimer(timer);
          pending.delete(key);
          changed();
        });
        pending.set(key, promise);
        changed();
        timer = setTimer(() => { if (pending.get(key) === promise) slow(key); }, delay);
        return promise;
      }
    });
  }

  const api = Object.freeze({ validateCapacity, actionError, createActions });
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.CanvasHelperFeedback = api;
})(typeof window === 'object' ? window : globalThis);
