// 本地目录来源:基于 File System Access API,素材只在本机读写,不经过服务器。
// 预览地址使用 objectURL(按路径缓存);本地来源不支持标签。
import type { AssetKind } from '../../../api/asset'
import type { AssetItem, DirNode } from './types'

const KIND_BY_EXT: Record<string, AssetKind> = {
  png: 'img', jpg: 'img', jpeg: 'img', gif: 'img', webp: 'img', svg: 'img', bmp: 'img', avif: 'img',
  mp3: 'audio', wav: 'audio', ogg: 'audio', m4a: 'audio', flac: 'audio', aac: 'audio',
  mp4: 'video', webm: 'video', mov: 'video', mkv: 'video', avi: 'video', m4v: 'video',
}

export function kindOfName(name: string): AssetKind {
  const ext = name.slice(name.lastIndexOf('.') + 1).toLowerCase()
  return KIND_BY_EXT[ext] ?? 'doc'
}

export function isLocalAssetsSupported(): boolean {
  return typeof window !== 'undefined' && 'showDirectoryPicker' in window
}

export function pickAssetDirectory(): Promise<FileSystemDirectoryHandle> {
  return window.showDirectoryPicker({ mode: 'readwrite' })
}

export interface LocalAssetProvider {
  rootName: string
  tree(): Promise<DirNode[]>
  list(dir: string): Promise<AssetItem[]>
  upload(dir: string, entries: { rel: string; file: File }[]): Promise<void>
  createDir(path: string): Promise<void>
  renameDir(path: string, newName: string): Promise<string>
  deleteDir(path: string): Promise<void>
  rename(item: AssetItem, newName: string): Promise<void>
  // 以指定名称复制到目标目录，返回实际相对路径，不删除源文件。
  copyAs(item: AssetItem, dirPath: string, newName: string): Promise<string>
  // 移动并重命名文件，返回实际相对路径；目标重名时自动追加序号。
  relocate(item: AssetItem, dirPath: string, newName: string): Promise<string>
  copyTo(item: AssetItem, dirPath: string): Promise<void>
  moveTo(item: AssetItem, dirPath: string): Promise<void>
  remove(item: AssetItem): Promise<void>
}

