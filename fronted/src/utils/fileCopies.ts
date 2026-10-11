async function sameContent(a: Blob, b: Blob): Promise<boolean> {
  if (a.size !== b.size) return false
  // 分块比较，避免音频/视频复制时一次读取两个大文件。
  for (let offset = 0; offset < a.size; offset += 1024 * 1024) {
    const [left, right] = await Promise.all([a, b].map(async (blob) => new Uint8Array(await blob.slice(offset, offset + 1024 * 1024).arrayBuffer())))
    if (left.some((value, index) => value !== right[index])) return false
  }
  return true
}

// 本地复制与服务端一致：同名同内容复用，只有同名不同内容才添加序号，绝不覆盖。
export async function prepareFileCopies(files: File[], readExisting: (name: string) => Promise<Blob | null>) {
  const known = new Map<string, Blob | null>()
  const writes: File[] = []
  const names: string[] = []
  for (const file of files) {
    let name = file.name
    const dot = name.lastIndexOf('.')
    const stem = dot > 0 ? name.slice(0, dot) : name
    const extension = dot > 0 ? name.slice(dot) : ''
    for (let index = 2; ; index++) {
      if (!known.has(name)) known.set(name, await readExisting(name))
      const existing = known.get(name)
      if (!existing) {
        const copy = name === file.name ? file : new File([file], name, { type: file.type, lastModified: file.lastModified })
        writes.push(copy)
        known.set(name, copy)
        break
      }
      if (await sameContent(existing, file)) break
      name = `${stem} (${index})${extension}`
    }
    names.push(name)
  }
  return { writes, names }
}
