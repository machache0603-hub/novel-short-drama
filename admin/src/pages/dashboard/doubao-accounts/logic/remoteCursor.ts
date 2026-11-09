import type RFB from '@novnc/novnc'

// noVNC 1.7.0 没有公开层容器 API；适配当前连接，升级依赖时须跑浏览器回归。
// 光标和拖拽捕获层默认挂在 body，均会被 showModal() 的顶层弹窗遮挡。
type SoftwareCursor = { _canvas: HTMLCanvasElement; detach: () => void }

export function containRemoteCursor(rfb: RFB, target: HTMLElement) {
  const dialog = target.closest('dialog')
  const cursor = (rfb as unknown as { _cursor?: SoftwareCursor })._cursor
  const canvas = cursor?._canvas
  const screen = target.querySelector('canvas')
  const doc = target.ownerDocument as Document & { captureElement?: Element | null }
  const body = doc.body
  if (!dialog || !cursor || !canvas || !screen) return

  let capture: HTMLElement | null = null
  const containCapture = () => {
    if (!doc.captureElement || !target.contains(doc.captureElement)) return
    const layer = doc.getElementById('noVNC_mouse_capture_elem')
    if (layer?.parentElement === body) { capture = layer; dialog.appendChild(layer) }
  }
  // 同一个 canvas 上晚于 noVNC 注册：等它创建捕获层后同步迁移。
  // 不能监听父节点冒泡（noVNC 会阻止），也不能在捕获阶段用微任务抢先执行。
  screen.addEventListener('mousedown', containCapture)

  const detach = cursor.detach
  cursor.detach = () => {
    screen.removeEventListener('mousedown', containCapture)
    if (capture?.parentElement === dialog) {
      body.appendChild(capture)
      if (doc.captureElement && target.contains(doc.captureElement)) {
        // 断线已进入 disconnecting；借原捕获处理释放全局监听，不向远端发送输入。
        capture.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, buttons: 0 }))
      }
    }
    // noVNC 的 detach 固定从 body 移除；包含远端断线及弹窗已卸载的情况。
    if (canvas.parentElement === dialog) body.appendChild(canvas)
    try { detach.call(cursor) }
    finally { cursor.detach = detach }
  }
  // 保留 noVNC 的 fixed 坐标、热点和 pointer-events:none，不改动输入事件。
  if (canvas.style.position === 'fixed' && canvas.parentElement === body) dialog.appendChild(canvas)
}
