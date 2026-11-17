import { useRef, useState } from 'react'

// 复制到剪贴板：优先用 Clipboard API，不可用（非安全上下文等）时退回 execCommand；成功后短暂显示“已复制”。
function fallbackCopy(text: string) {
  const area = document.createElement('textarea')
  area.value = text
  area.setAttribute('readonly', '')
  area.style.position = 'fixed'
  area.style.opacity = '0'
  document.body.append(area)
  area.select()
  try { return document.execCommand('copy') } finally { area.remove() }
}

export function useCopyText() {
  const [copied, setCopied] = useState(false)
  const timer = useRef(0)
  async function copy(text: string) {
    const ok = navigator.clipboard ? await navigator.clipboard.writeText(text).then(() => true, () => fallbackCopy(text)) : fallbackCopy(text)
    if (!ok) return
    setCopied(true)
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setCopied(false), 1600)
  }
  return { copied, copy }
}
