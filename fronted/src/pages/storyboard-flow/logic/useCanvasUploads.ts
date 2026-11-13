import { useEffect, useState } from 'react'
import { uploadAssets } from '../../../api/asset'
import { createCanvasUploads, type CanvasUploadOptions, type CanvasUploadPreview } from './canvasUploadState'
import { useStableEvent } from './useStableEvent'

export type { CanvasUploadPreview, CanvasUploadTarget, CanvasUploadDrag } from './canvasUploadState'

export function useCanvasUploads(options: CanvasUploadOptions) {
  const [previews, setPreviews] = useState<CanvasUploadPreview[]>([])
  const canUpload = useStableEvent(options.canUpload)
  const isCurrent = useStableEvent(options.isCurrent)
  const onUploaded = useStableEvent(options.onUploaded)
  const onUploading = useStableEvent(options.onUploading)
  const onNotice = useStableEvent(options.onNotice)
  const [controller] = useState(() => createCanvasUploads({ dir: options.dir, upload: uploadAssets,
    canUpload, isCurrent, onUploaded, onUploading, onNotice, onChange: setPreviews }))
  useEffect(() => {
    controller.activate()
    return () => controller.dispose()
  }, [controller])
  return { previews, uploading: previews.some(preview => preview.status === 'uploading'),
    start: controller.start, retry: controller.retry, cancel: controller.cancel, dismiss: controller.dismiss,
    reset: controller.reset, isBusy: controller.isBusy,
    beginMove: controller.beginMove, move: controller.move, endMove: controller.endMove,
  }
}
