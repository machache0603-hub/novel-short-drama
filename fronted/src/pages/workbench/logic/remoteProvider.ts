// 远程服务器来源:经后端 SSH/SFTP 代理读写用户自有 Linux 服务器上的文件。
// 路径对页面而言仍是「相对根目录」的相对路径,这里负责与远程绝对路径互转。
import {
  remoteList,
  remoteMkdir,
  remoteRead,
  remoteRemove,
  remoteRename,
  remoteSearch,
  remoteWrite,
} from '../../../api/remote'
import { remoteJoin, remoteRel } from '../../../utils/remotePath'
import { isEditableFile, makeSnippets } from './fileProvider'
import type { FileProvider } from './fileProvider'
import type { SearchHit, TreeNode } from './types'

// 目录树是一次性预取的,工作根目录可能被选到 / 这种巨大的目录,
// 必须给递归上界:超过层数或列目录次数就停止下探(更深的内容换个根目录再看)。
const MAX_DEPTH = 4
const MAX_LISTS = 240

export function createRemoteProvider(root: string, serverLabel: string): FileProvider {
  const abs = (rel: string) => remoteJoin(root, rel)

  async function buildTree(dirRel: string, depth: number, budget: { left: number }): Promise<TreeNode[]> {
    const entries = await remoteList(abs(dirRel))
    const dirs: TreeNode[] = []
    const files: TreeNode[] = []
    for (const e of entries) {
      const childRel = dirRel ? `${dirRel}/${e.name}` : e.name
      if (e.isDir) {
        const deeper = depth < MAX_DEPTH && budget.left > 0
        if (deeper) budget.left--
        dirs.push({
          type: 'dir',
          name: e.name,
          path: childRel,
          children: deeper ? await buildTree(childRel, depth + 1, budget) : [],
        })
      } else if (isEditableFile(e.name)) {
        files.push({ type: 'file', name: e.name, path: childRel })
      }
    }
    return [...dirs, ...files]
  }

  return {
    kind: 'remote',
    rootName: serverLabel,

    tree: () => buildTree('', 1, { left: MAX_LISTS }),

    read: async (path) => (await remoteRead(abs(path))).content,

    write: async (path, content) => {
      await remoteWrite(abs(path), content)
    },

    create: async (path, isDir) => {
      if (isDir) await remoteMkdir(abs(path))
      else await remoteWrite(abs(path), '')
    },

    rename: async (from, to) => {
      await remoteRename(abs(from), abs(to))
    },

    remove: async (path) => {
      await remoteRemove(abs(path))
    },

    search: async (query): Promise<SearchHit[]> => {
      const hits = await remoteSearch(root, query)
      return hits.map((h) => ({
        path: remoteRel(root, h.path),
        name: h.name,
        snippets: makeSnippets(h.matches.join('\n'), query),
      }))
    },
  }
}
