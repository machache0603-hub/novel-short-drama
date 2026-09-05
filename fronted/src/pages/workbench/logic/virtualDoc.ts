// 超长文档的真·DOM 卸载(头/窗/尾三段虚拟化):
// 文档切成 头(HTML 字符串,未挂载)+ 窗口(挂载在 contentEditable 里的块)+ 尾(字符串)。
// 头尾用两根固定高度的占位条代替,滚动接近占位条时在边界间搬运块。
// 编辑、字词高亮、字数、序列化都只处理窗口,打开/滚动/输入的成本从 O(全文) 降为 O(窗口)。
// 代价:跨窗口的选区与浏览器撤销栈不可用(整本小说场景下换取流畅度)。

export interface VDoc {
  head: string[] // 窗口上方各块的 HTML
  tail: string[] // 窗口下方各块的 HTML
  headWords: number // 头部非空白字符数(与状态栏字数同口径)
  tailWords: number
  blockH: number // 估算单块高度,占位条高度 = 块数 × blockH,搬运时用实测值校准
}

export const VIRTUAL_PLAIN_CHARS = 30_000 // 纯文本超过该长度才启用虚拟化
const WINDOW_BLOCKS = 260 // 窗口保留的块数(约十几屏)
const SHIFT_BLOCKS = 80 // 每次跨边界搬运的块数
const EDGE_PX = 1200 // 视口距占位条多近触发搬运

function countText(s: string): number {
  return s.replace(/\s+/g, '').length
}

function wordsOfNodes(nodes: HTMLElement[]): number {
  let n = 0
  for (const b of nodes) n += countText(b.textContent ?? '')
  return n
}

function makeSpacer(kind: 'top' | 'bottom', height: number): HTMLElement {
  const d = document.createElement('div')
  d.setAttribute('data-vspacer', kind)
  d.contentEditable = 'false'
  d.style.height = `${Math.max(0, Math.round(height))}px`
  return d
}

function spacerOf(el: HTMLElement, kind: 'top' | 'bottom'): HTMLElement | null {
  const d = el.querySelector(`[data-vspacer="${kind}"]`)
  return d instanceof HTMLElement ? d : null
}

function spacerHeight(sp: HTMLElement): number {
  return parseFloat(sp.style.height) || 0
}

function setSpacer(sp: HTMLElement, v: VDoc, count: number, measured?: number) {
  // 有实测值用实测,否则按估算块高;顺带把提示文案写进 data 属性(CSS ::after 展示,不进 textContent)
  const h = measured !== undefined ? measured : count * v.blockH
  sp.style.height = `${Math.max(0, Math.round(h))}px`
  sp.setAttribute('data-hint', count > 0 ? `⋯ ${sp.getAttribute('data-vspacer') === 'top' ? '上方' : '下方'}还有 ${count} 段,滚动加载 ⋯` : '')
}

// 窗口内的正文块(排除两根占位条)
export function vdocWindowBlocks(el: HTMLElement): HTMLElement[] {
  const out: HTMLElement[] = []
  for (const c of el.children) {
    if (c instanceof HTMLElement && !c.hasAttribute('data-vspacer')) out.push(c)
  }
  return out
}

// 载入:纯文本长度或块数不足时返回 null(调用方走普通 innerHTML 路径)
export function vdocLoad(el: HTMLElement, html: string): VDoc | null {
  const tpl = document.createElement('template')
  tpl.innerHTML = html
  if ((tpl.content.textContent ?? '').length < VIRTUAL_PLAIN_CHARS) return null
  const blocks: HTMLElement[] = []
  for (const node of Array.from(tpl.content.childNodes)) {
    if (node instanceof HTMLElement) blocks.push(node)
    else if (node.textContent && node.textContent.trim() !== '') {
      const p = document.createElement('p')
      p.textContent = node.textContent
      blocks.push(p)
    }
  }
  if (blocks.length <= WINDOW_BLOCKS + 40) return null
  const win = blocks.slice(0, WINDOW_BLOCKS)
  const rest = blocks.slice(WINDOW_BLOCKS)
  const v: VDoc = {
    head: [],
    tail: rest.map((b) => b.outerHTML),
    headWords: 0,
    tailWords: wordsOfNodes(rest),
    blockH: 30,
  }
  el.textContent = ''
  const top = makeSpacer('top', 0)
  const bottom = makeSpacer('bottom', v.tail.length * v.blockH)
  el.appendChild(top)
  for (const b of win) el.appendChild(b)
  el.appendChild(bottom)
  setSpacer(top, v, 0, 0)
  setSpacer(bottom, v, v.tail.length)
  return v
}

