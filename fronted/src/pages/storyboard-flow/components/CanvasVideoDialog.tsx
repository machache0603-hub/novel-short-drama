import { useCanvasVideoDialog } from '../logic/useCanvasVideoDialog'
import styles from '../styles/canvasVideoDialog.module.css'

export default function CanvasVideoDialog({ onClose }: { onClose: () => void }) {
  const { setDialogEl, ...ui } = useCanvasVideoDialog(onClose)
  return <div className={styles.overlay} onKeyDown={ui.onKeyDown}>
    <section className={styles.dialog} role="dialog" aria-modal="true" aria-label="画布协议连接" tabIndex={-1} ref={setDialogEl}>
      <header><div><h2>画布协议连接</h2><p>选择本机执行方式，连接后在视频任务中选择对应的 Fast 模型。</p></div><button type="button" onClick={ui.onClose} aria-label="关闭画布协议连接">×</button></header>
      <div className={styles.clients}>
        <article><h3>EXE 辅助程序</h3><p>双击安装包，可选择安装位置并创建快捷方式。软件内可检查更新；连接后可使用独立访客会话。</p><a href="/clients/mojian-canvas-helper-setup.exe" download>下载 Windows 安装包</a></article>
        <article><h3>Chrome 桥接扩展</h3><p>使用本机 Chrome 的豆包会话。解压扩展，在扩展管理页开启开发者模式并加载目录，再粘贴连接信息。</p><a href="/extensions/doubao-canvas-bridge.zip" download>下载 Chrome 桥接扩展</a></article>
      </div>
      <p className={styles.note}>当前支持 Seedance 2.0 Fast 文生视频与全能参考。同一连接可批量排队、最多两项并行，批量功能需 EXE 0.1.5 或 Chrome 桥接 0.1.4。每会话最多两次提交许可，达到后剩余任务等待。参考功能需新版客户端，最多 10 张图片与 1 个 MP4 视频，不支持音频参考。无需导入豆包账号或登录 Cookie。访客权限以服务端返回为准；仅在服务端明确要求时处理登录或验证。本站不收模型费，客户端及豆包页面需保持运行。</p>
      <div className={styles.devices} aria-label="已连接客户端">{ui.devices.length ? ui.devices.map(device => <div key={device.id} className={styles.device}>
        <div><strong>{device.name}</strong><small>{device.runtimeLabel} · {device.online ? '在线' : '离线'}{device.version ? ` · v${device.version}` : ''}</small></div><button type="button" disabled={ui.busy} onClick={() => ui.revoke(device.id)}>解除连接</button>
      </div>) : <p>尚未连接客户端。下载其中一种，或分别连接两种执行方式。</p>}</div>
      {ui.pairing && <div className={styles.pairing}><label htmlFor="canvas-video-pairing">连接信息 · 5 分钟有效，仅使用一次</label><textarea id="canvas-video-pairing" readOnly value={ui.connection} rows={3} /><button type="button" onClick={ui.copyPairing}>复制连接信息</button></div>}
      <p className={styles.message} role="status">{ui.message}</p>
      <footer><button type="button" disabled={ui.busy} onClick={ui.createPairing}>{ui.pairing ? '重新创建连接码' : '创建连接码'}</button><button type="button" onClick={ui.onClose}>完成</button></footer>
    </section>
  </div>
}
