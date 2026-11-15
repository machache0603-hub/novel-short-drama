// 连线图片用当前任务标题；旧任务快照与资产库原名不在展示层改写。
export function referenceDisplayName(reference: { name: string; displayName?: string }): string {
  return reference.displayName?.trim() || reference.name
}

export function referenceDisplayItem<T extends { name: string; displayName?: string }>(reference: T): T {
  const name = referenceDisplayName(reference)
  return name === reference.name ? reference : { ...reference, name }
}
