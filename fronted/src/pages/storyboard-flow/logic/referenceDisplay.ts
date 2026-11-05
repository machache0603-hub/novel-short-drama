// 连线图片用当前任务标题展示，资产原名仍用于引用记号、版本快照及下载。
export function referenceDisplayName(reference: { name: string; displayName?: string }): string {
  return reference.displayName?.trim() || reference.name
}

export function referenceDisplayItem<T extends { name: string; displayName?: string }>(reference: T): T {
  const name = referenceDisplayName(reference)
  return name === reference.name ? reference : { ...reference, name }
}
