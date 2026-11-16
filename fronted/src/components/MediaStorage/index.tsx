import { useMediaStorage } from './logic/useMediaStorage'
import MediaStorageDialog from './components/MediaStorageDialog'
export default function MediaStorage() {
  const ui = useMediaStorage()
  if (!ui.visible) return null
  return <>
    <button onClick={ui.show}>本地资源</button>
    <MediaStorageDialog ui={ui} />
  </>
}
