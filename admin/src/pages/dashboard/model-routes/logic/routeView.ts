export function kindLabel(kind: string) {
  return kind === 'text' ? '文本' : kind === 'image' ? '图片' : '视频'
}

export function blockedCount(group: { members: { blocked: boolean }[] }) {
  return group.members.filter(member => member.blocked).length
}
