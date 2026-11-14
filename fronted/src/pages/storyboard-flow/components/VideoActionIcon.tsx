interface Props { name: string }

export default function VideoActionIcon({ name }: Props) {
  return <svg viewBox="0 0 20 20" aria-hidden="true">
    {name === 'reshoot' ? <><path d="M7 3H3v4m10-4h4v4M3 13v4h4m6 0h4v-4" /><path d="m7 7 7 3-7 3Z" /></>
      : name === 'enhance' ? <><rect x="2" y="5" width="16" height="11" rx="2" /><path d="M5 8v5m3-5v5m-3-3h3m3-2h1a2.5 2.5 0 0 1 0 5h-1ZM7 2h6" /></>
      : name === 'edit' ? <><rect x="2" y="4" width="16" height="12" rx="2" /><path d="m9 7-3 6m2-3 4 3 4-6" /></>
      : name === 'extend' ? <><rect x="2" y="5" width="12" height="11" rx="2" /><path d="m6 8 5 3-5 3Zm9-4h4m-2-2v4" /></>
      : name === 'frame' ? <><path d="M6 5 7 3h6l1 2h3v12H3V5Z" /><circle cx="10" cy="10" r="3" /></>
      : name === 'motion' ? <><circle cx="10" cy="3" r="2" /><path d="m2 6 5 2h6l5-2M8 8l-1 5-3 4m8-9 1 5 3 4M7 13h6" /></>
      : name === 'trim' ? <><path d="M3 4v12m14-12v12M7 6h6v8H7ZM1 6h4m10 8h4" /></>
      : name === 'audio' ? <><rect x="2" y="4" width="11" height="12" rx="2" /><path d="m6 8 4 2-4 2Zm10-1v8m-2-5v2m4-4v6" /></>
      : name === 'tools' ? <><path d="m3 3 5 5-3 3-4-4Zm9 8 5 5-2 2-5-5Zm1-8 4 4-4 4-3-3ZM6 11l3 3-4 4-3-3Z" /></>
      : name === 'assistant' ? <><rect x="3" y="5" width="14" height="12" rx="3" /><path d="M10 2v3M7 9v2m6-2v2m-6 3h6" /></>
      : name === 'fullscreen' ? <path d="M3 8V3h5m4 0h5v5M3 12v5h5m4 0h5v-5" />
      : <path d="M10 2v11m-4-4 4 4 4-4M3 14v3h14v-3" />}
  </svg>
}
