import type { ReactNode } from 'react'
import type { FlowController } from '../logic/useStoryboardFlow'
import { useReferenceAddMenu } from '../logic/useReferenceAddMenu'
import styles from '../styles/referenceAddMenu.module.css'
interface Props { flow: FlowController; nodeId: string; disabled?: boolean; onUpload: () => void; onAsset: () => void; label?: string; hint?: string; children?: ReactNode; frame?: 'firstFrameAssetId' | 'lastFrameAssetId' }
export default function ReferenceAddMenu({ flow, nodeId, disabled, onUpload, onAsset, label = '添加参考', hint, children, frame }: Props) {
  const { canvas, candidates, setMenuEl, upload, asset, showCanvas, reset, select, onKeyDown } = useReferenceAddMenu(flow, nodeId, onUpload, onAsset, frame)
  return <details ref={setMenuEl} className={styles.menu} data-reference-add="true" onKeyDown={onKeyDown}>
    <summary aria-label={label} title={hint} onClick={reset}>{children || '＋'}</summary>
    <div className={styles.options} aria-label={canvas ? '从画布选择图片' : '添加参考内容'}>
      {canvas ? <><button className={styles.back} onClick={reset}>‹ 返回</button><div className={styles.candidates}>{candidates.map(item => <button key={item.nodeId} disabled={disabled} onClick={() => select(item.nodeId)} title={`${item.title} · ${item.name}`}><img loading="lazy" decoding="async" src={item.url} alt="" /><span>{item.title}<small>{item.name}</small></span></button>)}</div>{!candidates.length && <p>画布中暂无可选图片</p>}</> : <>
        <button disabled={disabled} onClick={upload}><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 13V3m-4 4 4-4 4 4M4 16h12" /></svg><span>上传参考内容</span></button>
        <button disabled={disabled} onClick={asset}><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 7V5a1 1 0 0 1 1-1h4l2 2h6a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V7Zm0 1h14" /></svg><span>从资产库添加</span></button>
        <button disabled={disabled} onClick={showCanvas}><svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="6" /><path d="M10 1v5m0 8v5M1 10h5m8 0h5" /></svg><span>从画布选择</span></button>
      </>}
    </div>
  </details>
}
