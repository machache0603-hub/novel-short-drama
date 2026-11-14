export interface TaskNoticeDetails {
  title: string
  lines: string[]
}

// This is a read-only presentation of the existing public canvas diagnostic.
// Keep the full filename and every diagnostic clause available in the dialog.
export function canvasUploadNotice(modelRef: string | undefined, message: string | undefined) {
  if (!modelRef?.startsWith('canvas-protocol:') || !message) return undefined
  const match = /^(第 (\d+) 份参考素材「(.+)」上传结果待核对)(?:；([\s\S]+))?$/.exec(message)
  if (!match) return undefined
  const clauses = match[4]?.split('；').filter(Boolean) ?? []
  return {
    subject: `第 ${match[2]} 份 · ${match[3]}`,
    message: clauses[0] || '尚未确认素材上传成功，请查看详情。',
    details: { title: '参考素材上传详情', lines: [match[1], ...clauses] } satisfies TaskNoticeDetails,
  }
}
