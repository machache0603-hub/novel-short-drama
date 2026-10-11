import { useState } from 'react'
export type MediaReferenceFilter = 'all' | 'img' | 'video' | 'audio' | 'text'
const filters: { value: MediaReferenceFilter; label: string }[] = [
  { value: 'all', label: '全部' }, { value: 'img', label: '图片' },
  { value: 'video', label: '视频' }, { value: 'audio', label: '音频' }, { value: 'text', label: '文本' },
]
export function useVideoReferenceFilter() {
  const [filter, selectFilter] = useState<MediaReferenceFilter>('all')
  function resetFilter() { selectFilter('all') }
  return { filter, filters, selectFilter, resetFilter }
}

export function filteredVideoAttachments(attachments: import('./types').NodeAttachment[], filter: MediaReferenceFilter) {
  return attachments.filter(item => item.kind !== 'img' && (filter === 'all' || (filter === 'text' ? item.kind !== 'video' && item.kind !== 'audio' : item.kind === filter)))
}
