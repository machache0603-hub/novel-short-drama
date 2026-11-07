import { useLocalMediaLink } from './logic/useLocalMediaLink'
import styles from './styles/localMediaLink.module.css'
export default function LocalMediaLink({ assetId }: {assetId:string}) {
  const {busy,message,supported,associate} = useLocalMediaLink(assetId)
  if(!supported || !assetId) return null
  return <span className={styles.root}><button onClick={associate} disabled={busy} title="选择已下载的原文件；仅保存本机关联，不上传电脑路径">{busy?'校验中…':'关联本地文件'}</button>{message && <span className={styles.message} role="status">{message}</span>}</span>
}
