export type ReferencePickerIconName = 'canvas' | 'assets' | 'back' | 'right' | 'down' | 'search' | 'close' | 'refresh' | 'check' | 'image' | 'audio' | 'video' | 'doc'

const paths: Record<ReferencePickerIconName, string> = {
  canvas: 'M4 3h16a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1ZM8 3v18M3 8h18',
  assets: 'M3 8V5a1 1 0 0 1 1-1h6l2 3h8a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8ZM3 8h18',
  back: 'm14 6-6 6 6 6', right: 'm9 6 6 6-6 6', down: 'm6 9 6 6 6-6',
  search: 'M16 16l5 5M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0Z',
  close: 'm6 6 12 12M6 18 18 6', refresh: 'M20 11a8 8 0 1 0-2 6M20 4v7h-7', check: 'm5 12 4 4L19 6',
  image: 'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM3 16l6-6 5 5 3-3 4 4M16 7h.01',
  audio: 'M9 18V5l11-2v13M9 18a3 3 0 1 1-3-3h3M20 16a3 3 0 1 1-3-3h3',
  video: 'M4 5h11a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM17 9l5-3v12l-5-3',
  doc: 'M14 3H5v18h14V8l-5-5ZM14 3v5h5M8 12h8M8 16h6',
}

export default function ReferencePickerIcon({ name, className }: { name: ReferencePickerIconName; className?: string }) {
  return <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d={paths[name]} /></svg>
}
