import { useBrowserVideoDialog } from '../logic/useBrowserVideoDialog'
import styles from '../styles/browserVideoDialog.module.css'

interface Props { onClose: () => void }
export default function BrowserVideoDialog({ onClose }: Props) {
  const { setDialogEl, ...ui } = useBrowserVideoDialog(onClose)
  return <div className={styles.overlay} onKeyDown={ui.onKeyDown}>
    <section className={styles.dialog} role="dialog" aria-modal="true" aria-label="豆包个人账号" tabIndex={-1} ref={setDialogEl}>
      <header><div><h2>豆包个人账号</h2><p>连接当前浏览器账号，提交任务时优先复用豆包画布。</p></div><button onClick={ui.onClose} aria-label="关闭">×</button></header>
      <ol className={styles.steps}>
        <li><a href="/extensions/doubao-browser.zip?v=0.1.19" download>下载浏览器扩展</a>，解压后在 Chrome / Edge 的扩展管理页开启开发者模式，选择“加载已解压的扩展”。</li>
        <li>在同一浏览器登录豆包。点击下方“创建连接码”，将连接信息粘贴到扩展。</li>
        <li>回到网站视频任务块，选择个人账号模型后点击发送；扩展自动检查并复用可用画布，没有时才创建，无需单独创建或填写网址。</li>
        <li>也可以在视频模型列表选择“网站豆包账号池”，无需连接自己的浏览器；费用按列表中的本站售价结算，素材由网站维护的账号处理。</li>
      </ol>
      <div className={styles.note}>生成使用个人账号额度，本站不扣模型费用。浏览器需保持运行；登录或验证需在豆包页面完成。网页不支持的参数会暂停提交。</div>
      <div className={styles.devices}>{ui.devices.length ? ui.devices.map(device => <div key={device.id} className={styles.device}>
        <div className={styles.deviceInfo}><strong>{device.name}</strong><small>{device.online ? '浏览器在线' : '浏览器离线 · 任务将等待连接'}</small>
          {device.canvasURL ? <><a className={styles.canvasLink} href={device.canvasURL} target="_blank" rel="noopener noreferrer">已保存画布 · 打开</a><small>更新于 {device.canvasUpdatedAt} · 下次发送时核验并复用</small></> : <small>尚未保存画布 · 发送任务后自动查找或创建</small>}
        </div><button disabled={ui.busy} onClick={() => ui.revoke(device.id)}>解除连接</button>
      </div>) : <p>尚未连接浏览器</p>}</div>
      {ui.pairing && <div className={styles.pairing}><label htmlFor="browser-video-pairing">连接信息 · 5 分钟有效，仅使用一次</label><textarea id="browser-video-pairing" readOnly value={ui.connection} rows={3} /><button onClick={ui.copyPairing}>复制连接信息</button></div>}
      <p className={styles.message} role="status">{ui.message}</p>
      <footer><button disabled={ui.busy} onClick={ui.createPairing}>{ui.pairing ? '重新创建连接码' : '创建连接码'}</button><button onClick={ui.onClose}>完成</button></footer>
    </section>
  </div>
}
