// Work canvas input engines hydrate only while their page is visible. Activate
// the exact task tab for preparation, never while polling an accepted video.
export async function activateTaskTab(tab) {
  await chrome.tabs.update(tab.id, { active: true })
  const window = await chrome.windows.get(tab.windowId)
  await chrome.windows.update(tab.windowId, { focused: true, ...(window.state === 'minimized' ? { state: 'normal' } : {}) })
}
