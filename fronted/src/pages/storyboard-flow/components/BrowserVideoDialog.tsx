import { useBrowserVideoDialog } from '../logic/useBrowserVideoDialog'
import styles from '../styles/browserVideoDialog.module.css'

interface Props { onClose: () => void }
export default function BrowserVideoDialog({ onClose }: Props) {
  const { setDialogEl, ...ui } = useBrowserVideoDialog(onClose)
  return <div className={styles.overlay} onKeyDown={ui.onKeyDown}>
    <section className={styles.dialog} role="dialog" aria-modal="true" aria-label="豆包个人账号" tabIndex={-1} ref={setDialogEl}>
      <header><div><h2>豆包个人账号</h2><p>用当前浏览器登录的账号生成，完成后回到原视频任务块。</p></div><button onClick={ui.onClose} aria-label="关闭">×</button></header>
      <ol className={styles.steps}>
        <li><a href="/extensions/doubao-browser.zip" download>下载浏览器扩展</a>，解压后在 Chrome / Edge 的扩展管理页开启开发者模式，选择“加载已解压的扩展”。</li>
        <li>在同一浏览器登录豆包。点击下方“创建连接码”，将连接信息粘贴到扩展。</li>
        <li>关闭本窗口，在视频模型中选择“豆包个人账号”，设置参数后发送。</li>
      </ol>
      <div className={styles.note}>生成使用个人账号额度，本站不扣模型费用。浏览器需保持运行；登录或验证需在豆包页面完成。网页不支持的参数会暂停提交。</div>
      <div className={styles.devices}>{ui.devices.length ? ui.devices.map(device => <div key={device.id} className={styles.device}><span><strong>{device.name}</strong><small>{device.online ? '浏览器在线' : '浏览器离线 · 任务将等待连接'}</small></span><button disabled={ui.busy} onClick={() => ui.revoke(device.id)}>解除连接</button></div>) : <p>尚未连接浏览器</p>}</div>
      {ui.pairing && <div className={styles.pairing}><label htmlFor="browser-video-pairing">连接信息 · 5 分钟有效，仅使用一次</label><textarea id="browser-video-pairing" readOnly value={ui.connection} rows={3} /><button onClick={ui.copyPairing}>复制连接信息</button></div>}
      <p className={styles.message} role="status">{ui.message}</p>
      <footer><button disabled={ui.busy} onClick={ui.createPairing}>{ui.pairing ? '重新创建连接码' : '创建连接码'}</button><button onClick={ui.onClose}>完成</button></footer>
    </section>
  </div>
}
