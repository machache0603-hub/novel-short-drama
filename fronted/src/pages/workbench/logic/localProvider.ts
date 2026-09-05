// 本地目录来源:基于浏览器 File System Access API,文件只在本机读写,不经过服务器。
// 仅 Chrome / Edge 桌面版支持,使用前需 isFileSystemAccessSupported() 检测。
import { baseName, isEditableFile, makeSnippets, parentDir } from './fileProvider'
import type { FileProvider } from './fileProvider'
import type { SearchHit, TreeNode } from './types'

const SEARCH_MAX_FILES = 300
const SEARCH_MAX_BYTES = 512 * 1024

export function isFileSystemAccessSupported(): boolean {
  return typeof window !== 'undefined' && 'showDirectoryPicker' in window
}

export function pickLocalDirectory(): Promise<FileSystemDirectoryHandle> {
  return window.showDirectoryPicker({ mode: 'readwrite' })
}

export function createLocalProvider(root: FileSystemDirectoryHandle): FileProvider {
  async function dirHandleOf(dirPath: string, create = false): Promise<FileSystemDirectoryHandle> {
    let handle = root
    if (dirPath === '') return handle
    for (const seg of dirPath.split('/')) {
      handle = await handle.getDirectoryHandle(seg, { create })
    }
    return handle
  }

  async function fileHandleOf(path: string, create = false): Promise<FileSystemFileHandle> {
    const dir = await dirHandleOf(parentDir(path), create)
    return dir.getFileHandle(baseName(path), { create })
  }

  async function buildTree(dir: FileSystemDirectoryHandle, prefix: string): Promise<TreeNode[]> {
    const dirs: TreeNode[] = []
    const files: TreeNode[] = []
    for await (const handle of dir.values()) {
      if (handle.name.startsWith('.')) continue
      const path = prefix ? `${prefix}/${handle.name}` : handle.name
      if (handle.kind === 'directory') {
        dirs.push({ type: 'dir', name: handle.name, path, children: await buildTree(handle, path) })
      } else if (isEditableFile(handle.name)) {
        files.push({ type: 'file', name: handle.name, path })
      }
    }
    // 排序统一交给 useWorkbench 的 sortTree(目录在前 + 拼音 + 数字自然序)
    return [...dirs, ...files]
  }

  async function writeToHandle(handle: FileSystemFileHandle, content: string) {
    const writable = await handle.createWritable()
    await writable.write(content)
    await writable.close()
  }

  async function exists(path: string): Promise<boolean> {
    try {
      await fileHandleOf(path)
      return true
    } catch {
      // 不是文件,继续按目录探测
    }
    try {
      await dirHandleOf(path)
      return true
    } catch {
      return false
    }
  }

  // File System Access API 没有通用的移动能力,重命名用「递归拷贝 + 删除」模拟。
  async function copyHandle(
    handle: FileSystemDirectoryHandle | FileSystemFileHandle,
    to: string,
  ): Promise<void> {
    if (handle.kind === 'file') {
      const file = await handle.getFile()
      await writeToHandle(await fileHandleOf(to, true), await file.text())
      return
    }
    await dirHandleOf(to, true)
    for await (const child of handle.values()) {
      await copyHandle(child, `${to}/${child.name}`)
    }
  }

  async function handleOf(path: string): Promise<FileSystemDirectoryHandle | FileSystemFileHandle> {
    const dir = await dirHandleOf(parentDir(path))
    try {
      return await dir.getFileHandle(baseName(path))
    } catch {
      return dir.getDirectoryHandle(baseName(path))
    }
  }

  async function collectFiles(
    dir: FileSystemDirectoryHandle,
    prefix: string,
    acc: { path: string; handle: FileSystemFileHandle }[],
  ) {
    for await (const handle of dir.values()) {
      if (acc.length >= SEARCH_MAX_FILES) return
      if (handle.name.startsWith('.')) continue
      const path = prefix ? `${prefix}/${handle.name}` : handle.name
      if (handle.kind === 'directory') await collectFiles(handle, path, acc)
      else if (isEditableFile(handle.name)) acc.push({ path, handle })
    }
  }

  return {
    kind: 'local',
    rootName: root.name,

    tree: () => buildTree(root, ''),

    read: async (path) => {
      const file = await (await fileHandleOf(path)).getFile()
      return file.text()
    },

    revision: async (path) => {
      const file = await (await fileHandleOf(path)).getFile()
      return `${file.size}:${file.lastModified}`
    },

    write: async (path, content) => {
      await writeToHandle(await fileHandleOf(path), content)
    },

    create: async (path, isDir) => {
      if (await exists(path)) throw new Error('同名文件或目录已存在')
      if (isDir) await dirHandleOf(path, true)
      else await writeToHandle(await fileHandleOf(path, true), '')
    },

    rename: async (from, to) => {
      if (await exists(to)) throw new Error('同名文件或目录已存在')
      await copyHandle(await handleOf(from), to)
      const dir = await dirHandleOf(parentDir(from))
      await dir.removeEntry(baseName(from), { recursive: true })
    },

    remove: async (path) => {
      const dir = await dirHandleOf(parentDir(path))
      await dir.removeEntry(baseName(path), { recursive: true })
    },

    search: async (query) => {
      const acc: { path: string; handle: FileSystemFileHandle }[] = []
      await collectFiles(root, '', acc)
      const hits: SearchHit[] = []
      for (const { path, handle } of acc) {
        const file = await handle.getFile()
        if (file.size > SEARCH_MAX_BYTES) continue
        const snippets = makeSnippets(await file.text(), query)
        if (snippets.length > 0) hits.push({ path, name: baseName(path), snippets })
      }
      return hits
    },
  }
}
