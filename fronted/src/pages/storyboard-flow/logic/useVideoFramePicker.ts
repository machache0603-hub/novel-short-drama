import { useRef, useState, type ChangeEvent } from 'react'
import type { FlowController } from './useStoryboardFlow'
import type { NodeView } from './types'
import { useVideoReferences } from './useVideoReferences'
import { referenceDisplayItem } from './referenceDisplay'

type FrameKey = 'firstFrameAssetId' | 'lastFrameAssetId'
export function useVideoFramePicker(node: NodeView, flow: FlowController) {
  const { refs, slots, swap } = useVideoReferences(node, flow)
  const file = useRef<HTMLInputElement | null>(null)
  const target = useRef<FrameKey>('firstFrameAssetId')
  const [error, setError] = useState('')
  function setFileEl(el: HTMLInputElement | null) { file.current = el }
  function upload(key: FrameKey) { target.current = key; file.current?.click() }
  async function onFile(event: ChangeEvent<HTMLInputElement>) {
    const image = event.target.files?.[0]
    event.target.value = ''
    if (!image) return
    const key = target.current
    setError('')
    try {
      await flow.uploadVideoReferences(node.id, [image], key)
    } catch (error) { setError(error instanceof Error ? error.message : '图片上传失败，请重试') }
  }
  function select(key: FrameKey, assetId: string) { flow.updateVideoParams(node.id, { [key]: assetId }) }
  function pickAsset(key: FrameKey) { flow.openAssetPickerFor(node.id, 'img', key) }
  return { refs: refs.map(referenceDisplayItem), slots: slots.map(slot => ({ ...slot, image: slot.image ? referenceDisplayItem(slot.image) : undefined })), swap, setFileEl, upload, onFile, select, pickAsset, error }
}
