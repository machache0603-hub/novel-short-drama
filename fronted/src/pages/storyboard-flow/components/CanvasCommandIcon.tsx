import type { ReactNode } from 'react'
import type { CanvasCommandIcon as IconName } from '../logic/canvasCommands'

// 命令窗口与画布浮层使用的 20px 线性图标。
const SHAPES: Record<IconName, ReactNode> = {
  search: <><circle cx="9" cy="9" r="5.5" /><path d="m13 13 4 4" /></>,
  select: <><rect x="3" y="3" width="11" height="11" rx="2" strokeDasharray="2.4 2.4" /><path d="m11.5 11.5 5.5 2-2.3 1-1 2.3z" /></>,
  arrange: <><rect x="3" y="3" width="6" height="6" rx="1.5" /><rect x="11" y="3" width="6" height="6" rx="1.5" /><rect x="3" y="11" width="6" height="6" rx="1.5" /><rect x="11" y="11" width="6" height="6" rx="1.5" /></>,
  fit: <path d="M3 7.5V3h4.5M12.5 3H17v4.5M17 12.5V17h-4.5M7.5 17H3v-4.5" />,
  zoomIn: <><circle cx="9" cy="9" r="5.5" /><path d="m13 13 4 4M9 6.5v5M6.5 9h5" /></>,
  zoomOut: <><circle cx="9" cy="9" r="5.5" /><path d="m13 13 4 4M6.5 9h5" /></>,
  theme: <><circle cx="10" cy="10" r="6.5" /><path d="M10 3.5a6.5 6.5 0 0 1 0 13z" fill="currentColor" stroke="none" /></>,
  hide: <><path d="M2.8 10S5.4 5 10 5s7.2 5 7.2 5-2.6 5-7.2 5-7.2-5-7.2-5Z" /><circle cx="10" cy="10" r="2.2" /><path d="M4 16 16 4" /></>,
  group: <><rect x="2.5" y="4" width="15" height="12" rx="2.5" /><path d="M2.5 7.5h15" /></>,
  merge: <><rect x="3" y="6.5" width="9" height="10" rx="2" /><path d="M7 6.5V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v6.5a2 2 0 0 1-2 2h-3" /></>,
  compare: <><rect x="2.5" y="4" width="6.5" height="12" rx="1.5" /><rect x="11" y="4" width="6.5" height="12" rx="1.5" /></>,
  batch: <><rect x="3" y="7" width="11" height="9.5" rx="2" /><path d="M6 4.5h9a2 2 0 0 1 2 2V13" /></>,
  upload: <path d="M10 13V3M6 7l4-4 4 4M3 13v4h14v-4" />,
  text: <path d="M4 5h12M10 5v11M7.5 16h5" />,
  image: <><rect x="3" y="4" width="14" height="12" rx="2" /><circle cx="7.5" cy="8.5" r="1.5" /><path d="m17 13-4-4-7.5 7" /></>,
  video: <><rect x="2.5" y="5" width="10.5" height="10" rx="2" /><path d="m13 8.8 4.5-2.3v7l-4.5-2.3" /></>,
  template: <><rect x="3" y="3" width="14" height="14" rx="2" /><path d="M3 8h14M8 8v9" /></>,
  account: <><circle cx="10" cy="7" r="3.5" /><path d="M3.5 17a6.5 6.5 0 0 1 13 0" /></>,
  link: <path d="m8.5 11.5 3-3M7.2 9.3l-1.8 1.8a2.7 2.7 0 0 0 3.8 3.8l1.8-1.8M12.8 10.7l1.8-1.8a2.7 2.7 0 0 0-3.8-3.8L9 6.9" />,
  rename: <><path d="M4 16h3.4L16 7.4 12.6 4 4 12.6z" /><path d="m11 5.6 3.4 3.4" /></>,
  storage: <><ellipse cx="10" cy="5" rx="6" ry="2" /><path d="M4 5v10c0 1.1 2.7 2 6 2s6-.9 6-2V5M4 10c0 1.1 2.7 2 6 2s6-.9 6-2" /></>,
  agent: <><path d="m9 3 1.5 4.2L14.7 8.7l-4.2 1.5L9 14.4l-1.5-4.2L3.3 8.7l4.2-1.5z" /><path d="m15 12.5.6 1.5 1.5.6-1.5.6-.6 1.5-.6-1.5-1.5-.6 1.5-.6z" /></>,
  docs: <><path d="M5 3h7l3 3v11H5z" /><path d="M12 3v3h3M7.5 10h5M7.5 13h5" /></>,
  wallet: <><path d="M3 6V4.5A1.5 1.5 0 0 1 4.5 3H14v3M15 17H5a2 2 0 0 1-2-2V6h12a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2Z" /><path d="M17 9h-4a2.5 2.5 0 0 0 0 5h4" /></>,
}

export default function CanvasCommandIcon({ name, className }: { name: IconName; className?: string }) {
  return <svg className={className} viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{SHAPES[name]}</svg>
}
