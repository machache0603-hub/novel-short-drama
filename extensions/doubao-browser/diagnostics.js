// Executed read-only in the selected Doubao document. No page scripts, network,
// storage, cookies, input values, prompt bodies or media URLs are inspected.
export function pageStructure() {
  const visible = el => !!el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden'
  const safeURL = raw => {
    try { const u = new URL(raw, location.href); return ['http:', 'https:'].includes(u.protocol) ? u.origin + u.pathname : u.protocol } catch { return '' }
  }
  const short = text => { const value = (text || '').replace(/\s+/g, ' ').trim(); return value.length <= 60 ? value : '[长文本已省略]' }
  const describe = el => ({
    tag: el.tagName.toLowerCase(), role: el.getAttribute('role') || '',
    id: short(el.id), testId: short(el.getAttribute('data-testid')),
    label: short(el.getAttribute('aria-label') || el.getAttribute('title')),
    text: el.matches('input,textarea,[contenteditable="true"]') ? '' : short(el.innerText),
    type: el.getAttribute('type') || '', accept: el.getAttribute('accept') || '',
    editable: el.isContentEditable, disabled: !!el.disabled || el.getAttribute('aria-disabled') === 'true',
  })
  const inspect = (doc, depth = 0) => {
    const frames = [...doc.querySelectorAll('iframe')].filter(visible).slice(0, 12).map(frame => {
      let content = null
      try { if (depth < 2 && frame.contentDocument) content = inspect(frame.contentDocument, depth + 1) } catch { /* Cross-origin frames remain opaque. */ }
      return { title: short(frame.title), url: safeURL(frame.src), accessible: !!content, content }
    })
    const controls = [...doc.querySelectorAll('button,[role="button"],[role="tab"],[role="menuitem"],[role="option"],[role="combobox"],select,input,textarea,[contenteditable="true"]')]
      .filter(el => visible(el) || el.matches('input[type="file"]')).slice(0, 180).map(describe)
    return { controls, frames, canvasCount: doc.querySelectorAll('canvas').length, flowNodeCount: doc.querySelectorAll('.react-flow__node,[data-node-id]').length }
  }
  return { format: 'mojian-doubao-layout-v1', url: safeURL(location.href), ...inspect(document) }
}