// 全量序列化:头 + 窗口 + 尾(保存/草稿/缓存用,纯字符串拼接,不整篇读 DOM)
export function vdocSerialize(el: HTMLElement, v: VDoc): string {
  return v.head.join('') + vdocWindowBlocks(el).map((b) => b.outerHTML).join('') + v.tail.join('')
}

// 全文字数:头尾用缓存计数,窗口实时数(占位条无文本,不会混入)
export function vdocWords(el: HTMLElement, v: VDoc): number {
  return v.headWords + countText(el.textContent ?? '') + v.tailWords
}

function parseBlocks(htmls: string[]): HTMLElement[] {
  const tpl = document.createElement('template')
  tpl.innerHTML = htmls.join('')
  return Array.from(tpl.content.children).filter((c): c is HTMLElement => c instanceof HTMLElement)
}

function wordsOfHtml(htmls: string[]): number {
  if (htmls.length === 0) return 0
  const tpl = document.createElement('template')
  tpl.innerHTML = htmls.join('')
  return countText(tpl.content.textContent ?? '')
}

// 大纲点击时按全文段落序号把目标所在窗口挂载回 DOM。
// 当前窗口的编辑先写入 all，因此跳转不会丢失尚未保存的内容。
export function vdocJumpToBlock(el: HTMLElement, v: VDoc, index: number): HTMLElement | null {
  const current = vdocWindowBlocks(el)
  const currentStart = v.head.length
  if (index >= currentStart && index < currentStart + current.length) return current[index - currentStart]

  const all = [...v.head, ...current.map((block) => block.outerHTML), ...v.tail]
  if (!Number.isInteger(index) || index < 0 || index >= all.length) return null
  const start = Math.max(0, Math.min(index - Math.floor(WINDOW_BLOCKS / 3), all.length - WINDOW_BLOCKS))
  const end = Math.min(all.length, start + WINDOW_BLOCKS)
  const nextHead = all.slice(0, start)
  const nextWindow = parseBlocks(all.slice(start, end))
  const nextTail = all.slice(end)
  const top = spacerOf(el, 'top')
  const bottom = spacerOf(el, 'bottom')
  current.forEach((block) => block.remove())
  if (bottom) nextWindow.forEach((block) => bottom.before(block))
  else nextWindow.forEach((block) => el.appendChild(block))
  v.head = nextHead
  v.tail = nextTail
  v.headWords = wordsOfHtml(nextHead)
  v.tailWords = wordsOfHtml(nextTail)
  if (top) setSpacer(top, v, nextHead.length)
  if (bottom) setSpacer(bottom, v, nextTail.length)
  return nextWindow[index - start] ?? null
}

// 选区(光标)所在的块集合,搬运时避开,防止把正在编辑的块卸载掉
function selectionBlocks(el: HTMLElement): Set<HTMLElement> {
  const out = new Set<HTMLElement>()
  const sel = window.getSelection()
  if (!sel || sel.rangeCount === 0) return out
  for (const node of [sel.anchorNode, sel.focusNode]) {
    let cur: Node | null = node
    while (cur && cur.parentNode !== el) cur = cur.parentNode
    if (cur instanceof HTMLElement) out.add(cur)
  }
  return out
}

// 滚动维护:视口贴近哪根占位条,就朝那边搬运;返回是否发生了搬运
export function vdocMaintain(el: HTMLElement, scroller: HTMLElement, v: VDoc): boolean {
  let changed = false
  for (let guard = 0; guard < 4; guard++) {
    const top = spacerOf(el, 'top')
    const bottom = spacerOf(el, 'bottom')
    if (!top || !bottom) return changed
    const sc = scroller.getBoundingClientRect()
    const needUp = v.head.length > 0 && top.getBoundingClientRect().bottom > sc.top - EDGE_PX
    const needDown = v.tail.length > 0 && bottom.getBoundingClientRect().top < sc.bottom + EDGE_PX
    if (needUp) {
      shiftFromHead(el, scroller, v, top, bottom)
      changed = true
      continue
    }
    if (needDown) {
      shiftFromTail(el, scroller, v, top, bottom)
      changed = true
      continue
    }
    break
  }
  return changed
}

