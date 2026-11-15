'use strict';
const protocol = require('./shared.cjs')('core.js');

// A failed state-report can close the serial queue before a later journal write.
// Keep that first closed origin instead of calling every rejection a disk error.
function persistenceFailure(error, source) {
  if (error?.reason === 'stopped') return error;
  const previous = protocol.safeDiagnostic(error?.diagnostic);
  const diagnostic = protocol.safeDiagnostic({ ...previous, failureSource:previous?.failureSource || source });
  return Object.assign(Error('storage_unknown'), { reason:'storage_unknown', ...(diagnostic ? { diagnostic } : {}) });
}
async function persistChecked(source, operation) {
  try { return await operation(); }
  catch (error) { throw persistenceFailure(error, source); }
}
// 回报网站可安全重放（服务端对相同检查点幂等）。仅对网络失败或服务端 5xx 退避重试，
// 明确的 4xx 拒绝、权限问题与停止立即返回原错误，不掩盖真实拒绝。
function retryableTransport(error) {
  if (error?.reason === 'stopped') return false;
  if (error?.reason === 'transport_timeout') return true;
  const status = error?.diagnostic?.httpStatus;
  return error?.reason === 'worker_error' && Number.isSafeInteger(status) && status >= 500;
}
async function retryTransport(operation, { delays = [2000, 5000, 10000], signal, wait } = {}) {
  const pause = wait || ((ms, abortSignal) => new Promise((resolve, reject) => {
    if (abortSignal?.aborted) return reject(Object.assign(Error('stopped'), { reason:'stopped' }));
    const timer = setTimeout(() => { abortSignal?.removeEventListener('abort', abort); resolve(); }, ms);
    const abort = () => { clearTimeout(timer); reject(Object.assign(Error('stopped'), { reason:'stopped' })); };
    abortSignal?.addEventListener('abort', abort, { once:true });
  }));
  for (let attempt = 0; ; attempt++) {
    try { return await operation(); }
    catch (error) {
      if (attempt >= delays.length || !retryableTransport(error) || signal?.aborted) throw error;
      await pause(delays[attempt], signal);
    }
  }
}
module.exports = { persistenceFailure, persistChecked, retryTransport, retryableTransport };
