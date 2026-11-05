import { createPortal } from 'react-dom'
import { useReferenceImagePreview } from '../logic/useReferenceImagePreview'
import styles from '../styles/referenceImagePreview.module.css'

interface Props { workflowId: string; nodeId?: string; videoNodeId?: string }

export default function ReferenceImagePreview({ workflowId, nodeId, videoNodeId }: Props) {
  const { setPreviewEl, onLoad, onError } = useReferenceImagePreview(workflowId, nodeId, videoNodeId)
  return createPortal(<div ref={setPreviewEl} className={styles.preview} data-reference-image-preview aria-hidden="true"><img alt="" onLoad={onLoad} onError={onError} /><span /></div>, document.body)
}
