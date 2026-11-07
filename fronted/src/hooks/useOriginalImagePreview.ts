import { useState } from 'react'
import { imagePreviewUrl } from '../utils/mediaPreview'
import { useAdaptivePreview } from './useAdaptivePreview'
import { usePreviewSource } from './usePreviewSource'

export function useOriginalImagePreview(url?: string) {
  const [originalUrl, setOriginalUrl] = useState('')
  const { size, setPreviewEl } = useAdaptivePreview(true, true)
  const preview = imagePreviewUrl(url, undefined, size)
  const canViewOriginal = !!url && preview !== url
  const original = canViewOriginal && originalUrl === url
  const source = usePreviewSource(original ? url : preview)
  function viewOriginal() { if(url) setOriginalUrl(url) }
  return { source, setPreviewEl, canViewOriginal, original, viewOriginal }
}
