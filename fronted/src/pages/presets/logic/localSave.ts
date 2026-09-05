// 锦囊「本地」分类目录的底层能力:复用资产页已验证的本地目录基础设施
// (File System Access API + IndexedDB 句柄持久化),再补角色形象所需的 id 方案与单文件取 URL。
import { createLocalAssets, isLocalAssetsSupported, kindOfName, pickAssetDirectory } from '../../assets/logic/localAssets'
import {
  bindDirToCharacterScope,
  detachCharacterScopeFromActiveDirectory,
  listDirBindings,
  loadDirBinding,
  loadDirHandle,
  markDirBindingClaimed,
  markDirBindingHasCharacterData,
  queryDirPermission,
  repairCharacterScopeDirectory,
  requestDirPermission,
  saveDirHandle,
  saveSession as saveAssetSession,
  subscribeDirBindingChange,
  subscribeDirHandleChange,
} from '../../assets/logic/session'
import type { AssetDirBinding } from '../../assets/logic/session'

export { createLocalAssets, isLocalAssetsSupported, kindOfName, pickAssetDirectory }
export {
  bindDirToCharacterScope,
  detachCharacterScopeFromActiveDirectory,
  listDirBindings,
  loadDirBinding,
  loadDirHandle,
  markDirBindingClaimed,
  markDirBindingHasCharacterData,
  queryDirPermission,
  repairCharacterScopeDirectory,
  requestDirPermission,
  saveDirHandle,
  subscribeDirBindingChange,
  subscribeDirHandleChange,
}
export type { AssetDirBinding }
export { saveAssetSession }

// 本地形象用 "local:<相对路径>" 作为资产 id,与服务器资产 id(纯串)区分;
// 服务器工作流读取不到 local: 资产会安全跳过(runner 记日志不崩),故本地形象仅在锦囊内可看。
const LOCAL_PREFIX = 'local:'

export function localAssetId(path: string): string {
  return LOCAL_PREFIX + path
}

export function isLocalAsset(id: string): boolean {
  return id.startsWith(LOCAL_PREFIX)
}

export function localPathOf(id: string): string {
  return id.slice(LOCAL_PREFIX.length)
}

// 按相对路径从本地根目录读出文件。归档角色媒体时需要拿到 File 本体,
// 预览与跨来源复制都复用这一处路径解析,避免两套逻辑对嵌套目录理解不一致。
export async function readLocalFile(root: FileSystemDirectoryHandle, path: string): Promise<File> {
  const segs = path.split('/').filter(Boolean)
  const name = segs.pop()
  if (!name) throw new Error('空路径')
  let dir = root
  for (const seg of segs) dir = await dir.getDirectoryHandle(seg)
  const fh = await dir.getFileHandle(name)
  return fh.getFile()
}

// 按相对路径从本地根目录读出文件,生成预览用 objectURL(调用方负责在替换/卸载时回收)。
export async function readLocalUrl(root: FileSystemDirectoryHandle, path: string): Promise<string> {
  return URL.createObjectURL(await readLocalFile(root, path))
}
