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
module.exports = { persistenceFailure, persistChecked };
