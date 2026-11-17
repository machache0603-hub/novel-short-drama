import type { ReactNode } from 'react'

// 智能助手使用的 20px 线性图标。
const SHAPES: Record<string, ReactNode> = {
  spark: <><path d="m9 3 1.5 4.2L14.7 8.7l-4.2 1.5L9 14.4l-1.5-4.2L3.3 8.7l4.2-1.5z" /><path d="m15 12.5.6 1.5 1.5.6-1.5.6-.6 1.5-.6-1.5-1.5-.6 1.5-.6z" /></>,
  plus: <path d="M10 4.5v11M4.5 10h11" />,
  dock: <><rect x="3" y="4" width="14" height="12" rx="2" /><path d="M12 4v12" /></>,
  float: <><rect x="3" y="4" width="14" height="12" rx="2" /><rect x="9.5" y="9" width="5" height="4.5" rx="1" /></>,
  more: <path d="M5 10h.01M10 10h.01M15 10h.01" strokeWidth="2.4" />,
  minimize: <path d="M5 10h10" />,
  send: <path d="M10 15.5V5M5.5 9.5 10 5l4.5 4.5" />,
  chevron: <path d="m6 8 4 4 4-4" />,
  canvas: <><rect x="3" y="3" width="6" height="6" rx="1.5" /><rect x="11" y="11" width="6" height="6" rx="1.5" /><path d="M9 6h3.5A2.5 2.5 0 0 1 15 8.5V11M6 9v2.5A2.5 2.5 0 0 0 8.5 14H11" /></>,
  close: <path d="m6 6 8 8M14 6l-8 8" />,
  check: <path d="m5 10.5 3.2 3L15 6.5" />,
  chat: <path d="M4 5.5A1.5 1.5 0 0 1 5.5 4h9A1.5 1.5 0 0 1 16 5.5v6a1.5 1.5 0 0 1-1.5 1.5H9l-3.5 3v-3h0A1.5 1.5 0 0 1 4 11.5z" />,
  grip: <path d="M15.5 9.5l-6 6M15.5 13.5l-2 2" />,
  retry: <><path d="M15.5 10a5.5 5.5 0 1 1-1.6-3.9" /><path d="M14.4 3v3.3h-3.3" /></>,
  alert: <><circle cx="10" cy="10" r="7" /><path d="M10 6.5v4M10 13.4h.01" /></>,
  copy: <><rect x="7" y="7" width="9" height="9" rx="2" /><path d="M13 7V5.5A1.5 1.5 0 0 0 11.5 4h-6A1.5 1.5 0 0 0 4 5.5v6A1.5 1.5 0 0 0 5.5 13H7" /></>,
  sidebar: <><rect x="3" y="4" width="14" height="12" rx="2" /><path d="M8 4v12M4.9 7.2h1.3M4.9 9.6h1.3" /></>,
  history: <><path d="M3.5 10a6.5 6.5 0 1 0 2-4.7" /><path d="M3.5 3.5v3h3M10 6.5V10l2.5 1.5" /></>,
  trash: <path d="M4.5 6h11M8 6V4h4v2M6 6l.8 10h6.4L14 6" />,
  undo: <path d="M7 5 3.5 8.5 7 12M4 8.5h7.5a4 4 0 0 1 0 8H9" />,
  pencil: <path d="M12.3 4.7a1.6 1.6 0 0 1 2.3 0l.7.7a1.6 1.6 0 0 1 0 2.3L8 15H5v-3z" />,
  search: <><circle cx="9" cy="9" r="5" /><path d="m13 13 3.5 3.5" /></>,
  down: <path d="M10 4.5v11M5.5 11 10 15.5 14.5 11" />,
  locate: <><circle cx="10" cy="10" r="5" /><circle cx="10" cy="10" r="1.6" fill="currentColor" stroke="none" /><path d="M10 2.5v2.5M10 15v2.5M2.5 10H5M15 10h2.5" /></>,
}

export default function AgentIcon({ name, className }: { name: keyof typeof SHAPES; className?: string }) {
  return <svg className={className} viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{SHAPES[name]}</svg>
}

export function AgentStopIcon({ className }: { className?: string }) {
  return <svg className={className} viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><rect x="5" y="5" width="10" height="10" rx="2" fill="currentColor" /></svg>
}
