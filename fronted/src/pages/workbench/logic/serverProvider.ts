// 服务器目录来源:通过 src/api/workspace.ts 调用后端接口。
import {
  createEntry,
  deleteEntry,
  fetchFile,
  fetchTree,
  renameEntry,
  saveFile,
  searchFiles,
} from '../../../api/workspace'
import { makeSnippets } from './fileProvider'
import type { FileProvider } from './fileProvider'
import type { SearchHit } from './types'

export const serverProvider: FileProvider = {
  kind: 'server',
  rootName: '服务器工作区',

  tree: () => fetchTree(),

  read: async (path) => (await fetchFile(path)).content,

  write: async (path, content) => {
    await saveFile(path, content)
  },

  create: async (path, isDir) => {
    await createEntry(path, isDir)
  },

  rename: async (from, to) => {
    await renameEntry(from, to)
  },

  remove: async (path) => {
    await deleteEntry(path)
  },

  search: async (query) => {
    const results = await searchFiles(query)
    const hits: SearchHit[] = results.map((r) => ({
      path: r.path,
      name: r.name,
      snippets: r.matches.flatMap((m) => makeSnippets(m.text, query, 1)),
    }))
    return hits.filter((h) => h.snippets.length > 0)
  },
}