// 从头部字符串取块挂到窗口顶部;窗口底部等量块卸载进尾部
function shiftFromHead(el: HTMLElement, scroller: HTMLElement, v: VDoc, top: HTMLElement, bottom: HTMLElement) {
  const take = v.head.splice(Math.max(0, v.head.length - SHIFT_BLOCKS), SHIFT_BLOCKS)
  const nodes = parseBlocks(take)
  let after: HTMLElement = top
  for (const b of nodes) {
    after.after(b)
    after = b
  }
  const inserted = nodes.reduce((s, b) => s + b.offsetHeight, 0)
  v.headWords -= wordsOfNodes(nodes)
  if (nodes.length > 0) v.blockH = Math.max(16, inserted / nodes.length)
  const oldH = spacerHeight(top)
  if (inserted > oldH) scroller.scrollTop += inserted - oldH
  setSpacer(top, v, v.head.length, Math.max(0, oldH - inserted))

  // 底部卸载等量块(跳过光标所在块)
  const win = vdocWindowBlocks(el)
  const keepMin = WINDOW_BLOCKS - SHIFT_BLOCKS
  if (win.length <= keepMin) return
  const selBlocks = selectionBlocks(el)
  const out: HTMLElement[] = []
  for (let i = win.length - 1; i >= keepMin && out.length < SHIFT_BLOCKS; i--) {
    if (selBlocks.has(win[i])) break
    out.unshift(win[i])
  }
  if (out.length === 0) return
  const removed = out.reduce((s, b) => s + b.offsetHeight, 0)
  v.tail = [...out.map((b) => b.outerHTML), ...v.tail]
  v.tailWords += wordsOfNodes(out)
  for (const b of out) b.remove()
  setSpacer(bottom, v, v.tail.length, spacerHeight(bottom) + removed)
}

// 从尾部字符串取块挂到窗口底部;窗口顶部等量块卸载进头部
function shiftFromTail(el: HTMLElement, _scroller: HTMLElement, v: VDoc, top: HTMLElement, bottom: HTMLElement) {
  const take = v.tail.splice(0, SHIFT_BLOCKS)
  const nodes = parseBlocks(take)
  for (const b of nodes) bottom.before(b)
  const inserted = nodes.reduce((s, b) => s + b.offsetHeight, 0)
  v.tailWords -= wordsOfNodes(nodes)
  if (nodes.length > 0) v.blockH = Math.max(16, inserted / nodes.length)
  setSpacer(bottom, v, v.tail.length, Math.max(0, spacerHeight(bottom) - inserted))

  const win = vdocWindowBlocks(el)
  const keepMin = WINDOW_BLOCKS - SHIFT_BLOCKS
  if (win.length <= keepMin) return
  const selBlocks = selectionBlocks(el)
  const out: HTMLElement[] = []
  for (let i = 0; i < win.length - keepMin && out.length < SHIFT_BLOCKS; i++) {
    if (selBlocks.has(win[i])) break
    out.push(win[i])
  }
  if (out.length === 0) return
  const removed = out.reduce((s, b) => s + b.offsetHeight, 0)
  v.head = [...v.head, ...out.map((b) => b.outerHTML)]
  v.headWords += wordsOfNodes(out)
  for (const b of out) b.remove()
  const oldH = spacerHeight(top)
  setSpacer(top, v, v.head.length, oldH + removed)
  // 上方高度增加量与移除量相同,视口位置不变,无需调 scrollTop
}

// 清空全文(全选删除的快速路径):头尾清空,窗口重置为一个空段落
export function vdocClearAll(el: HTMLElement, v: VDoc) {
  v.head = []
  v.tail = []
  v.headWords = 0
  v.tailWords = 0
  const top = spacerOf(el, 'top')
  const bottom = spacerOf(el, 'bottom')
  for (const b of vdocWindowBlocks(el)) b.remove()
  const p = document.createElement('p')
  p.appendChild(document.createElement('br'))
  if (bottom) bottom.before(p)
  else el.appendChild(p)
  if (top) setSpacer(top, v, 0, 0)
  if (bottom) setSpacer(bottom, v, 0, 0)
}

// 头尾字符串里的空行块(<p><br></p> / <p></p>)直接过滤;返回删除的块数
const BLANK_BLOCK_RE = /^<p>(?:<br\s*\/?>)?<\/p>$/i

export function vdocStripBlankStrings(v: VDoc): number {
  const keepHead = v.head.filter((h) => !BLANK_BLOCK_RE.test(h))
  const keepTail = v.tail.filter((h) => !BLANK_BLOCK_RE.test(h))
  const removed = v.head.length - keepHead.length + (v.tail.length - keepTail.length)
  v.head = keepHead
  v.tail = keepTail
  return removed
}

// 头尾块数变化后按估算高度重设占位条(去空行等批量操作后调用)
export function vdocResyncSpacers(el: HTMLElement, v: VDoc) {
  const top = spacerOf(el, 'top')
  const bottom = spacerOf(el, 'bottom')
  if (top) setSpacer(top, v, v.head.length)
  if (bottom) setSpacer(bottom, v, v.tail.length)
}