export function createLocalAssets(root: FileSystemDirectoryHandle): LocalAssetProvider {
  const urlCache = new Map<string, { url: string; revision: string }>()

  async function dirOf(dirPath: string, create = false): Promise<FileSystemDirectoryHandle> {
    let handle = root
    if (dirPath === '') return handle
    for (const seg of dirPath.split('/')) {
      handle = await handle.getDirectoryHandle(seg, { create })
    }
    return handle
  }

  function parentOf(p: string): string {
    const i = p.lastIndexOf('/')
    return i >= 0 ? p.slice(0, i) : ''
  }

  function baseOf(p: string): string {
    const i = p.lastIndexOf('/')
    return i >= 0 ? p.slice(i + 1) : p
  }

  async function urlOf(path: string, file: File): Promise<string> {
    const revision = `${file.lastModified}:${file.size}`
    const cached = urlCache.get(path)
    if (cached?.revision === revision) return cached.url
    if (cached) URL.revokeObjectURL(cached.url)
    const url = URL.createObjectURL(file)
    urlCache.set(path, { url, revision })
    return url
  }

  async function buildTree(dir: FileSystemDirectoryHandle, prefix: string): Promise<DirNode[]> {
    const nodes: DirNode[] = []
    for await (const h of dir.values()) {
      if (h.name.startsWith('.') || h.kind !== 'directory') continue
      const path = prefix ? `${prefix}/${h.name}` : h.name
      const children = await buildTree(h as FileSystemDirectoryHandle, path)
      let count = children.reduce((n, c) => n + c.count, 0)
      for await (const f of (h as FileSystemDirectoryHandle).values()) {
        if (f.kind === 'file' && !f.name.startsWith('.')) count++
      }
      nodes.push({ name: h.name, path, count, children })
    }
    nodes.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))
    return nodes
  }

  async function freeName(dir: FileSystemDirectoryHandle, requested: string): Promise<string> {
    const dot = requested.lastIndexOf('.')
    const stem = dot > 0 ? requested.slice(0, dot) : requested
    const ext = dot > 0 ? requested.slice(dot) : ''
    let name = requested
    for (let index = 2; ; index++) {
      try {
        await dir.getFileHandle(name)
        name = `${stem} (${index})${ext}`
      } catch {
        return name
      }
    }
  }

  async function copyAs(item: AssetItem, dirPath: string, requested: string): Promise<string> {
    if (!requested || requested.includes('/') || requested.includes('\\')) throw new Error('文件名不合法')
    const sourceDir = await dirOf(item.dir)
    const sourceHandle = await sourceDir.getFileHandle(item.name)
    const file = await sourceHandle.getFile()
    const targetDir = await dirOf(dirPath, true)
    const name = await freeName(targetDir, requested)
    const targetHandle = await targetDir.getFileHandle(name, { create: true })
    const writable = await targetHandle.createWritable()
    await writable.write(file)
    await writable.close()
    const targetPath = dirPath ? `${dirPath}/${name}` : name
    urlCache.delete(targetPath)
    return targetPath
  }

  async function relocate(item: AssetItem, dirPath: string, requested: string): Promise<string> {
    const requestedPath = dirPath ? `${dirPath}/${requested}` : requested
    if (item.path === requestedPath) return item.path
    const targetPath = await copyAs(item, dirPath, requested)
    const sourceDir = await dirOf(item.dir)
    await sourceDir.removeEntry(item.name)
    const oldUrl = urlCache.get(item.path)
    if (oldUrl) URL.revokeObjectURL(oldUrl.url)
    urlCache.delete(item.path)
    return targetPath
  }

  async function copyDirectory(source: FileSystemDirectoryHandle, target: FileSystemDirectoryHandle) {
    for await (const entry of source.values()) {
      if (entry.kind === 'directory') {
        const child = await target.getDirectoryHandle(entry.name, { create: true })
        await copyDirectory(entry as FileSystemDirectoryHandle, child)
        continue
      }
      const file = await (entry as FileSystemFileHandle).getFile()
      const handle = await target.getFileHandle(entry.name, { create: true })
      const writable = await handle.createWritable()
      await writable.write(file)
      await writable.close()
    }
  }

  function clearUrlPrefix(path: string) {
    for (const [key, cached] of urlCache) {
      if (key !== path && !key.startsWith(`${path}/`)) continue
      URL.revokeObjectURL(cached.url)
      urlCache.delete(key)
    }
  }

  return {
    rootName: root.name,

    tree: () => buildTree(root, ''),

    async list(dirPath) {
      const dir = await dirOf(dirPath)
      const items: AssetItem[] = []
      for await (const h of dir.values()) {
        if (h.kind !== 'file' || h.name.startsWith('.')) continue
        const path = dirPath ? `${dirPath}/${h.name}` : h.name
        const file = await (h as FileSystemFileHandle).getFile()
        const kind = kindOfName(h.name)
        items.push({
          id: path,
          name: h.name,
          path,
          dir: dirPath,
          kind,
          mime: file.type || 'application/octet-stream',
          size: file.size,
          tags: [],
          updatedAt: new Date(file.lastModified).toISOString(),
          // 仅媒体文件生成 objectURL,普通文件用不到预览
          url: kind === 'doc' ? '' : await urlOf(path, file),
        })
      }
      items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      return items
    },

    async upload(dirPath, entries) {
      for (const { rel, file } of entries) {
        const path = dirPath ? `${dirPath}/${rel}` : rel
        const dir = await dirOf(parentOf(path), true)
        const fh = await dir.getFileHandle(baseOf(path), { create: true })
        const w = await fh.createWritable()
        await w.write(file)
        await w.close()
        urlCache.delete(path)
      }
    },

    async createDir(path) {
      await dirOf(path, true)
    },

    async renameDir(path, newName) {
      if (!newName || newName.includes('/') || newName.includes('\\') || newName.startsWith('.')) {
        throw new Error('目录名不合法')
      }
      const parentPath = parentOf(path)
      const oldName = baseOf(path)
      if (oldName === newName) return path
      const parent = await dirOf(parentPath)
      for await (const entry of parent.values()) {
        if (entry.name === newName) throw new Error('同名文件或目录已存在')
      }

      const source = await parent.getDirectoryHandle(oldName)
      const target = await parent.getDirectoryHandle(newName, { create: true })
      try {
        await copyDirectory(source, target)
        await parent.removeEntry(oldName, { recursive: true })
      } catch (err) {
        try {
          await parent.removeEntry(newName, { recursive: true })
        } catch {
          // 清理失败时保留错误现场，避免掩盖原始异常。
        }
        throw err
      }
      clearUrlPrefix(path)
      return parentPath ? `${parentPath}/${newName}` : newName
    },

    async deleteDir(path) {
      const parent = await dirOf(parentOf(path))
      await parent.removeEntry(baseOf(path), { recursive: true })
    },

    async rename(item, newName) {
      await relocate(item, item.dir, newName)
    },

    copyAs,
    relocate,

    // 复制到目标目录(粘贴):保留原文件名,目标已有同名才追加序号
    async copyTo(item, dirPath) {
      const srcDir = await dirOf(item.dir)
      const srcFh = await srcDir.getFileHandle(item.name)
      const file = await srcFh.getFile()
      const target = await dirOf(dirPath, true)
      const dot = item.name.lastIndexOf('.')
      const stem = dot > 0 ? item.name.slice(0, dot) : item.name
      const ext = dot > 0 ? item.name.slice(dot) : ''
      let name = item.name
      for (let i = 2; ; i++) {
        try {
          await target.getFileHandle(name) // 已存在则换下一个序号
          name = `${stem} (${i})${ext}`
        } catch {
          break
        }
      }
      const fh = await target.getFileHandle(name, { create: true })
      const w = await fh.createWritable()
      await w.write(file)
      await w.close()
    },

    // 移动到目标目录:保留原文件名(目标重名加序号),随后删除源文件
    async moveTo(item, dirPath) {
      if (dirPath === item.dir) return
      await this.copyTo(item, dirPath)
      await this.remove(item)
    },

    async remove(item) {
      const dir = await dirOf(item.dir)
      await dir.removeEntry(item.name)
      const url = urlCache.get(item.path)
      if (url) URL.revokeObjectURL(url.url)
      urlCache.delete(item.path)
    },
  }
}
