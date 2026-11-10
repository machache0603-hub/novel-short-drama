// Minimal fixtures for the observed capability contracts, with changeable IDs.
export function accountFactory() {
  return ['.getState().userInfo', 'user_id_str', 'isUserInfoLoaded', '.subscribe(']
}
export function accountExports(read) {
  const store = { getState: () => ({ userInfo: { user_id_str: read() } }) }
  return { renamed: () => store.getState().userInfo.user_id_str }
}
export function serviceFactory() {
  return ['chat-ioc-manager: cannot bind empty service', 'serviceContainer', 'resourceStore']
}
export function serviceExports(load) {
  const resource = { load }
  return { renamed: async name => resource.load(name) }
}
export function resourceTypeFactory() { return ['WaitForParse', 'RiskControl', 'Image', 'Video'] }
export const resourceType = { Unknown: 0, File: 1, Image: 2, Audio: 3, Video: 4, URL: 5, 0: 'Unknown', 1: 'File', 2: 'Image', 3: 'Audio', 4: 'Video', 5: 'URL' }
