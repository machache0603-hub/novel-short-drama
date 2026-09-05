// 锦囊页主 hook:预设提示词 + 角色卡的状态与全部回调。
import { useEffect, useMemo, useRef, useState } from 'react'
import type {
  ChangeEvent as ReactChangeEvent,
  ClipboardEvent as ReactClipboardEvent,
  DragEvent as ReactDragEvent,
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
} from 'react'
import {
  assetRawUrl,
  createAssetDir,
  deleteAsset,
  fetchAssetTree,
  listAssets,
  moveAsset,
  updateAsset,
  uploadAssets,
} from '../../../api/asset'
import type { ApiAsset, ApiDirNode, AssetKind } from '../../../api/asset'
import {
  copyCharacterCardsToClipboard,
  copyMediaToSystemClipboard,
  copyTextToClipboard,
} from '../../../utils/clipboard'
import {
  claimLegacyCharacterLibrary,
  clearCharacterPosition,
  createCanvasImage,
  createCharacter,
  createCharacterCategory,
  createPrompt,
  deleteCanvasImage,
  deleteCharacter,
  deleteCharacterCategory,
  deletePrompt,
  deleteRelation,
  listCanvasImages,
  listCharacterCategories,
  listCharacters,
  listPrompts,
  listRelations,
  renameCharacterCategory,
  setCanvasImagePosition,
  setCharacterImages,
  setCharacterPosition,
  updateCharacter,
  updatePrompt,
  upsertRelation,
  markPromptUsed,
} from '../../../api/preset'
import { classifyPresetKinds } from '../../../api/workflow'
import type {
  ApiCanvasImage,
  ApiCharacter,
  ApiCharacterImage,
  ApiPrompt,
  ApiRelation,
  CharacterKind,
} from '../../../api/preset'
import type { DirSource, KindTarget, PresetTab, PromptForm, RelationEdit } from './types'
import { KIND_LABELS, KIND_ORDER, toKind } from './types'
import type { LocalAssetProvider } from '../../assets/logic/localAssets'
import type { AssetItem } from '../../assets/logic/types'
import {
  createLocalAssets,
  isLocalAsset,
  isLocalAssetsSupported,
  listDirBindings,
  loadDirBinding,
  markDirBindingClaimed,
  markDirBindingHasCharacterData,
  localAssetId,
  localPathOf,
  pickAssetDirectory,
  queryDirPermission,
  readLocalFile,
  readLocalUrl,
  repairCharacterScopeDirectory,
  saveAssetSession,
  saveDirHandle,
  subscribeDirBindingChange,
  kindOfName,
} from './localSave'
import type { AssetDirBinding } from './localSave'

// 角色形象上传的落盘目录(资产库内);各分类的默认目录见 DEFAULT_KIND_DIRS,可在「分类目录」里改
const CHARACTER_IMG_DIR = '角色形象'
// 画布参考图上传的落盘目录(资产库内)
const CANVAS_REF_DIR = '画布参考图'
const TOAST_MS = 2600

// 与后端 preset/service.go 的提示词限制保持一致。前端按 Unicode 字符计数,
// 避免浏览器 maxLength 按 UTF-16 计算时把 Emoji 等字符算成两个字。
const PROMPT_LIMITS = {
  title: 100,
  category: 24,
  extras: 20,
  extraTitle: 40,
  extraNote: 120,
  extraBody: 4000,
} as const

// 分类 → 保存目标{来源, 目录}:该分类角色的形象上传默认存到这里,便于在资产库按类归档。
// 存 localStorage(每浏览器),不落后端。
const KIND_DIR_KEY = 'preset_kind_dirs'
const CHARACTER_COLLECTION_KEY = 'preset_character_collection'
const CHARACTER_COLLECTION_BAR_KEY = 'preset_character_collection_bar_open'
const ROSTER_VIEW_KEY = 'preset_roster_view'
const ROSTER_POSITION_KEY = 'preset_roster_position'
const ASSET_LIBRARY_POSITION_KEY = 'preset_asset_library_position'
const GRAPH_VIEW_PREFIX = 'preset_graph_view'
const DEFAULT_KIND_DIRS: Record<CharacterKind, KindTarget> = {
  character: { source: 'platform', dir: CHARACTER_IMG_DIR },
  scene: { source: 'platform', dir: '场景形象' },
  prop: { source: 'platform', dir: '道具形象' },
}

type RosterSort = 'updated-desc' | 'updated-asc' | 'name-asc' | 'name-desc' | 'media-desc' | 'media-asc'
type RosterPriority = 'none' | 'missing-image' | 'missing-audio' | 'missing-either'

interface RosterViewSettings {
  sort: RosterSort
  priority: RosterPriority
}

const DEFAULT_ROSTER_VIEW: RosterViewSettings = {
  sort: 'updated-desc',
  priority: 'none',
}

function loadRosterView(): RosterViewSettings {
  try {
    const parsed = JSON.parse(localStorage.getItem(ROSTER_VIEW_KEY) ?? '{}') as Partial<RosterViewSettings>
    const sorts: RosterSort[] = ['updated-desc', 'updated-asc', 'name-asc', 'name-desc', 'media-desc', 'media-asc']
    const priorities: RosterPriority[] = ['none', 'missing-image', 'missing-audio', 'missing-either']
    return {
      sort: parsed.sort && sorts.includes(parsed.sort) ? parsed.sort : DEFAULT_ROSTER_VIEW.sort,
      priority: parsed.priority && priorities.includes(parsed.priority) ? parsed.priority : DEFAULT_ROSTER_VIEW.priority,
    }
  } catch {
    return { ...DEFAULT_ROSTER_VIEW }
  }
}

const rosterNameCollator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' })

interface RosterPosition {
  x: number
  y: number
}

function loadRosterPosition(): RosterPosition {
  try {
    const parsed = JSON.parse(localStorage.getItem(ROSTER_POSITION_KEY) ?? '{}') as Partial<RosterPosition>
    if (Number.isFinite(parsed.x) && Number.isFinite(parsed.y)) {
      return { x: Number(parsed.x), y: Number(parsed.y) }
    }
  } catch {
    // 损坏或不可读时回到名册默认位置。
  }
  return { x: 14, y: 62 }
}

function loadAssetLibraryPosition(): RosterPosition | null {
  try {
    const parsed = JSON.parse(localStorage.getItem(ASSET_LIBRARY_POSITION_KEY) ?? '{}') as Partial<RosterPosition>
    if (Number.isFinite(parsed.x) && Number.isFinite(parsed.y)) {
      return { x: Number(parsed.x), y: Number(parsed.y) }
    }
  } catch {
    // 损坏或不可读时按舞台尺寸重新计算默认左下位置。
  }
  return null
}

// 兼容旧版:旧格式是 { character: "目录", ... } 纯字符串,迁移为 { source:'platform', dir }
function normalizeTarget(raw: unknown, fallback: KindTarget): KindTarget {
  if (typeof raw === 'string') {
    return raw.trim() ? { source: 'platform', dir: raw } : { ...fallback }
  }
  if (raw && typeof raw === 'object') {
    const o = raw as { source?: unknown; dir?: unknown }
    const source: DirSource = o.source === 'local' ? 'local' : 'platform'
    const dir = typeof o.dir === 'string' ? o.dir : fallback.dir
    return { source, dir }
  }
  return { ...fallback }
}

function loadKindDirs(): Record<CharacterKind, KindTarget> {
  try {
    const raw = localStorage.getItem(KIND_DIR_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<Record<CharacterKind, unknown>>
      return {
        character: normalizeTarget(parsed.character, DEFAULT_KIND_DIRS.character),
        scene: normalizeTarget(parsed.scene, DEFAULT_KIND_DIRS.scene),
        prop: normalizeTarget(parsed.prop, DEFAULT_KIND_DIRS.prop),
      }
    }
  } catch {
    // 忽略损坏的本地配置,回落默认
  }
  return {
    character: { ...DEFAULT_KIND_DIRS.character },
    scene: { ...DEFAULT_KIND_DIRS.scene },
    prop: { ...DEFAULT_KIND_DIRS.prop },
  }
}

function loadCharacterCollection(): string {
  try {
    return localStorage.getItem(CHARACTER_COLLECTION_KEY) ?? '*'
  } catch {
    return '*'
  }
}

function loadCharacterCollectionBarOpen(): boolean {
  try {
    return localStorage.getItem(CHARACTER_COLLECTION_BAR_KEY) !== 'false'
  } catch {
    return true
  }
}

interface StoredGraphView {
  x: number
  y: number
  zoom: number
}

function graphViewStorageKey(scope: string, collection: string): string {
  return `${GRAPH_VIEW_PREFIX}:${encodeURIComponent(scope || '__platform__')}:${encodeURIComponent(collection || '__unclassified__')}`
}

function readStoredGraphView(key: string): StoredGraphView | null {
  try {
    const parsed = JSON.parse(localStorage.getItem(key) ?? '{}') as Partial<StoredGraphView>
    if (!Number.isFinite(parsed.x) || !Number.isFinite(parsed.y) || !Number.isFinite(parsed.zoom)) return null
    const zoom = Number(parsed.zoom)
    if (zoom < 0.4 || zoom > 1.6) return null
    return { x: Number(parsed.x), y: Number(parsed.y), zoom }
  } catch {
    return null
  }
}
// 关系图大卡节点的宽度(与 relationGraph.module.css 的 .gNode 一致);
// 高度随主形象比例变化,连线端点经 DOM 实测,不再用高度常量
const GRAPH_NODE_W = 128
const GRAPH_LAYOUT_COLUMN_GAP = 52
const GRAPH_LAYOUT_ROW_STEP = 260
const GRAPH_LAYOUT_GROUP_GAP = 48
const GRAPH_LAYOUT_EDGE_GAP = 60

function errMsg(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message) return `${fallback}:${err.message}`
  return fallback
}

const ASSET_KIND_TEXT: Record<AssetKind, string> = {
  img: '图片',
  audio: '音频',
  video: '视频',
  doc: '文件',
}

function formatAssetSize(size: number): string {
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(size < 10240 ? 1 : 0)} KB`
  if (size < 1024 * 1024 * 1024) return `${(size / 1024 / 1024).toFixed(1)} MB`
  return `${(size / 1024 / 1024 / 1024).toFixed(2)} GB`
}

function textLength(value: string): number {
  return Array.from(value).length
}

function limitText(value: string, max: number): string {
  const chars = Array.from(value)
  return chars.length <= max ? value : chars.slice(0, max).join('')
}

function textCountView(value: string, max: number) {
  const count = textLength(value)
  return {
    count,
    max,
    text: `${count} / ${max}`,
    near: count >= Math.floor(max * 0.9),
    full: count >= max,
  }
}

function unlimitedTextCountView(value: string) {
  const count = textLength(value)
  return { count, text: `${count} 字 · 无上限`, near: false, full: false }
}

// 逗号/顿号分隔的别名串 → 去空去重数组,截断到后端上限(别名 ≤24 字 ×8 条)
function parseAliases(raw: string, name: string): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const piece of raw.split(/[,，、;；\n]/)) {
    const alias = piece.trim().slice(0, 24)
    if (!alias || alias === name || seen.has(alias)) continue
    seen.add(alias)
    out.push(alias)
    if (out.length >= 8) break
  }
  return out
}

function importTermKey(value: string): string {
  return value.trim().toLocaleLowerCase()
}

// 重复项不只看主名:导入项的名字/任一别名命中已有角色的名字/别名,都视为同一角色。
// 主名精确命中优先,避免一条异常别名同时命中多个角色时合并到意外对象。
function findImportDuplicate(items: ApiCharacter[], name: string, aliases: string[]): ApiCharacter | undefined {
  const nameKey = importTermKey(name)
  const exact = items.find((item) => importTermKey(item.name) === nameKey)
  if (exact) return exact
  const incoming = new Set([name, ...aliases].map(importTermKey).filter(Boolean))
  return items.find((item) => [item.name, ...item.aliases].some((term) => incoming.has(importTermKey(term))))
}

// 重复角色保留已有主名,把导入名字与别名补充进别名;遵守后端 8 条、每条 24 字的上限。
function mergeImportAliases(exist: ApiCharacter, name: string, aliases: string[]): string[] {
  const mainKey = importTermKey(exist.name)
  const seen = new Set(exist.aliases.map(importTermKey))
  const out = [...exist.aliases]
  for (const raw of [name, ...aliases]) {
    const alias = raw.trim().slice(0, 24)
    const key = importTermKey(alias)
    if (!key || key === mainKey || seen.has(key)) continue
    seen.add(key)
    out.push(alias)
    if (out.length >= 8) break
  }
  return out
}

const SHAPE_NUMBERS = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十']

const MEDIA_FILE_LABEL: Record<AssetKind, string> = {
  img: '形象',
  audio: '音频',
  video: '视频',
  doc: '资料',
}

const EXT_BY_MIME: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/svg+xml': 'svg',
  'audio/mpeg': 'mp3',
  'audio/wav': 'wav',
  'audio/ogg': 'ogg',
  'audio/mp4': 'm4a',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
}

function isCharacterMediaKind(kind: AssetKind): boolean {
  return kind === 'img' || kind === 'audio' || kind === 'video'
}

function mediaKindOfFile(file: File): AssetKind {
  if (file.type.startsWith('image/')) return 'img'
  if (file.type.startsWith('audio/')) return 'audio'
  if (file.type.startsWith('video/')) return 'video'
  return kindOfName(file.name)
}

function safeFilePart(value: string, fallback: string): string {
  const printable = Array.from(value).filter((char) => char.charCodeAt(0) > 31).join('')
  const cleaned = printable.trim().replace(/[\\/:*?"<>|]/g, '-').replace(/\s+/g, ' ')
  return Array.from(cleaned || fallback).slice(0, 60).join('').replace(/[. ]+$/g, '') || fallback
}

function fileExtension(file: File): string {
  const raw = file.name.includes('.') ? file.name.slice(file.name.lastIndexOf('.') + 1).toLowerCase() : ''
  if (/^[a-z0-9]{1,8}$/.test(raw)) return raw === 'jpeg' ? 'jpg' : raw
  return EXT_BY_MIME[file.type.toLowerCase()] ?? 'bin'
}

// 角色媒体的资产库文件名只由角色资料决定,不再沿用上传端的随机文件名。
// 已命名形象使用「角色名-形象名」;未命名时使用「角色名-形象一/音频一…」。
function canonicalMediaFile(target: ApiCharacter, file: File, index: number, note = ''): File {
  const kind = mediaKindOfFile(file)
  const number = SHAPE_NUMBERS[index + 1] || String(index + 1)
  const roleName = safeFilePart(target.name, '未命名角色')
  const mediaName = safeFilePart(note, `${MEDIA_FILE_LABEL[kind]}${number}`)
  const name = `${roleName}-${mediaName}.${fileExtension(file)}`
  return name === file.name ? file : new File([file], name, { type: file.type || 'application/octet-stream' })
}

function sameCanonicalFileName(actual: string, expected: string): boolean {
  if (actual === expected) return true
  const dot = expected.lastIndexOf('.')
  const stem = dot > 0 ? expected.slice(0, dot) : expected
  const ext = dot > 0 ? expected.slice(dot) : ''
  if (ext && !actual.endsWith(ext)) return false
  const actualStem = ext ? actual.slice(0, -ext.length) : actual
  if (!actualStem.startsWith(`${stem} (`) || !actualStem.endsWith(')')) return false
  return /^\d+$/.test(actualStem.slice(stem.length + 2, -1))
}

function descriptionShapeCount(description: string): number {
  let max = 1
  for (const match of description.matchAll(/形象\s*([一二三四五六七八九十]|\d+)\s*[：:]/g)) {
    const raw = match[1]
    const parsed = Number(raw)
    const index = Number.isFinite(parsed) ? parsed : SHAPE_NUMBERS.indexOf(raw)
    if (index > max) max = index
  }
  return max
}

function nextShapeNumber(description: string): string {
  const next = descriptionShapeCount(description) + 1
  return SHAPE_NUMBERS[next] || String(next)
}

function normalizedDescription(value: string): string {
  return value.trim().replace(/\s+/g, ' ')
}

// 已有描述不覆盖。差异描述以「形象二/三……」追加;重复导入同一描述时不重复追加。
function mergeImportDescription(current: string, incoming: string): string {
  const oldText = current.trim()
  const newText = incoming.trim()
  if (!newText) return current
  if (!oldText) return newText
  const oldNormalized = normalizedDescription(oldText)
  const newNormalized = normalizedDescription(newText)
  if (oldNormalized === newNormalized || oldNormalized.includes(newNormalized)) return current
  const prefix = `${oldText}\n\n形象${nextShapeNumber(oldText)}：`
  return `${prefix}${newText}`
}

// JSON 导入的单条记录(角色 / 场景 / 道具共用同一结构,字段宽容解析)
// kind / type / category 任一存在即用作该条分类,否则用弹层选择的默认分类
interface ImportEntry {
  name?: unknown
  aliases?: unknown
  description?: unknown
  kind?: unknown
  type?: unknown
  category?: unknown
  collection?: unknown
  project?: unknown
}

interface ImportKindWarning {
  model: string
  rows: {
    index: number
    name: string
    intendedKind: CharacterKind
    detectedKind: CharacterKind
    reason: string
  }[]
}

// 资产库目录树摊平成下拉选项,层级用全角空格缩进(与工作流附件选择器同款)
function flattenAssetDirs(nodes: ApiDirNode[], depth: number): { path: string; label: string }[] {
  const out: { path: string; label: string }[] = []
  for (const n of nodes) {
    out.push({ path: n.path, label: `${'　'.repeat(depth)}${n.name}` })
    out.push(...flattenAssetDirs(n.children, depth + 1))
  }
  return out
}

export type PresetsController = ReturnType<typeof usePresets>

export function usePresets(section: PresetTab = 'prompts') {
  const [loading, setLoading] = useState(true)
  const [toast, setToastText] = useState('')
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const [prompts, setPrompts] = useState<ApiPrompt[]>([])
  const [promptCategory, setPromptCategory] = useState('')
  const [promptQ, setPromptQ] = useState('')
  const [promptForm, setPromptForm] = useState<PromptForm | null>(null)
  const [expandedPrompt, setExpandedPrompt] = useState<number | null>(null)

  const [characters, setCharacters] = useState<ApiCharacter[]>([])
  const [characterCollections, setCharacterCollections] = useState<string[]>([])
  const [characterCollection, setCharacterCollection] = useState(loadCharacterCollection)
  const [characterCollectionBarOpen, setCharacterCollectionBarOpen] = useState(loadCharacterCollectionBarOpen)
  const [collectionNewOpen, setCollectionNewOpen] = useState(false)
  const [collectionDraft, setCollectionDraft] = useState('')
  const [collectionRenaming, setCollectionRenaming] = useState(false)
  // characters 的实时镜像:形象整组保存必须基于最新数据,渲染闭包里的 state 在
  // 网络往返期间会过期(连续上传两批时后一批用旧基线覆盖前一批 → 形象丢失)
  const charactersRef = useRef<ApiCharacter[]>([])
  // 资产库本地根目录的稳定作用域；所有新建与分类操作都写入当前作用域。
  const characterLibraryScopeRef = useRef('')
  const characterLibraryLoadSeqRef = useRef(0)
  // 每角色一条形象保存队列:整组 PUT 串行化,并发调用不再互相覆盖
  const imageQueueRef = useRef(new Map<number, Promise<void>>())
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [characterQ, setCharacterQ] = useState('')
  const [rosterView, setRosterView] = useState(loadRosterView)
  const [aliasDraft, setAliasDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [bulkCopyOpen, setBulkCopyOpen] = useState(false)
  const [bulkCopyRunning, setBulkCopyRunning] = useState(false)
  const [bulkCopyKinds, setBulkCopyKinds] = useState<Record<CharacterKind, boolean>>({
    character: true,
    scene: true,
    prop: true,
  })

  // 关系图(角色卡唯一视图):关系列表、称谓编辑弹层、角色编辑弹窗
  const [relations, setRelations] = useState<ApiRelation[]>([])
  const [relEdit, setRelEdit] = useState<RelationEdit | null>(null)
  const [charEditorOpen, setCharEditorOpen] = useState(false) // 角色编辑弹窗(名册/节点双入口)
  const [characterViewId, setCharacterViewId] = useState<number | null>(null)
  const [characterMediaAssetId, setCharacterMediaAssetId] = useState<string | null>(null)
  const [arrangingUnplaced, setArrangingUnplaced] = useState(false)
  const [rosterOpen, setRosterOpen] = useState(true) // 名册悬浮面板展开态
  const rosterPanelElRef = useRef<HTMLElement | null>(null)
  const rosterPositionRef = useRef<RosterPosition>(loadRosterPosition())
  const rosterPanelDragRef = useRef<{
    pointerId: number
    startClientX: number
    startClientY: number
    startX: number
    startY: number
  } | null>(null)
  const assetLibraryPanelElRef = useRef<HTMLElement | null>(null)
  const assetLibraryPositionRef = useRef<RosterPosition | null>(loadAssetLibraryPosition())
  const assetLibraryPanelDragRef = useRef<{
    pointerId: number
    startClientX: number
    startClientY: number
    startX: number
    startY: number
  } | null>(null)
  const [imageHoverPreview, setImageHoverPreview] = useState<{ src: string; name: string } | null>(null)
  const imageHoverPreviewElRef = useRef<HTMLElement | null>(null)
  const imageHoverCursorRef = useRef({ x: 0, y: 0 })
  const graphGeomRafRef = useRef(0)
  // 画布参考图、右键菜单、连线模式、更换主形象弹层
  const [canvasImages, setCanvasImages] = useState<ApiCanvasImage[]>([])
  const [graphMenu, setGraphMenu] = useState<{
    kind: 'canvas' | 'node' | 'refimg' | 'roster' | 'libimg'
    x: number
    y: number
    worldX: number
    worldY: number
    id: number
    assetId?: string // 仅 libimg:资产库图片 id
  } | null>(null)
  // 分类 → 保存目标{来源, 目录}(localStorage 持久化),及其设置弹层开关
  const [kindDirs, setKindDirs] = useState<Record<CharacterKind, KindTarget>>(loadKindDirs)
  const [dirSettingsOpen, setDirSettingsOpen] = useState(false)

  // 本地目录(File System Access):与资产页共用同一个本机根句柄
  const localSupported = isLocalAssetsSupported()
  const localRootRef = useRef<FileSystemDirectoryHandle | null>(null)
  const localProviderRef = useRef<LocalAssetProvider | null>(null)
  const localRootChangeRef = useRef<(binding: AssetDirBinding) => Promise<void>>(async () => {})
  const [localName, setLocalName] = useState('') // 已连接的本机根目录名;'' 表示未连接
  const [localDirs, setLocalDirs] = useState<{ path: string; label: string }[]>([]) // 本机子目录(摊平)
  const localUrlsRef = useRef(new Map<string, string>()) // local: 资产 id → objectURL 缓存
  const [localUrls, setLocalUrls] = useState<Map<string, string>>(new Map())

  function persistKindDirs(next: Record<CharacterKind, KindTarget>) {
    try {
      localStorage.setItem(KIND_DIR_KEY, JSON.stringify(next))
    } catch {
      // 本地存储不可用时仅内存生效,不打断操作
    }
    setKindDirs(next)
  }

  function setKindDirSource(kind: CharacterKind, source: DirSource) {
    persistKindDirs({ ...kindDirs, [kind]: { ...kindDirs[kind], source } })
  }

  function setKindDirPath(kind: CharacterKind, dir: string) {
    persistKindDirs({ ...kindDirs, [kind]: { ...kindDirs[kind], dir } })
  }

  // 分类目录的内嵌目录树浏览:嵌套树(平台/本地)、当前正在浏览的分类行、展开的节点集
  const [assetTree, setAssetTree] = useState<ApiDirNode[]>([])
  const [localTree, setLocalTree] = useState<ApiDirNode[]>([])
  const [dirPickKind, setDirPickKind] = useState<CharacterKind | null>(null)
  const [dirTreeExpanded, setDirTreeExpanded] = useState<Set<string>>(new Set())

  // 打开某分类行的目录树浏览;展开当前目录的各级祖先便于看到选中项
  function beginDirPick(kind: CharacterKind) {
    setDirPickKind((cur) => (cur === kind ? null : kind))
    const cur = kindDirs[kind]?.dir ?? ''
    if (cur) {
      const anc = new Set<string>()
      let acc = ''
      for (const seg of cur.split('/')) {
        acc = acc ? `${acc}/${seg}` : seg
        anc.add(acc)
      }
      setDirTreeExpanded((s) => new Set([...s, ...anc]))
    }
  }

  function toggleDirNode(path: string) {
    setDirTreeExpanded((s) => {
      const n = new Set(s)
      if (n.has(path)) n.delete(path)
      else n.add(path)
      return n
    })
  }

  // 树里点选一个目录 = 设为当前分类行的保存目录
  function pickDirNode(path: string) {
    if (dirPickKind) setKindDirPath(dirPickKind, path)
  }

  // 当前浏览行对应来源的嵌套树
  function dirTreeFor(source: DirSource): ApiDirNode[] {
    return source === 'local' ? localTree : assetTree
  }

  // 某分类的保存目标。空目录是合法值(=根目录),不回落默认——
  // 用户在目录树里显式选「（根目录）」时必须尊重,否则保存位置不对
  function targetForKind(kind: CharacterKind): KindTarget {
    const t = kindDirs[kind] ?? DEFAULT_KIND_DIRS[kind]
    return { source: t.source, dir: t.dir.trim() }
  }

  function openDirSettings() {
    setDirSettingsOpen(true)
  }

  function localApiAsset(item: AssetItem): ApiAsset {
    const id = localAssetId(item.path)
    if (item.url) localUrlsRef.current.set(id, item.url)
    return {
      id,
      name: item.name,
      path: item.path,
      dir: item.dir,
      kind: item.kind,
      mime: item.mime,
      size: item.size,
      tags: [],
      updatedAt: item.updatedAt,
    }
  }

  // 读取当前本地资产根目录，给角色卡悬浮资产库和媒体选择器共用。
  async function listLocalLibraryAssets(dir: string, q: string) {
    const provider = localProviderRef.current
    if (!provider) return []
    const tree = await provider.tree()
    const allDirs = flattenAssetDirs(tree, 0).map((item) => item.path)
    const targets = dir ? [dir] : ['', ...allDirs]
    const groups = await Promise.all(targets.map((path) => provider.list(path)))
    const keyword = q.trim().toLowerCase()
    const items = groups
      .flat()
      .filter((item) => !keyword || item.name.toLowerCase().includes(keyword) || item.path.toLowerCase().includes(keyword))
      .map(localApiAsset)
    setLocalUrls(new Map(localUrlsRef.current))
    return items
  }

  async function refreshLocalAssetPanels() {
    const provider = localProviderRef.current
    if (!provider) return
    const tree = await provider.tree()
    setLocalTree(tree)
    setAssetDirs(flattenAssetDirs(tree, 0))
    const allItems = await listLocalLibraryAssets('', '')
    setLocalAssetItems(allItems)
    const items = libDir || libQ ? await listLocalLibraryAssets(libDir, libQ) : allItems
    setLibItems(items.filter((item) => isCharacterMediaKind(item.kind)))
  }

  // 刷新资产库侧数据:目录树(分类目录树浏览、面板下拉共用)+ 锦囊页资产库悬浮面板列表。
  // 锦囊上传进资产库后立即可见,不用切页面。
  async function refreshAssetPanels() {
    if (localProviderRef.current) {
      await refreshLocalAssetPanels()
      return
    }
    try {
      const tree = await fetchAssetTree()
      setAssetDirs(flattenAssetDirs(tree, 0))
      setAssetTree(tree)
    } catch {
      // 树刷新失败不打断上传流程
    }
    listAssets({ dir: '*', q: '' })
      .then(setAssetItems)
      .catch(() => {})
    listAssets({ dir: libDir || '*', q: libQ })
      .then((items) => setLibItems(items.filter((item) => isCharacterMediaKind(item.kind))))
      .catch(() => {})
  }

  // 确保各分类选定的保存目录真实存在:平台目录立即在资产库创建(不必等首次上传),
  // 本地目录在本机创建;新目录随即出现在资产库目录树里。
  async function ensureKindDirsExist() {
    const known = new Set(assetDirs.map((d) => d.path))
    let platformCreated = false
    let localTouched = false
    for (const kind of KIND_ORDER) {
      const t = kindDirs[kind]
      const dir = t.dir.trim()
      if (!dir) continue
      if (t.source === 'platform') {
        if (!known.has(dir)) {
          try {
            await createAssetDir(dir)
            platformCreated = true
          } catch {
            // 已存在(并发创建)或网络失败:上传时后端 EnsureDir 兜底
          }
        }
      } else if (localProviderRef.current) {
        try {
          await localProviderRef.current.createDir(dir) // 本机 create 幂等
          localTouched = true
        } catch {
          // 授权失效等,上传时再提示
        }
      }
    }
    if (platformCreated) void refreshAssetPanels()
    if (localTouched) void refreshLocalDirs()
  }

  function closeDirSettings() {
    setDirSettingsOpen(false)
    // 关闭即固化:先创建目录，再把全部历史媒体按新设置移动/重命名。
    void (async () => {
      await ensureKindDirsExist()
      await syncAllCharacterMedia(true)
    })()
  }

  // 加载本机子目录列表(供设置弹层 datalist 选择)
  async function refreshLocalDirs() {
    const provider = localProviderRef.current
    if (!provider) return
    try {
      const tree = await provider.tree()
      setLocalDirs(flattenAssetDirs(tree, 0))
      setLocalTree(tree)
    } catch {
      setLocalDirs([])
      setLocalTree([])
    }
  }

  // 把当前角色里所有 local: 媒体解析成 objectURL(需要已连接且有授权),完成后发布缓存触发重渲染
  async function resolveLocalThumbs(list: ApiCharacter[]) {
    const root = localRootRef.current
    if (!root) return { resolved: 0, failed: 0 }
    let changed = false
    let resolved = 0
    let failed = 0
    for (const c of list) {
      for (const im of c.images) {
        if (isLocalAsset(im.assetId) && !localUrlsRef.current.has(im.assetId)) {
          try {
            localUrlsRef.current.set(im.assetId, await readLocalUrl(root, localPathOf(im.assetId)))
            changed = true
            resolved++
          } catch {
            // 文件可能被移动/删除,跳过,缩略图回落字母头像
            failed++
          }
        }
      }
    }
    if (changed) setLocalUrls(new Map(localUrlsRef.current))
    return { resolved, failed }
  }

  function adoptLocalRoot(handle: FileSystemDirectoryHandle) {
    for (const url of localUrlsRef.current.values()) URL.revokeObjectURL(url)
    localUrlsRef.current.clear()
    localRootRef.current = handle
    localProviderRef.current = createLocalAssets(handle)
    setLocalName(handle.name)
    setLocalUrls(new Map())
    void refreshLocalDirs()
  }

  function clearLocalRoot() {
    for (const url of localUrlsRef.current.values()) URL.revokeObjectURL(url)
    localUrlsRef.current.clear()
    localRootRef.current = null
    localProviderRef.current = null
    setLocalName('')
    setLocalDirs([])
    setLocalTree([])
    setAssetDirs([])
    setLibItems([])
    setPickerItems([])
    setLocalAssetItems([])
    setLocalUrls(new Map())
  }

  // 连接本机目录(用户手势触发):选目录 → 存 IndexedDB → 解析现有本地形象
  async function connectLocalDir() {
    if (!localSupported) {
      showToast('当前浏览器不支持本地目录(需 Chrome / Edge 等)')
      return
    }
    try {
      const handle = await pickAssetDirectory()
      const binding = await saveDirHandle(handle)
      saveAssetSession({ source: 'local', dir: '' })
      await localRootChangeRef.current(binding)
    } catch (err) {
      // 用户取消选择时不提示，其他错误不能静默吞掉。
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        showToast(errMsg(err, '切换本地目录失败'))
      }
    }
  }

  // 角色形象缩略图:local: 走 objectURL 状态缓存,服务器资产走 raw 接口。
  function thumbOf(assetId: string): string {
    if (isLocalAsset(assetId)) return localUrls.get(assetId) ?? ''
    return assetRawUrl(assetId)
  }

  function kindOfAssetId(assetId: string): AssetKind {
    if (isLocalAsset(assetId)) return kindOfName(localPathOf(assetId))
    return assetById.get(assetId)?.kind ?? 'img'
  }

  function persistRosterView(next: RosterViewSettings) {
    try {
      localStorage.setItem(ROSTER_VIEW_KEY, JSON.stringify(next))
    } catch {
      // 浏览器禁用本地存储时仅保留当前页面设置。
    }
    setRosterView(next)
  }

  function changeRosterSort(sort: RosterSort) {
    persistRosterView({ ...rosterView, sort })
  }

  function changeRosterPriority(priority: RosterPriority) {
    persistRosterView({ ...rosterView, priority })
  }

  // 右键「新建角色」轻量弹层:不必上传图片,先登记名字/别名/分类
  const [quickNew, setQuickNew] = useState<{ x: number; y: number; name: string; aliases: string; kind: CharacterKind } | null>(null)
  // 资产库图片重命名弹层
  const [renameBox, setRenameBox] = useState<{ assetId: string; name: string } | null>(null)
  const [pendingLinkFrom, setPendingLinkFrom] = useState<number | null>(null)
  const [primaryPickId, setPrimaryPickId] = useState<number | null>(null)
  const refImgEls = useRef(new Map<number, HTMLElement>())
  // 资产库选择器 / 上传的用途:默认给当前角色加形象;右键插入时改为画布实体
  const pickIntentRef = useRef<{ kind: 'char-images' | 'canvas-char' | 'canvas-ref'; x: number; y: number }>({
    kind: 'char-images',
    x: 0,
    y: 0,
  })
  const graphWorldRef = useRef<HTMLDivElement | null>(null)
  const graphWrapRef = useRef<HTMLDivElement | null>(null)
  const graphPanRef = useRef({ x: 0, y: 0 }) // 画布平移(与工作流画布同款交互)
  const graphZoomRef = useRef(1)
  const [graphZoomPct, setGraphZoomPct] = useState(100)
  const graphViewKeyRef = useRef('')
  const graphViewInitializedRef = useRef(false)
  const graphInitialFitRafRef = useRef(0)
  const graphNodeEls = useRef(new Map<number, HTMLDivElement>())
  const graphEdgeEls = useRef(new Map<number, SVGLineElement>())
  const graphChipEls = useRef(new Map<number, HTMLButtonElement>())
  const ghostLinkRef = useRef<SVGLineElement | null>(null)

  // 角色详情左侧的资产库图片栏(拖拽/点击加入形象);多级目录经下拉导航
  const [libOpen, setLibOpen] = useState(true)
  const [libItems, setLibItems] = useState<ApiAsset[]>([])
  const [assetItems, setAssetItems] = useState<ApiAsset[]>([])
  const [localAssetItems, setLocalAssetItems] = useState<ApiAsset[]>([])
  const [libQ, setLibQ] = useState('')
  const [libDir, setLibDir] = useState('') // 空串 = 全部目录
  const [libLoading, setLibLoading] = useState(false)
  const [assetDirs, setAssetDirs] = useState<{ path: string; label: string }[]>([]) // 资产库目录树(摊平)
  const [pickerDir, setPickerDir] = useState('') // 选择弹窗的当前目录

  // 资产库图片选择器
  const [pickerOpen, setPickerOpen] = useState(false)
  const [pickerItems, setPickerItems] = useState<ApiAsset[]>([])
  const [pickerQ, setPickerQ] = useState('')
  const [pickerSel, setPickerSel] = useState<Set<string>>(new Set())
  const [pickerLoading, setPickerLoading] = useState(false)
  // 角色多时，媒体类型与文件名必须 O(1) 查询，不能在每张卡渲染时遍历整个资产库。
  const assetById = useMemo(() => new Map(assetItems.map((asset) => [asset.id, asset])), [assetItems])
  const localAssetById = useMemo(
    () => new Map(localAssetItems.map((asset) => [asset.id, asset])),
    [localAssetItems],
  )

  function showToast(message: string) {
    if (toastTimer.current) clearTimeout(toastTimer.current)
    setToastText(message)
    toastTimer.current = setTimeout(() => setToastText(''), TOAST_MS)
  }

  /* ---------- 站内确认弹层(替代浏览器自带 confirm) ---------- */

  const [confirmBox, setConfirmBox] = useState<{ title: string; body: string } | null>(null)
  const confirmActionRef = useRef<() => void>(() => {})

  function askConfirm(title: string, body: string, action: () => void) {
    confirmActionRef.current = action
    setConfirmBox({ title, body })
  }

  function confirmOk() {
    setConfirmBox(null)
    confirmActionRef.current()
  }

  function confirmCancel() {
    setConfirmBox(null)
  }

  type DirectoryMediaScore = { matched: number; total: number; ratio: number }

  function localMediaPaths(characters: ApiCharacter[]): string[] {
    return Array.from(new Set(
      characters.flatMap((character) => character.images)
        .map((image) => image.assetId)
        .filter(isLocalAsset)
        .map(localPathOf),
    ))
  }

  async function scoreCharacterDirectory(
    handle: FileSystemDirectoryHandle,
    characters: ApiCharacter[],
  ): Promise<DirectoryMediaScore> {
    const paths = localMediaPaths(characters)
    if (paths.length === 0) return { matched: 0, total: 0, ratio: 0 }
    const checks = await Promise.all(paths.map(async (path) => {
      try {
        await readLocalFile(handle, path)
        return true
      } catch {
        return false
      }
    }))
    const matched = checks.filter(Boolean).length
    return { matched, total: paths.length, ratio: matched / paths.length }
  }

  function scoreConfirmsDirectory(score: DirectoryMediaScore): boolean {
    const minimum = score.total === 1 ? 1 : 2
    return score.matched >= minimum && score.ratio >= 0.6
  }

  async function sameLocalDirectory(a: FileSystemDirectoryHandle, b: FileSystemDirectoryHandle): Promise<boolean> {
    try {
      return await a.isSameEntry(b)
    } catch {
      return false
    }
  }

  // 在浏览器已记住的所有资产目录中，找到唯一能匹配这批角色媒体的真正目录。
  async function findKnownCharacterDirectory(
    characters: ApiCharacter[],
    currentHandle: FileSystemDirectoryHandle,
  ): Promise<FileSystemDirectoryHandle | null> {
    const matches: { handle: FileSystemDirectoryHandle; score: DirectoryMediaScore }[] = []
    for (const candidate of await listDirBindings()) {
      if (await sameLocalDirectory(candidate.handle, currentHandle)) continue
      if ((await queryDirPermission(candidate.handle)) !== 'granted') continue
      const score = await scoreCharacterDirectory(candidate.handle, characters)
      if (scoreConfirmsDirectory(score)) matches.push({ handle: candidate.handle, score })
    }
    matches.sort((a, b) => b.score.ratio - a.score.ratio || b.score.matched - a.score.matched)
    const best = matches[0]
    const second = matches[1]
    if (!best || (second && second.score.ratio === best.score.ratio && second.score.matched === best.score.matched)) {
      return null
    }
    return best.handle
  }

  // 旧版曾因 StrictMode / 多页签并发产生空作用域，甚至将有数据作用域绑到另一目录。
  // 现在用角色卡的 local: 相对路径校验真实文件，只在匹配充分且候选唯一时原子纠正。
  async function recoverCharacterLibraryBinding(binding: AssetDirBinding) {
    const currentCharacters = await listCharacters(binding.scopeId)
    if (currentCharacters.length > 0) {
      const currentScore = await scoreCharacterDirectory(binding.handle, currentCharacters)
      if (currentScore.total === 0 || scoreConfirmsDirectory(currentScore)) {
        await markDirBindingHasCharacterData(binding.scopeId).catch(() => {})
        return { binding, characters: currentCharacters, recovered: false, correctedAway: false }
      }
      const correctHandle = await findKnownCharacterDirectory(currentCharacters, binding.handle)
      if (!correctHandle) return { binding, characters: currentCharacters, recovered: false, correctedAway: false }
      const repaired = await repairCharacterScopeDirectory(binding.scopeId, correctHandle)
      if (!repaired) return { binding, characters: currentCharacters, recovered: false, correctedAway: false }
      const activeHasData = await sameLocalDirectory(repaired.activeBinding.handle, repaired.dataBinding.handle)
      return {
        binding: repaired.activeBinding,
        characters: activeHasData ? currentCharacters : [],
        recovered: true,
        correctedAway: !activeHasData,
      }
    }

    const allCharacters = await listCharacters()
    const candidates = new Map<string, ApiCharacter[]>()
    for (const character of allCharacters) {
      if (!character.libraryScope || character.libraryScope === binding.scopeId) continue
      const items = candidates.get(character.libraryScope) ?? []
      items.push(character)
      candidates.set(character.libraryScope, items)
    }

    const matches: { scopeId: string; characters: ApiCharacter[]; matched: number; total: number; ratio: number }[] = []
    for (const [scopeId, characters] of candidates) {
      const score = await scoreCharacterDirectory(binding.handle, characters)
      if (scoreConfirmsDirectory(score)) {
        matches.push({ scopeId, characters, ...score })
      }
    }
    matches.sort((a, b) => b.ratio - a.ratio || b.matched - a.matched || b.total - a.total)
    const best = matches[0]
    const second = matches[1]
    if (!best || (second && second.ratio === best.ratio && second.matched === best.matched)) {
      return { binding, characters: currentCharacters, recovered: false, correctedAway: false }
    }
    const repaired = await repairCharacterScopeDirectory(best.scopeId, binding.handle)
    if (!repaired) return { binding, characters: currentCharacters, recovered: false, correctedAway: false }
    return { binding: repaired.activeBinding, characters: best.characters, recovered: true, correctedAway: false }
  }

  async function activateCharacterLibrary(binding: AssetDirBinding | null, announce: boolean) {
    let activeBinding = binding
    let prefetchedCharacters: ApiCharacter[] | null = null
    let bindingRecovered = false
    let bindingCorrectedAway = false
    let permission: PermissionState = 'prompt'
    if (activeBinding) {
      permission = await queryDirPermission(activeBinding.handle)
      if (permission === 'granted') {
        const recovered = await recoverCharacterLibraryBinding(activeBinding)
        activeBinding = recovered.binding
        prefetchedCharacters = recovered.characters
        bindingRecovered = recovered.recovered
        bindingCorrectedAway = recovered.correctedAway
      }
    }
    const scope = activeBinding?.scopeId ?? ''
    const currentRoot = localRootRef.current
    if (
      activeBinding && !activeBinding.legacyUnscoped && characterLibraryScopeRef.current === scope &&
      currentRoot && await currentRoot.isSameEntry(activeBinding.handle)
    ) {
      // 用户在资产库重新选了同一旧目录时，也要重读媒体；
      // 不能因角色作用域没变就跳过图片/音频缓存恢复。
      await refreshLocalAssetPanels()
      const mediaResult = await resolveLocalThumbs(charactersRef.current)
      if (announce) {
        const detail = mediaResult.failed > 0
          ? `，有 ${mediaResult.failed} 个媒体文件未找到`
          : '，图片和音频已重新加载'
        const recoveredText = bindingCorrectedAway
          ? '，已移除错绑的角色卡'
          : bindingRecovered ? '，已恢复原角色卡绑定' : ''
        showToast(`角色卡已重新连接资产目录「${activeBinding.handle.name}」${recoveredText}${detail}`)
      }
      return
    }

    const sequence = ++characterLibraryLoadSeqRef.current
    persistGraphView()
    // 先切 ref，防止目录切换中的新建操作误写入旧目录。
    characterLibraryScopeRef.current = scope
    charactersRef.current = []
    setCharacters([])
    setCharacterCollections([])
    setRelations([])
    setCanvasImages([])
    setSelectedId(null)
    setCharacterViewId(null)
    setCharacterMediaAssetId(null)
    setRelEdit(null)
    setGraphMenu(null)
    if (activeBinding?.legacyUnscoped) {
      await claimLegacyCharacterLibrary(scope)
      await markDirBindingClaimed(scope)
    }

    const [nextCharacters, nextCollections, nextRelations, nextCanvasImages] = await Promise.all([
      prefetchedCharacters ?? listCharacters(scope),
      listCharacterCategories(scope),
      listRelations(scope),
      listCanvasImages(scope),
    ])
    if (sequence !== characterLibraryLoadSeqRef.current) return

    charactersRef.current = nextCharacters
    setCharacters(nextCharacters)
    const collectionNames = nextCollections.map((item) => item.name)
    setCharacterCollections(collectionNames)
    setRelations(nextRelations)
    setCanvasImages(nextCanvasImages)
    const restoredCollection = characterCollection === '*' || characterCollection === '' || collectionNames.includes(characterCollection)
      ? characterCollection
      : '*'
    if (restoredCollection !== characterCollection) setCharacterCollection(restoredCollection)
    restoreGraphView(restoredCollection)
    const firstCharacter = restoredCollection === '*'
      ? nextCharacters[0]
      : nextCharacters.find((character) => character.collection === restoredCollection)
    setSelectedId(firstCharacter?.id ?? null)
    let mediaFailed = 0
    let needsLocalPermission = false
    if (activeBinding && permission === 'granted') {
      adoptLocalRoot(activeBinding.handle)
      await ensureKindDirsExist()
      await refreshLocalAssetPanels()
      const mediaResult = await resolveLocalThumbs(nextCharacters)
      mediaFailed = mediaResult.failed
    } else {
      clearLocalRoot()
      needsLocalPermission = Boolean(activeBinding)
      if (!activeBinding) await refreshAssetPanels()
    }
    if (announce) {
      const suffix = nextCharacters.length === 0 ? '，当前目录暂无角色卡' : `，已恢复 ${nextCharacters.length} 张角色卡`
      const mediaSuffix = needsLocalPermission
        ? '；需要在资产库重新打开该目录以授权媒体读取'
        : mediaFailed > 0
          ? `；有 ${mediaFailed} 个媒体文件未找到`
          : ''
      const recoveredSuffix = bindingCorrectedAway
        ? '；已将错绑角色卡移回真正包含媒体的目录'
        : bindingRecovered ? '；已自动恢复该目录原来的角色卡绑定' : ''
      showToast(`角色卡已切换到资产目录「${activeBinding?.handle.name ?? '未连接'}」${suffix}${recoveredSuffix}${mediaSuffix}`)
    } else if (bindingCorrectedAway) {
      showToast('已修复角色卡目录串位：当前目录已恢复为空，原数据已绑回匹配媒体的目录')
    } else if (bindingRecovered) {
      showToast(`已恢复当前目录的 ${nextCharacters.length} 张角色卡`)
    } else if (needsLocalPermission) {
      showToast('角色卡已恢复，请在资产库重新打开当前目录，以授权读取图片和音频')
    } else if (mediaFailed > 0) {
      showToast(`已恢复角色卡，但有 ${mediaFailed} 个媒体文件在当前目录中未找到`)
    }
  }

  useEffect(() => {
    let alive = true
    void (async () => {
      try {
        if (section === 'characters') {
          const binding = localSupported ? await loadDirBinding() : null
          await activateCharacterLibrary(binding, false)
        } else {
          const nextPrompts = await listPrompts()
          if (alive) setPrompts(nextPrompts)
        }
      } catch (err) {
        if (alive) showToast(errMsg(err, section === 'characters' ? '读取角色卡失败' : '读取锦囊失败'))
      } finally {
        if (alive) setLoading(false)
      }
    })()
    if (section === 'characters') {
      // 角色卡页面独立加载资产栏与目录树；锦囊提示词页不再承担这些请求。
      listAssets({ dir: '*', q: '' })
        .then((items) => {
          if (alive) setAssetItems(items)
        })
        .catch(() => {})
      fetchAssetTree()
        .then((tree) => {
          if (alive) setAssetTree(tree)
        })
        .catch(() => {})
    }
    return () => {
      alive = false
      persistGraphView()
      cancelAnimationFrame(graphInitialFitRafRef.current)
    }
    // 仅挂载时执行一次;本地目录恢复与数据加载都是首屏一次性动作
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 资产库换目录时，独立角色卡页面立即采用新的共享根句柄；提示词页不加载角色数据。
  useEffect(() => {
    localRootChangeRef.current = async (binding) => {
      if (section !== 'characters') return
      try {
        await activateCharacterLibrary(binding, true)
      } catch (err) {
        showToast(errMsg(err, '切换角色卡目录失败'))
      }
    }
  })
  useEffect(() => subscribeDirBindingChange((binding) => localRootChangeRef.current(binding)), [])

  /* ---------- 提示词 ---------- */

  const categories = (() => {
    const count = new Map<string, number>()
    for (const p of prompts) {
      const key = p.category || '未分类'
      count.set(key, (count.get(key) ?? 0) + 1)
    }
    return [...count.entries()].map(([name, n]) => ({ name, count: n }))
  })()

  const promptViews = prompts
    .filter((p) => !promptCategory || (p.category || '未分类') === promptCategory)
    .filter((p) => {
      const q = promptQ.trim().toLowerCase()
      return !q || p.title.toLowerCase().includes(q) || p.body.toLowerCase().includes(q)
    })
    .map((p) => ({
      ...p,
      categoryText: p.category || '未分类',
      updatedText: p.updatedAt.slice(5, 10),
      expanded: expandedPrompt === p.id,
      extraCount: p.extras.length,
    }))

  function newPrompt() {
    setPromptForm({ id: 0, title: '', category: promptCategory, body: '', extras: [] })
  }

  function editPrompt(id: number) {
    const p = prompts.find((item) => item.id === id)
    if (p)
      setPromptForm({
        id: p.id,
        title: p.title,
        category: p.category,
        body: p.body,
        extras: p.extras.map((e) => ({ ...e })),
      })
  }

  const promptFormCounts = promptForm
    ? {
        title: textCountView(promptForm.title, PROMPT_LIMITS.title),
        category: textCountView(promptForm.category, PROMPT_LIMITS.category),
        body: unlimitedTextCountView(promptForm.body),
        extras: promptForm.extras.map((extra) => ({
          title: textCountView(extra.title, PROMPT_LIMITS.extraTitle),
          note: textCountView(extra.note, PROMPT_LIMITS.extraNote),
          body: textCountView(extra.body, PROMPT_LIMITS.extraBody),
        })),
        extraTotal: `${promptForm.extras.length} / ${PROMPT_LIMITS.extras}`,
        extraFull: promptForm.extras.length >= PROMPT_LIMITS.extras,
      }
    : null

  function onPromptField(field: 'title' | 'category' | 'body', value: string) {
    const next = field === 'body' ? value : limitText(value, PROMPT_LIMITS[field])
    setPromptForm((old) => (old ? { ...old, [field]: next } : old))
  }

  /* ---------- 附加提示词(表单里增删改) ---------- */

  function addPromptExtra() {
    if (!promptForm) return
    if (promptForm.extras.length >= PROMPT_LIMITS.extras) {
      showToast(`附加提示词最多 ${PROMPT_LIMITS.extras} 条`)
      return
    }
    setPromptForm((old) => (old ? { ...old, extras: [...old.extras, { title: '', note: '', body: '' }] } : old))
  }

  function removePromptExtraAt(index: number) {
    setPromptForm((old) => (old ? { ...old, extras: old.extras.filter((_, i) => i !== index) } : old))
  }

  function onPromptExtraField(index: number, field: 'title' | 'note' | 'body', value: string) {
    const max = field === 'title'
      ? PROMPT_LIMITS.extraTitle
      : field === 'note'
        ? PROMPT_LIMITS.extraNote
        : PROMPT_LIMITS.extraBody
    setPromptForm((old) =>
      old
        ? { ...old, extras: old.extras.map((e, i) => (i === index ? { ...e, [field]: limitText(value, max) } : e)) }
        : old,
    )
  }

  function closePromptForm() {
    setPromptForm(null)
  }

  async function savePromptForm() {
    if (!promptForm) return
    if (!promptForm.title.trim()) {
      showToast('请填写提示词标题')
      return
    }
    if (
      textLength(promptForm.title) > PROMPT_LIMITS.title ||
      textLength(promptForm.category) > PROMPT_LIMITS.category ||
      promptForm.extras.length > PROMPT_LIMITS.extras ||
      promptForm.extras.some(
        (extra) =>
          textLength(extra.title) > PROMPT_LIMITS.extraTitle ||
          textLength(extra.note) > PROMPT_LIMITS.extraNote ||
          textLength(extra.body) > PROMPT_LIMITS.extraBody,
      )
    ) {
      showToast('输入内容超过字数限制,请缩短后再保存')
      return
    }
    setBusy(true)
    try {
      const input = {
        title: promptForm.title,
        category: promptForm.category.trim(),
        body: promptForm.body,
        extras: promptForm.extras,
      }
      const saved = promptForm.id ? await updatePrompt(promptForm.id, input) : await createPrompt(input)
      setPrompts((prev) => {
        const rest = prev.filter((p) => p.id !== saved.id)
        return [saved, ...rest]
      })
      setPromptForm(null)
      showToast('提示词已保存')
    } catch (err) {
      showToast(errMsg(err, '保存失败'))
    } finally {
      setBusy(false)
    }
  }

  function removePrompt(id: number) {
    const p = prompts.find((item) => item.id === id)
    if (!p) return
    askConfirm(`删除提示词「${p.title}」?`, '主提示词与全部附加提示词都会删除,不可恢复。', () => {
      void (async () => {
        try {
          await deletePrompt(id)
          setPrompts((prev) => prev.filter((item) => item.id !== id))
          showToast('提示词已删除')
        } catch (err) {
          showToast(errMsg(err, '删除失败'))
        }
      })()
    })
  }

  async function copyPrompt(id: number) {
    const p = prompts.find((item) => item.id === id)
    if (!p) return
    if (!(await copyTextToClipboard(p.body))) {
      showToast('复制失败,请手动选择文本复制')
      return
    }
    showToast(`已复制主提示词「${p.title}」`)
    try {
      const updated = await markPromptUsed(id)
      setPrompts((prev) => prev.map((item) => (item.id === id ? updated : item)))
    } catch {
      // 使用计数失败不打扰用户
    }
  }

  function togglePromptExpand(id: number) {
    setExpandedPrompt((old) => (old === id ? null : id))
  }

  /* ---------- 查看详情弹窗(主提示词 + 各附加提示词,均可独立复制) ---------- */

  const [viewPromptId, setViewPromptId] = useState<number | null>(null)

  function openPromptView(id: number) {
    setViewPromptId(id)
  }

  function closePromptView() {
    setViewPromptId(null)
  }

  const promptDetailView = (() => {
    const p = viewPromptId !== null ? prompts.find((item) => item.id === viewPromptId) : null
    if (!p) return null
    return {
      id: p.id,
      title: p.title,
      categoryText: p.category || '未分类',
      body: p.body,
      extras: p.extras,
      useCount: p.useCount,
      updatedText: p.updatedAt.slice(0, 10),
    }
  })()

  // 复制某条附加提示词的内容;默认的复制按钮只复制主提示词
  async function copyPromptExtraAt(id: number, index: number) {
    const p = prompts.find((item) => item.id === id)
    const extra = p?.extras[index]
    if (!extra?.body) return
    if (!(await copyTextToClipboard(extra.body))) {
      showToast('复制失败,请手动选择文本复制')
      return
    }
    showToast(`已复制附加提示词「${extra.title || `第 ${index + 1} 条`}」`)
  }

  /* ---------- 角色卡 ---------- */

  const allCharacterCollections = useMemo(() => Array.from(
    new Set([...characterCollections, ...characters.map((character) => character.collection).filter(Boolean)]),
  ), [characterCollections, characters])

  function collectionMatches(character: ApiCharacter, collection = characterCollection): boolean {
    return collection === '*' || character.collection === collection
  }

  const charactersInCollection = useMemo(
    () => characters.filter((character) => characterCollection === '*' || character.collection === characterCollection),
    [characterCollection, characters],
  )

  const characterById = useMemo(
    () => new Map(characters.map((character) => [character.id, character])),
    [characters],
  )

  const characterCollectionViews = useMemo(() => {
    const counts = new Map<string, number>()
    for (const character of characters) {
      counts.set(character.collection, (counts.get(character.collection) ?? 0) + 1)
    }
    return [
      { value: '*', label: '全部', count: characters.length, selected: characterCollection === '*' },
      { value: '', label: '未分类', count: counts.get('') ?? 0, selected: characterCollection === '' },
      ...allCharacterCollections.map((collection) => ({
        value: collection,
        label: collection,
        count: counts.get(collection) ?? 0,
        selected: characterCollection === collection,
      })),
    ]
  }, [allCharacterCollections, characterCollection, characters])

  const currentCharacterCollectionView = characterCollectionViews.find((collection) => collection.selected)
    ?? characterCollectionViews[0]

  function toggleCharacterCollectionBar() {
    const nextOpen = !characterCollectionBarOpen
    setCharacterCollectionBarOpen(nextOpen)
    try {
      localStorage.setItem(CHARACTER_COLLECTION_BAR_KEY, String(nextOpen))
    } catch {
      // 浏览器禁用存储时仅保持当前会话状态。
    }
  }

  function activeCollectionForNew(): string {
    return characterCollection === '*' ? '' : characterCollection
  }

  function selectCharacterCollection(collection: string) {
    persistGraphView()
    setCharacterCollection(collection)
    try {
      localStorage.setItem(CHARACTER_COLLECTION_KEY, collection)
    } catch {
      // 浏览器禁用存储时仅保持当前会话状态
    }
    const first = characters.find((character) => collectionMatches(character, collection))
    setSelectedId(first?.id ?? null)
    setCharacterViewId(null)
    setCharacterMediaAssetId(null)
    setCharEditorOpen(false)
    restoreGraphView(collection)
  }

  function openCollectionNew() {
	setCollectionRenaming(false)
    setCollectionDraft('')
    setCollectionNewOpen(true)
  }

  function openCollectionRename() {
    if (characterCollection === '*' || characterCollection === '') return
	setCollectionRenaming(true)
	setCollectionDraft(characterCollection)
	setCollectionNewOpen(true)
  }

  function closeCollectionNew() {
    setCollectionNewOpen(false)
  }

  async function saveCollectionNew() {
    const name = Array.from(collectionDraft.trim()).slice(0, 40).join('')
    if (!name) {
      showToast('请填写作品分类名称')
      return
    }
    if (name === '*' || name === '全部' || name === '未分类') {
      showToast('该分类名称为系统保留名称,请换一个')
      return
    }
    setBusy(true)
    try {
	  if (collectionRenaming) {
		const previous = characterCollection
		const saved = await renameCharacterCategory(characterLibraryScopeRef.current, previous, name)
		setCharacterCollections((items) => items.map((item) => (item === previous ? saved.name : item)))
		setCharacters((items) => items.map((item) => (
		  item.collection === previous ? { ...item, collection: saved.name } : item
		)))
		setCanvasImages((items) => items.map((item) => (
		  item.collection === previous ? { ...item, collection: saved.name } : item
		)))
		setCollectionNewOpen(false)
		selectCharacterCollection(saved.name)
		setSelectedId(characters.find((item) => item.collection === previous)?.id ?? null)
		showToast(`分类已重命名为「${saved.name}」`)
		return
	  }
      const saved = await createCharacterCategory(characterLibraryScopeRef.current, name)
      setCharacterCollections((items) => (items.includes(saved.name) ? items : [...items, saved.name]))
      setCollectionNewOpen(false)
      selectCharacterCollection(saved.name)
      showToast(`已进入角色卡分类「${saved.name}」`)
    } catch (err) {
      showToast(errMsg(err, '新建分类失败'))
    } finally {
      setBusy(false)
    }
  }

  function removeCurrentCollection() {
	if (characterCollection === '*' || characterCollection === '') return
	const name = characterCollection
	askConfirm(`删除作品分类「${name}」?`, '角色卡与参考图不会删除,将统一移到“未分类”。', () => {
	  void (async () => {
		try {
		  await deleteCharacterCategory(characterLibraryScopeRef.current, name)
		  setCharacterCollections((items) => items.filter((item) => item !== name))
		  setCharacters((items) => items.map((item) => (
			item.collection === name ? { ...item, collection: '' } : item
		  )))
		  setCanvasImages((items) => items.map((item) => (
			item.collection === name ? { ...item, collection: '' } : item
		  )))
		  selectCharacterCollection('')
		  setSelectedId(characters.find((item) => item.collection === name)?.id ?? null)
		  showToast(`分类「${name}」已删除,内容已移到未分类`)
		} catch (err) {
		  showToast(errMsg(err, '删除分类失败'))
		}
	  })()
	})
  }

  const current = selectedId === null ? null : (characterById.get(selectedId) ?? null)

  const rosterViews = useMemo(() => {
    const q = characterQ.trim().toLowerCase()
    const mediaKind = (assetId: string): AssetKind => (
      isLocalAsset(assetId)
        ? kindOfName(localPathOf(assetId))
        : (assetById.get(assetId)?.kind ?? 'img')
    )
    const mediaThumb = (assetId: string) => (
      isLocalAsset(assetId) ? (localUrls.get(assetId) ?? '') : assetRawUrl(assetId)
    )
    return charactersInCollection
      .filter((character) => (
        !q || character.name.toLowerCase().includes(q)
        || character.aliases.some((alias) => alias.toLowerCase().includes(q))
      ))
      .map((character) => {
        let imageCount = 0
        let audioCount = 0
        let primaryImage: ApiCharacterImage | undefined
        let firstImage: ApiCharacterImage | undefined
        for (const media of character.images) {
          const kind = mediaKind(media.assetId)
          if (kind === 'img') {
            imageCount++
            firstImage ??= media
            if (media.isPrimary) primaryImage = media
          } else if (kind === 'audio') {
            audioCount++
          }
        }
        const thumbImage = primaryImage ?? firstImage
        const requiredShapeCount = descriptionShapeCount(character.description)
        const missingShapeCount = Math.max(0, requiredShapeCount - imageCount)
        const missingShape = requiredShapeCount > 1 && missingShapeCount > 0
        return {
          id: character.id,
          name: character.name,
          kind: character.kind,
          initial: character.name.slice(0, 1) || '角',
          aliasText: character.aliases.length ? character.aliases.join(' · ') : '暂无别名',
          imageCount,
          audioCount,
          mediaCount: character.images.length,
          missingImage: imageCount === 0,
          missingAudio: audioCount === 0,
          missingShape,
          missingShapeCount,
          requiredShapeCount,
          updatedAt: character.updatedAt,
          thumb: thumbImage ? mediaThumb(thumbImage.assetId) : '',
          selected: character.id === selectedId,
          onCanvas: character.relX != null && character.relY != null,
        }
      })
      .sort((a, b) => {
        const missingRank = (item: typeof a) => {
          if (rosterView.priority === 'missing-image') return item.missingImage || item.missingShape ? 0 : 1
          if (rosterView.priority === 'missing-audio') return item.missingAudio ? 0 : 1
          if (rosterView.priority === 'missing-either') return item.missingImage || item.missingShape || item.missingAudio ? 0 : 1
          return 0
        }
        const priority = missingRank(a) - missingRank(b)
        if (priority !== 0) return priority
        if (rosterView.sort === 'name-asc') return rosterNameCollator.compare(a.name, b.name)
        if (rosterView.sort === 'name-desc') return rosterNameCollator.compare(b.name, a.name)
        if (rosterView.sort === 'media-desc') return b.mediaCount - a.mediaCount || rosterNameCollator.compare(a.name, b.name)
        if (rosterView.sort === 'media-asc') return a.mediaCount - b.mediaCount || rosterNameCollator.compare(a.name, b.name)
        if (rosterView.sort === 'updated-asc') return a.updatedAt.localeCompare(b.updatedAt) || a.id - b.id
        return b.updatedAt.localeCompare(a.updatedAt) || b.id - a.id
      })
  }, [assetById, characterQ, charactersInCollection, localUrls, rosterView, selectedId])

  // 名册固定按人物 / 场景 / 道具三列展示,空分类也保留列位,避免内容增减时布局跳动。
  // 用 toKind 兜底:后端未返回 kind(旧接口/未跑迁移)或值异常时归入「人物」,
  // 避免角色因分类不匹配而从名册整体消失。
  const rosterGroups = useMemo(() => KIND_ORDER.map((kind) => ({
    kind,
    label: KIND_LABELS[kind],
    items: rosterViews.filter((view) => toKind(view.kind, 'character') === kind),
  })), [rosterViews])

  const bulkCopyCounts = useMemo(() => {
    const counts: Record<CharacterKind, number> = { character: 0, scene: 0, prop: 0 }
    for (const character of charactersInCollection) counts[toKind(character.kind, 'character')]++
    return counts
  }, [charactersInCollection])
  const bulkCopyTotal = KIND_ORDER.reduce(
    (total, kind) => total + (bulkCopyKinds[kind] ? bulkCopyCounts[kind] : 0),
    0,
  )

  function openBulkCopy() {
    setBulkCopyKinds({ character: true, scene: true, prop: true })
    setBulkCopyOpen(true)
  }

  function closeBulkCopy() {
    if (!bulkCopyRunning) setBulkCopyOpen(false)
  }

  function toggleBulkCopyKind(kind: CharacterKind) {
    setBulkCopyKinds((currentKinds) => ({ ...currentKinds, [kind]: !currentKinds[kind] }))
  }

  async function copySelectedCharacterCards() {
    const selectedKinds = new Set(KIND_ORDER.filter((kind) => bulkCopyKinds[kind]))
    const selectedCharacters = charactersInCollection.filter((character) => (
      selectedKinds.has(toKind(character.kind, 'character'))
    ))
    if (selectedCharacters.length === 0) {
      showToast('所选分类下没有可复制的资料')
      return
    }
    setBulkCopyRunning(true)
    try {
      const cards = selectedCharacters.map((character) => {
        const relationTexts = relations.flatMap((relation) => {
          if (relation.aId !== character.id && relation.bId !== character.id) return []
          const selfIsA = relation.aId === character.id
          const other = characterById.get(selfIsA ? relation.bId : relation.aId)
          if (!other) return []
          const selfLabel = selfIsA ? relation.labelAb : relation.labelBa
          const otherLabel = selfIsA ? relation.labelBa : relation.labelAb
          const parts = [
            selfLabel ? `${character.name}是${other.name}的「${selfLabel}」` : '',
            otherLabel ? `${other.name}是${character.name}的「${otherLabel}」` : '',
          ].filter(Boolean)
          return [parts.join('；') || `与${other.name}的称谓尚未填写`]
        })
        return {
          kindLabel: KIND_LABELS[toKind(character.kind, 'character')],
          name: character.name,
          aliases: character.aliases,
          description: character.description,
          relations: relationTexts,
          media: character.images.map((image) => {
            const local = isLocalAsset(image.assetId)
            const localPath = local ? localPathOf(image.assetId) : ''
            const meta = local ? localAssetById.get(image.assetId) : assetById.get(image.assetId)
            return {
              // 始终使用资产本身的文件名；角色卡备注只作为备注，不参与复制命名。
              name: meta?.name || localPath.split('/').pop() || image.assetId,
              kind: local ? kindOfName(localPath) : (meta?.kind ?? 'img'),
              url: thumbOf(image.assetId),
              note: image.note,
              isPrimary: image.isPrimary,
            }
          }),
        }
      })
      const result = await copyCharacterCardsToClipboard(cards)
      if (!result.ok) {
        showToast('批量复制失败，请使用 localhost 或 HTTPS 访问后重试')
        return
      }
      setBulkCopyOpen(false)
      if (!result.rich && cards.some((card) => card.media.some((media) => media.kind === 'img'))) {
        showToast(`已复制 ${cards.length} 项文字资料；当前浏览器未允许批量图片剪贴板`)
      } else if (result.failedImageCount > 0) {
        showToast(`已复制 ${cards.length} 项资料和 ${result.imageCount} 张图片，${result.failedImageCount} 张读取失败`)
      } else {
        showToast(`已复制 ${cards.length} 项资料和 ${result.imageCount} 张图片，图片名称保持不变`)
      }
    } catch (err) {
      showToast(errMsg(err, '批量复制失败'))
    } finally {
      setBulkCopyRunning(false)
    }
  }

  const detailView = current
    ? {
        id: current.id,
        name: current.name,
        kind: current.kind,
        collection: current.collection,
        initial: current.name.slice(0, 1) || '角',
        aliases: current.aliases,
        description: current.description,
        updatedText: current.updatedAt.slice(0, 10),
        images: current.images.map((im) => ({
          assetId: im.assetId,
          note: im.note,
          isPrimary: im.isPrimary,
          thumb: thumbOf(im.assetId),
          kind: kindOfAssetId(im.assetId),
        })),
      }
    : null

  function characterMediaViewOf(
    im: ApiCharacterImage,
    index: number,
    characterName: string,
    siblings: ApiCharacterImage[],
  ) {
    const local = isLocalAsset(im.assetId)
    const meta = local ? localAssetById.get(im.assetId) : assetById.get(im.assetId)
    const localPath = local ? localPathOf(im.assetId) : ''
    const assetName = meta?.name || localPath.split('/').pop() || im.assetId
    const kind = local ? kindOfName(localPath) : (meta?.kind ?? 'img')
    const kindIndex = siblings.slice(0, index).filter((media) => kindOfAssetId(media.assetId) === kind).length
    const shapeNumber = SHAPE_NUMBERS[kindIndex + 1] || String(kindIndex + 1)
    const name = im.note.trim() || `${characterName} · ${MEDIA_FILE_LABEL[kind]}${shapeNumber}`
    return {
      assetId: im.assetId,
      name,
      assetName,
      note: im.note,
      isPrimary: im.isPrimary,
      url: thumbOf(im.assetId),
      kind,
      kindText: ASSET_KIND_TEXT[kind],
      mime: meta?.mime || (kind === 'img' ? 'image/*' : '未知'),
      sizeText: meta ? formatAssetSize(meta.size) : '未知',
      dirText: local ? (localPath.includes('/') ? localPath.slice(0, localPath.lastIndexOf('/')) : '根目录') : (meta?.dir || '根目录'),
      tags: meta?.tags ?? [],
      updatedText: meta?.updatedAt ? meta.updatedAt.slice(0, 10) : '未知',
      source: local ? 'local' as const : 'server' as const,
      sourceText: local ? '本机目录' : '平台资产库',
      copyLabel: kind === 'img' ? '复制图片' : `复制${ASSET_KIND_TEXT[kind]}`,
    }
  }

  const viewedCharacter = characterViewId !== null ? (characterById.get(characterViewId) ?? null) : null
  const characterView = viewedCharacter
    ? {
        id: viewedCharacter.id,
        name: viewedCharacter.name,
        initial: viewedCharacter.name.slice(0, 1) || '角',
        kindLabel: KIND_LABELS[toKind(viewedCharacter.kind, 'character')],
        collectionText: viewedCharacter.collection || '未分类',
        aliases: viewedCharacter.aliases,
        description: viewedCharacter.description,
        updatedText: viewedCharacter.updatedAt.slice(0, 10),
        images: viewedCharacter.images.map((image, index) => (
          characterMediaViewOf(image, index, viewedCharacter.name, viewedCharacter.images)
        )),
        relations: relations.flatMap((relation) => {
          if (relation.aId !== viewedCharacter.id && relation.bId !== viewedCharacter.id) return []
          const selfIsA = relation.aId === viewedCharacter.id
          const otherId = selfIsA ? relation.bId : relation.aId
          const other = characterById.get(otherId)
          if (!other || other.collection !== viewedCharacter.collection) return []
          const selfLabel = selfIsA ? relation.labelAb : relation.labelBa
          const otherLabel = selfIsA ? relation.labelBa : relation.labelAb
          const lines = [
            selfLabel ? `${viewedCharacter.name}是${other.name}的「${selfLabel}」` : '',
            otherLabel ? `${other.name}是${viewedCharacter.name}的「${otherLabel}」` : '',
          ].filter(Boolean)
          return [{ id: relation.id, otherName: other.name, text: lines.join('；') || `与${other.name}的称谓尚未填写` }]
        }),
      }
    : null

  const characterMediaView = characterMediaAssetId
    ? characterView?.images.find((media) => media.assetId === characterMediaAssetId) ?? null
    : null

  function openCharacterView(id: number) {
    setSelectedId(id)
    setCharEditorOpen(false)
    setCharacterMediaAssetId(null)
    setCharacterViewId(id)
    // 查看角色时也同步真实资产名称,保证随后进入资产库看到的是角色卡里的名字。
    void syncCharacterMediaFor(id, false)
  }

  function closeCharacterView() {
    setCharacterMediaAssetId(null)
    setCharacterViewId(null)
  }

  function openCharacterMedia(assetId: string) {
    setCharacterMediaAssetId(assetId)
  }

  function closeCharacterMedia() {
    setCharacterMediaAssetId(null)
  }

  async function copyCharacterData() {
    if (!characterView) return
    const lines = [
      `【${characterView.kindLabel}】${characterView.name}`,
      `别名：${characterView.aliases.join('、') || '无'}`,
      `描述：${characterView.description || '无'}`,
    ]
    if (characterView.relations.length > 0) {
      lines.push('人物关系：', ...characterView.relations.map((relation) => `- ${relation.text}`))
    }
    if (characterView.images.length > 0) {
      lines.push(
        '媒体资料：',
        ...characterView.images.map((media) => `- ${media.isPrimary ? '★ ' : ''}${media.name} [${media.assetId}]`),
      )
    }
    showToast(await copyTextToClipboard(lines.join('\n')) ? `已复制「${characterView.name}」的角色资料` : '复制角色资料失败')
  }

  async function copyCharacterMediaItem(media: NonNullable<typeof characterMediaView>) {
    if (!media.url) return
    if (await copyMediaToSystemClipboard(media.url, media.mime)) {
      showToast(`${media.kindText}已复制到系统剪贴板`)
      return
    }
    const fallback = media.source === 'local'
      ? media.assetId
      : new URL(media.url, window.location.href).href
    const copied = await copyTextToClipboard(fallback)
    showToast(
      copied
        ? `浏览器不支持直接复制${media.kindText},已复制${media.source === 'local' ? '本地素材标识' : '媒体地址'}`
        : `复制${media.kindText}失败,请使用 localhost 或 HTTPS 访问`,
    )
  }

  async function copyCharacterMedia() {
    if (characterMediaView) await copyCharacterMediaItem(characterMediaView)
  }

  async function copyCharacterMediaById(assetId: string) {
    let media = characterView?.images.find((item) => item.assetId === assetId)
    if (!media && current) {
      const index = current.images.findIndex((item) => item.assetId === assetId)
      if (index >= 0) media = characterMediaViewOf(current.images[index], index, current.name, current.images)
    }
    if (media) await copyCharacterMediaItem(media)
  }

  async function copyCharacterMediaAddress() {
    if (!characterMediaView) return
    const text = characterMediaView.source === 'local'
      ? characterMediaView.assetId
      : new URL(characterMediaView.url, window.location.href).href
    showToast(await copyTextToClipboard(text) ? `已复制${characterMediaView.source === 'local' ? '本地素材标识' : '媒体地址'}` : '复制地址失败')
  }

  function applyCharacter(saved: ApiCharacter) {
    // 同步写 ref:形象保存队列里的下一个任务立即能读到本次结果,不等 React 重渲染
    charactersRef.current = charactersRef.current.map((c) => (c.id === saved.id ? saved : c))
    setCharacters((prev) => prev.map((c) => (c.id === saved.id ? saved : c)))
  }

  async function newCharacter() {
    setBusy(true)
    try {
      // 起一个不冲突的默认名,创建后直接选中改名
      const base = '新角色'
      const collection = activeCollectionForNew()
      let name = base
      for (let i = 2; characters.some((c) => c.name === name); i++) name = `${base}${i}`
      const created = await createCharacter(characterLibraryScopeRef.current, { name, aliases: [], description: '', kind: 'character', collection })
      void markDirBindingHasCharacterData(characterLibraryScopeRef.current).catch(() => {})
      setCharacters((prev) => [...prev, created])
      setSelectedId(created.id)
      setCharEditorOpen(true) // 直接进编辑弹窗改名补形象
      showToast('已创建角色,先改个名字吧')
    } catch (err) {
      showToast(errMsg(err, '创建角色失败'))
    } finally {
      setBusy(false)
    }
  }

  async function commitCharacter(input: {
    name?: string
    aliases?: string[]
    description?: string
    kind?: CharacterKind
    collection?: string
  }) {
    if (!current) return
    const next = {
      name: input.name ?? current.name,
      aliases: input.aliases ?? current.aliases,
      description: input.description ?? current.description,
      collection: input.collection ?? current.collection,
    }
    if (!next.name.trim()) {
      showToast('角色名字不能为空')
      return undefined
    }
    const kindChanged = input.kind !== undefined && input.kind !== current.kind
    const collectionChanged = next.collection !== current.collection
    if (
      next.name === current.name &&
      next.description === current.description &&
      JSON.stringify(next.aliases) === JSON.stringify(current.aliases) &&
      !kindChanged &&
      !collectionChanged
    ) {
      return undefined
    }
    try {
      // kind 省略表示不改分类(后端保留原值);仅在切换分类时带上
      const saved = await updateCharacter(current.id, kindChanged ? { ...next, kind: input.kind } : next)
      applyCharacter(saved)
      if (collectionChanged && !collectionMatches(saved)) selectCharacterCollection(saved.collection)
      showToast('已保存')
      return saved
    } catch (err) {
      showToast(errMsg(err, '保存失败'))
      return undefined
    }
  }

  function commitName(name: string) {
    void commitCharacter({ name: name.trim() }).then((saved) => {
      if (saved) void syncCharacterMediaFor(saved.id, true)
    })
  }

  function changeCharacterKind(kind: CharacterKind) {
    void commitCharacter({ kind }).then((saved) => {
      if (saved) void syncCharacterMediaFor(saved.id, true)
    })
  }

  function changeCharacterCollection(collection: string) {
    void commitCharacter({ collection })
  }

  function commitDescription(description: string) {
    void commitCharacter({ description })
  }

  function addAlias() {
    const alias = aliasDraft.trim()
    setAliasDraft('')
    if (!alias || !current || current.aliases.includes(alias) || alias === current.name) return
    void commitCharacter({ aliases: [...current.aliases, alias] })
  }

  function removeAlias(alias: string) {
    if (!current) return
    void commitCharacter({ aliases: current.aliases.filter((a) => a !== alias) })
  }

  // 真正执行删除(编辑弹窗按钮与画布右键共用);确认统一走站内弹层
  async function doDeleteCharacter(id: number) {
    setBusy(true)
    try {
      await deleteCharacter(id)
      setCharacters((prev) => {
        const rest = prev.filter((c) => c.id !== id)
        setSelectedId((old) => (old === id ? (rest[0]?.id ?? null) : old))
        return rest
      })
      // 后端级联删除了 TA 的关系,本地同步清掉;编辑弹窗随之关闭
      setRelations((prev) => prev.filter((r) => r.aId !== id && r.bId !== id))
      setCharEditorOpen(false)
      setCharacterViewId(null)
      setCharacterMediaAssetId(null)
      showToast('角色已删除')
    } catch (err) {
      showToast(errMsg(err, '删除失败'))
    } finally {
      setBusy(false)
    }
  }

  function askDeleteCharacter(id: number) {
    const c = characters.find((x) => x.id === id)
    if (!c) return
    const kindLabel = KIND_LABELS[toKind(c.kind, 'character')]
    askConfirm(`删除${kindLabel}「${c.name}」?`, `相关关系与工作流里的 @ 引用都会失效,不可恢复。`, () => {
      void doDeleteCharacter(id)
    })
  }

  function removeCharacter() {
    if (current) askDeleteCharacter(current.id)
  }

  /* ---------- 关系图(画布 + 连线 + 双向称谓) ---------- */

  const { graphNodes, graphEdgeViews } = useMemo(() => {
    const visibleCharacterIds = new Set(charactersInCollection.map((character) => character.id))
    const relCountById = new Map<number, number>()
    for (const relation of relations) {
      if (!visibleCharacterIds.has(relation.aId) || !visibleCharacterIds.has(relation.bId)) continue
      relCountById.set(relation.aId, (relCountById.get(relation.aId) ?? 0) + 1)
      relCountById.set(relation.bId, (relCountById.get(relation.bId) ?? 0) + 1)
    }
    const mediaKind = (assetId: string): AssetKind => (
      isLocalAsset(assetId)
        ? kindOfName(localPathOf(assetId))
        : (assetById.get(assetId)?.kind ?? 'img')
    )
    const mediaThumb = (assetId: string) => (
      isLocalAsset(assetId) ? (localUrls.get(assetId) ?? '') : assetRawUrl(assetId)
    )
    const nodes = charactersInCollection
      .filter((character) => character.relX != null && character.relY != null)
      .map((character) => {
        let imageCount = 0
        let primaryImage: ApiCharacterImage | undefined
        let firstImage: ApiCharacterImage | undefined
        for (const media of character.images) {
          if (mediaKind(media.assetId) !== 'img') continue
          imageCount++
          firstImage ??= media
          if (media.isPrimary) primaryImage = media
        }
        const thumbImage = primaryImage ?? firstImage
        return {
          id: character.id,
          name: character.name,
          initial: character.name.slice(0, 1) || '角',
          aliasText: character.aliases.length ? character.aliases.join(' · ') : '',
          thumb: thumbImage ? mediaThumb(thumbImage.assetId) : '',
          imageCount,
          relationCount: relCountById.get(character.id) ?? 0,
          x: character.relX as number,
          y: character.relY as number,
        }
      })
    const graphOnCanvas = new Set(nodes.map((node) => node.id))
    const edges = relations
      .filter((relation) => graphOnCanvas.has(relation.aId) && graphOnCanvas.has(relation.bId))
      .map((relation) => ({
        id: relation.id,
        labelText: relation.labelAb || relation.labelBa
          ? `${relation.labelAb || '—'} ⇄ ${relation.labelBa || '—'}`
          : '设置称谓…',
      }))
    return { graphNodes: nodes, graphEdgeViews: edges }
  }, [assetById, charactersInCollection, localUrls, relations])

  // 节点几何中心(世界坐标):大卡高度随图片比例变化,必须从 DOM 实测
  function graphNodeCenter(id: number): { x: number; y: number } | null {
    const el = graphNodeEls.current.get(id)
    if (!el) return null
    return { x: el.offsetLeft + el.offsetWidth / 2, y: el.offsetTop + el.offsetHeight / 2 }
  }

  // 按实测几何同步全部连线与称谓标签位置(节点增删、图片加载、拖动时调用)
  function syncGraphGeometry() {
    for (const r of relations) {
      const line = graphEdgeEls.current.get(r.id)
      const chip = graphChipEls.current.get(r.id)
      if (!line && !chip) continue
      const a = graphNodeCenter(r.aId)
      const b = graphNodeCenter(r.bId)
      if (!a || !b) continue
      if (line) {
        line.setAttribute('x1', String(a.x))
        line.setAttribute('y1', String(a.y))
        line.setAttribute('x2', String(b.x))
        line.setAttribute('y2', String(b.y))
      }
      if (chip) {
        chip.style.left = `${(a.x + b.x) / 2}px`
        chip.style.top = `${(a.y + b.y) / 2}px`
      }
    }
  }

  function scheduleGraphGeometry() {
    cancelAnimationFrame(graphGeomRafRef.current)
    graphGeomRafRef.current = requestAnimationFrame(syncGraphGeometry)
  }

  // 节点图片加载完成后高度才确定,补一次几何同步
  function onNodeImgLoad() {
    scheduleGraphGeometry()
  }

  // 称谓编辑弹层的展示数据(带双方名字)
  const relEditView = relEdit
    ? {
        aName: characters.find((c) => c.id === relEdit.aId)?.name ?? '?',
        bName: characters.find((c) => c.id === relEdit.bId)?.name ?? '?',
        labelAb: relEdit.labelAb,
        labelBa: relEdit.labelBa,
        isNew: relEdit.id === null,
      }
    : null

  function currentGraphViewKey(collection = characterCollection): string {
    return graphViewStorageKey(characterLibraryScopeRef.current, collection)
  }

  function persistGraphView() {
    const key = graphViewKeyRef.current
    if (!key) return
    try {
      localStorage.setItem(key, JSON.stringify({
        x: graphPanRef.current.x,
        y: graphPanRef.current.y,
        zoom: graphZoomRef.current,
      } satisfies StoredGraphView))
    } catch {
      // 本地存储不可用时画布位置仅在本次挂载期间保留。
    }
  }

  function scheduleInitialGraphFocus() {
    if (graphViewInitializedRef.current) return
    cancelAnimationFrame(graphInitialFitRafRef.current)
    graphInitialFitRafRef.current = requestAnimationFrame(() => {
      if (graphViewInitializedRef.current) return
      const hasContent = graphNodeEls.current.size > 0 || refImgEls.current.size > 0
      if (!hasContent || !graphWrapRef.current) return
      graphViewInitializedRef.current = true
      graphFitAll()
    })
  }

  // 每个资产目录、作品分类分别保存画布视角；没有历史视角时等待节点挂载后居中内容。
  function restoreGraphView(collection = characterCollection) {
    cancelAnimationFrame(graphInitialFitRafRef.current)
    const key = currentGraphViewKey(collection)
    graphViewKeyRef.current = key
    const saved = readStoredGraphView(key)
    if (saved) {
      graphPanRef.current = { x: saved.x, y: saved.y }
      graphZoomRef.current = saved.zoom
      graphViewInitializedRef.current = true
    } else {
      graphPanRef.current = { x: 0, y: 0 }
      graphZoomRef.current = 1
      graphViewInitializedRef.current = false
    }
    applyGraphView()
    setGraphZoomPct(Math.round(graphZoomRef.current * 100))
    scheduleInitialGraphFocus()
  }

  function setGraphWorldEl(el: HTMLDivElement | null) {
    graphWorldRef.current = el
    if (el) applyGraphView()
  }

  /* ---- 画布平移与缩放(交互与分镜工作流画布一致) ---- */

  function applyGraphView() {
    const world = graphWorldRef.current
    if (world) {
      world.style.transform = `translate(${graphPanRef.current.x}px, ${graphPanRef.current.y}px) scale(${graphZoomRef.current})`
    }
    // 网格画在 wrap 背景上,随平移缩放同步,画布因此可向任意方向无限延伸
    const wrap = graphWrapRef.current
    if (wrap) {
      const z = graphZoomRef.current
      wrap.style.backgroundPosition = `${graphPanRef.current.x}px ${graphPanRef.current.y}px`
      wrap.style.backgroundSize = `${22 * z}px ${22 * z}px`
    }
  }

  // 定位全部:把所有角色卡与参考图框进视野
  function graphFitAll() {
    const wrap = graphWrapRef.current
    if (!wrap) return
    graphViewInitializedRef.current = true
    const els = [...graphNodeEls.current.values(), ...refImgEls.current.values()]
    if (els.length === 0) {
      graphZoomReset()
      return
    }
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    for (const el of els) {
      minX = Math.min(minX, el.offsetLeft)
      minY = Math.min(minY, el.offsetTop)
      maxX = Math.max(maxX, el.offsetLeft + el.offsetWidth)
      maxY = Math.max(maxY, el.offsetTop + el.offsetHeight)
    }
    const pad = 60
    const w = maxX - minX + pad * 2
    const h = maxY - minY + pad * 2
    const z = Math.min(1.6, Math.max(0.4, Math.min(wrap.clientWidth / w, wrap.clientHeight / h, 1)))
    graphZoomRef.current = z
    graphPanRef.current = {
      x: (wrap.clientWidth - (maxX - minX) * z) / 2 - minX * z,
      y: (wrap.clientHeight - (maxY - minY) * z) / 2 - minY * z,
    }
    applyGraphView()
    setGraphZoomPct(Math.round(z * 100))
    persistGraphView()
  }

  // 以 wrap 内坐标 (cx, cy) 为锚点缩放,保持锚点下的内容不动(范围与工作流画布一致)
  function graphZoomAt(cx: number, cy: number, nextZoom: number) {
    const z = Math.min(1.6, Math.max(0.4, nextZoom))
    const cur = graphZoomRef.current
    const wx = (cx - graphPanRef.current.x) / cur
    const wy = (cy - graphPanRef.current.y) / cur
    graphPanRef.current = { x: cx - wx * z, y: cy - wy * z }
    graphZoomRef.current = z
    graphViewInitializedRef.current = true
    applyGraphView()
    setGraphZoomPct(Math.round(z * 100))
    persistGraphView()
  }

  // 滚轮缩放:与工作流画布同款接线——稳定的包装函数挂原生非被动监听
  // (React onWheel 是被动监听无法 preventDefault),真正的处理器每次渲染刷新,
  // 回调 ref 反复触发也不会重复挂监听。
  const graphWheelHandlerRef = useRef<(e: WheelEvent) => void>(() => {})
  const graphWheelListenerRef = useRef((e: WheelEvent) => graphWheelHandlerRef.current(e))

  // characters 镜像兜底同步(渲染后);队列内的即时更新走 applyCharacter 双写
  useEffect(() => {
    charactersRef.current = characters
  })

  useEffect(() => {
    graphWheelHandlerRef.current = (e: WheelEvent) => {
      // 光标在悬浮面板等可滚动内容里时不缩放,让内容自行滚动
      const target = e.target as HTMLElement | null
      if (target && target.closest('textarea, input, select, [data-scroll]')) return
      e.preventDefault()
      const wrap = graphWrapRef.current
      if (!wrap) return
      const rect = wrap.getBoundingClientRect()
      graphZoomAt(e.clientX - rect.left, e.clientY - rect.top, graphZoomRef.current * (e.deltaY < 0 ? 1.12 : 1 / 1.12))
    }
  })

  function setGraphWrapEl(el: HTMLDivElement | null) {
    if (el === graphWrapRef.current) return
    graphWrapRef.current?.removeEventListener('wheel', graphWheelListenerRef.current)
    graphWrapRef.current = el
    if (el) {
      el.addEventListener('wheel', graphWheelListenerRef.current, { passive: false })
      restoreGraphView(characterCollection)
    }
  }

  function graphZoomStep(delta: number) {
    const wrap = graphWrapRef.current
    if (!wrap) return
    graphZoomAt(wrap.clientWidth / 2, wrap.clientHeight / 2, graphZoomRef.current + delta)
  }

  function graphZoomIn() {
    graphZoomStep(0.15)
  }

  function graphZoomOut() {
    graphZoomStep(-0.15)
  }

  function graphZoomReset() {
    graphPanRef.current = { x: 0, y: 0 }
    graphZoomRef.current = 1
    graphViewInitializedRef.current = true
    applyGraphView()
    setGraphZoomPct(100)
    persistGraphView()
  }

  // 按住空白处拖动平移画布(点在节点/参考图/连线标签/按钮上时不平移);
  // 连线模式下点空白 = 取消连线
  function onGraphCanvasMouseDown(e: ReactMouseEvent) {
    if (e.button !== 0) return
    if ((e.target as HTMLElement).closest('[data-rel-node], [data-ref-img], button')) return
    if (pendingLinkFrom !== null) {
      setPendingLinkFrom(null)
      showToast('已取消连线')
    }
    const sx = e.clientX
    const sy = e.clientY
    const ox = graphPanRef.current.x
    const oy = graphPanRef.current.y
    let moved = false
    function mv(ev: MouseEvent) {
      if (Math.abs(ev.clientX - sx) > 2 || Math.abs(ev.clientY - sy) > 2) moved = true
      graphPanRef.current = { x: ox + ev.clientX - sx, y: oy + ev.clientY - sy }
      graphViewInitializedRef.current = true
      applyGraphView()
    }
    function up() {
      window.removeEventListener('mousemove', mv)
      window.removeEventListener('mouseup', up)
      if (moved) persistGraphView()
    }
    window.addEventListener('mousemove', mv)
    window.addEventListener('mouseup', up)
  }

  function setGhostLinkEl(el: SVGLineElement | null) {
    ghostLinkRef.current = el
  }

  // 节点回调 ref:挂载与每次渲染时按状态定位(位置数据在 characters 里),再同步连线几何
  function graphNodeElRef(id: number) {
    return (el: HTMLDivElement | null) => {
      if (!el) {
        graphNodeEls.current.delete(id)
        return
      }
      graphNodeEls.current.set(id, el)
      const c = characters.find((x) => x.id === id)
      if (c && c.relX != null && c.relY != null) {
        el.style.left = `${c.relX}px`
        el.style.top = `${c.relY}px`
      }
      scheduleGraphGeometry()
      scheduleInitialGraphFocus()
    }
  }

  function graphEdgeElRef(id: number) {
    return (el: SVGLineElement | null) => {
      if (el) graphEdgeEls.current.set(id, el)
      else graphEdgeEls.current.delete(id)
      scheduleGraphGeometry()
    }
  }

  // 关系标签 chip 的回调 ref:位置由 syncGraphGeometry 写入
  function graphChipElRef(id: number) {
    return (el: HTMLButtonElement | null) => {
      if (el) graphChipEls.current.set(id, el)
      else graphChipEls.current.delete(id)
      scheduleGraphGeometry()
    }
  }

  function applyNodePos(id: number, x: number, y: number) {
    setCharacters((prev) => prev.map((c) => (c.id === id ? { ...c, relX: x, relY: y } : c)))
  }

  const unplacedCharacters = charactersInCollection.filter(
    (character) => character.relX == null || character.relY == null,
  )

  // 只补排尚未上画布的资料；已有卡片与参考图保持原位，新卡片按人物/场景/道具分组落在其下方。
  async function arrangeUnplacedCharacters() {
    if (arrangingUnplaced || unplacedCharacters.length === 0) return
    const wrap = graphWrapRef.current
    const zoom = graphZoomRef.current
    const existingEls = [...graphNodeEls.current.values(), ...refImgEls.current.values()]
    const viewportWorldWidth = wrap ? wrap.clientWidth / zoom : 900
    const columnStep = GRAPH_NODE_W + GRAPH_LAYOUT_COLUMN_GAP
    const columns = Math.max(1, Math.floor((viewportWorldWidth - GRAPH_LAYOUT_EDGE_GAP * 2) / columnStep))
    const startX = existingEls.length > 0
      ? Math.min(...existingEls.map((element) => element.offsetLeft))
      : Math.round(-(graphPanRef.current.x / zoom) + GRAPH_LAYOUT_EDGE_GAP)
    let nextY = existingEls.length > 0
      ? Math.max(...existingEls.map((element) => element.offsetTop + element.offsetHeight)) + GRAPH_LAYOUT_GROUP_GAP
      : Math.round(-(graphPanRef.current.y / zoom) + GRAPH_LAYOUT_EDGE_GAP)
    const placements: { id: number; x: number; y: number; kind: CharacterKind }[] = []

    for (const kind of KIND_ORDER) {
      const group = unplacedCharacters
        .filter((character) => toKind(character.kind, 'character') === kind)
        .sort((a, b) => rosterNameCollator.compare(a.name, b.name))
      for (let index = 0; index < group.length; index++) {
        placements.push({
          id: group[index].id,
          kind,
          x: startX + (index % columns) * columnStep,
          y: nextY + Math.floor(index / columns) * GRAPH_LAYOUT_ROW_STEP,
        })
      }
      if (group.length > 0) {
        nextY += Math.ceil(group.length / columns) * GRAPH_LAYOUT_ROW_STEP + GRAPH_LAYOUT_GROUP_GAP
      }
    }

    const positionById = new Map(placements.map((placement) => [placement.id, placement]))
    setCharacters((prev) => prev.map((character) => {
      const position = positionById.get(character.id)
      return position ? { ...character, relX: position.x, relY: position.y } : character
    }))
    setArrangingUnplaced(true)
    requestAnimationFrame(() => requestAnimationFrame(graphFitAll))

    try {
      const results = await Promise.allSettled(
        placements.map((placement) => setCharacterPosition(placement.id, placement.x, placement.y)),
      )
      const failedIds = new Set<number>()
      results.forEach((result, index) => {
        if (result.status === 'rejected') failedIds.add(placements[index].id)
      })
      if (failedIds.size > 0) {
        setCharacters((prev) => prev.map((character) => (
          failedIds.has(character.id) ? { ...character, relX: undefined, relY: undefined } : character
        )))
        requestAnimationFrame(() => requestAnimationFrame(graphFitAll))
      }

      const saved = placements.length - failedIds.size
      const counts = KIND_ORDER.map((kind) => ({
        label: KIND_LABELS[kind],
        count: placements.filter((placement) => placement.kind === kind && !failedIds.has(placement.id)).length,
      })).filter((item) => item.count > 0)
      const countText = counts.map((item) => `${item.label} ${item.count}`).join('、')
      showToast(failedIds.size > 0
        ? `已排列 ${saved} 项，${failedIds.size} 项保存失败`
        : `已排列 ${placements.length} 项（${countText}）`)
    } finally {
      setArrangingUnplaced(false)
    }
  }

  // 名册拖拽:把角色拖进画布成为节点
  function onRosterDragStart(e: ReactDragEvent, id: number) {
    hideImageHoverPreview()
    e.dataTransfer.setData('text/preset-character', String(id))
    e.dataTransfer.effectAllowed = 'copy'
  }

  function onGraphDragOver(e: ReactDragEvent) {
    e.preventDefault()
  }

  function onGraphDrop(e: ReactDragEvent) {
    e.preventDefault()
    const id = Number(e.dataTransfer.getData('text/preset-character'))
    const world = graphWorldRef.current
    if (!id || !world) return
    // world 带 translate+scale,矩形已含平移;除以缩放得到世界坐标
    const rect = world.getBoundingClientRect()
    const z = graphZoomRef.current
    const x = Math.round((e.clientX - rect.left) / z - GRAPH_NODE_W / 2)
    const y = Math.round((e.clientY - rect.top) / z - 28)
    applyNodePos(id, x, y)
    setCharacterPosition(id, x, y).catch(() => showToast('保存位置失败'))
  }

  // 按下即可拖动排布,松开时持久化坐标;几乎没位移则视为单击:
  // 连线模式下完成连线,否则打开角色资料查看弹窗
  function onGraphNodeMouseDown(e: ReactMouseEvent, id: number) {
    if (e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    const c = characters.find((x) => x.id === id)
    if (!c || c.relX == null || c.relY == null) return
    const el = graphNodeEls.current.get(id)
    const z = graphZoomRef.current
    const sx = e.clientX
    const sy = e.clientY
    const ox = c.relX
    const oy = c.relY
    let nx = ox
    let ny = oy
    let moved = false
    function mv(ev: MouseEvent) {
      if (Math.abs(ev.clientX - sx) > 3 || Math.abs(ev.clientY - sy) > 3) moved = true
      if (!moved) return
      nx = ox + Math.round((ev.clientX - sx) / z)
      ny = oy + Math.round((ev.clientY - sy) / z)
      if (el) {
        el.style.left = `${nx}px`
        el.style.top = `${ny}px`
      }
      syncGraphGeometry()
    }
    function up() {
      window.removeEventListener('mousemove', mv)
      window.removeEventListener('mouseup', up)
      if (!moved) {
        // 单击:连线模式下完成连线,否则进入角色编辑
        if (pendingLinkFrom !== null) {
          if (pendingLinkFrom !== id) openRelationEditor(pendingLinkFrom, id)
          setPendingLinkFrom(null)
        } else {
          openCharacterView(id)
        }
        return
      }
      applyNodePos(id, nx, ny)
      setCharacterPosition(id, nx, ny).catch(() => showToast('保存位置失败'))
    }
    window.addEventListener('mousemove', mv)
    window.addEventListener('mouseup', up)
  }

  /* ---------- 画布参考图节点 ---------- */

  const refImageViews = useMemo(() => canvasImages
	.filter((image) => characterCollection === '*' || image.collection === characterCollection)
	.map((image) => ({
    id: image.id,
    x: image.x,
    y: image.y,
    thumb: assetRawUrl(image.assetId),
  })), [canvasImages, characterCollection])

  function refImgElRef(id: number) {
    return (el: HTMLElement | null) => {
      if (!el) {
        refImgEls.current.delete(id)
        return
      }
      refImgEls.current.set(id, el)
      const ri = canvasImages.find((x) => x.id === id)
      if (ri) {
        el.style.left = `${ri.x}px`
        el.style.top = `${ri.y}px`
      }
      scheduleInitialGraphFocus()
    }
  }

  // 参考图与角色卡同款拖动;单击不做事(参考图没有编辑页)
  function onRefImgMouseDown(e: ReactMouseEvent, id: number) {
    if (e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    const ri = canvasImages.find((x) => x.id === id)
    if (!ri) return
    const el = refImgEls.current.get(id)
    const z = graphZoomRef.current
    const sx = e.clientX
    const sy = e.clientY
    let nx = ri.x
    let ny = ri.y
    let moved = false
    function mv(ev: MouseEvent) {
      if (Math.abs(ev.clientX - sx) > 3 || Math.abs(ev.clientY - sy) > 3) moved = true
      if (!moved) return
      nx = ri!.x + Math.round((ev.clientX - sx) / z)
      ny = ri!.y + Math.round((ev.clientY - sy) / z)
      if (el) {
        el.style.left = `${nx}px`
        el.style.top = `${ny}px`
      }
    }
    function up() {
      window.removeEventListener('mousemove', mv)
      window.removeEventListener('mouseup', up)
      if (!moved) return
      setCanvasImages((prev) => prev.map((x) => (x.id === id ? { ...x, x: nx, y: ny } : x)))
      setCanvasImagePosition(id, nx, ny).catch(() => showToast('保存位置失败'))
    }
    window.addEventListener('mousemove', mv)
    window.addEventListener('mouseup', up)
  }

  // 从节点的连线柄拖到另一个节点上,松开即打开称谓编辑
  function onLinkHandleMouseDown(e: ReactMouseEvent, id: number) {
    if (e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    const world = graphWorldRef.current
    const from = graphNodeCenter(id)
    if (!world || !from) return
    const rect = world.getBoundingClientRect()
    const z = graphZoomRef.current
    const cx = from.x
    const cy = from.y
    const ghost = ghostLinkRef.current
    function mv(ev: MouseEvent) {
      if (!ghost) return
      ghost.setAttribute('visibility', 'visible')
      ghost.setAttribute('x1', String(cx))
      ghost.setAttribute('y1', String(cy))
      ghost.setAttribute('x2', String((ev.clientX - rect.left) / z))
      ghost.setAttribute('y2', String((ev.clientY - rect.top) / z))
    }
    function up(ev: MouseEvent) {
      window.removeEventListener('mousemove', mv)
      window.removeEventListener('mouseup', up)
      ghost?.setAttribute('visibility', 'hidden')
      const hit = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('[data-rel-node]') as HTMLElement | null
      const targetId = hit ? Number(hit.dataset.relNode) : 0
      if (!targetId || targetId === id) return
      openRelationEditor(id, targetId)
    }
    window.addEventListener('mousemove', mv)
    window.addEventListener('mouseup', up)
  }

  /* ---------- 画布右键菜单与插入 ---------- */

  // 事件点 → 世界坐标(world 带 translate+scale)
  function graphWorldPoint(clientX: number, clientY: number): { x: number; y: number } {
    const world = graphWorldRef.current
    if (!world) return { x: 0, y: 0 }
    const rect = world.getBoundingClientRect()
    const z = graphZoomRef.current
    return { x: Math.round((clientX - rect.left) / z), y: Math.round((clientY - rect.top) / z) }
  }

  function onGraphContextMenu(e: ReactMouseEvent) {
    e.preventDefault()
    const t = e.target as HTMLElement
    const node = t.closest('[data-rel-node]') as HTMLElement | null
    const refImg = t.closest('[data-ref-img]') as HTMLElement | null
    const w = graphWorldPoint(e.clientX, e.clientY)
    if (node) {
      setGraphMenu({ kind: 'node', x: e.clientX, y: e.clientY, worldX: w.x, worldY: w.y, id: Number(node.dataset.relNode) })
    } else if (refImg) {
      setGraphMenu({ kind: 'refimg', x: e.clientX, y: e.clientY, worldX: w.x, worldY: w.y, id: Number(refImg.dataset.refImg) })
    } else {
      setGraphMenu({ kind: 'canvas', x: e.clientX, y: e.clientY, worldX: w.x, worldY: w.y, id: 0 })
    }
  }

  // 双击空白同样弹出插入菜单
  function onGraphDoubleClick(e: ReactMouseEvent) {
    const t = e.target as HTMLElement
    if (t.closest('[data-rel-node], [data-ref-img], button')) return
    const w = graphWorldPoint(e.clientX, e.clientY)
    setGraphMenu({ kind: 'canvas', x: e.clientX, y: e.clientY, worldX: w.x, worldY: w.y, id: 0 })
  }

  function closeGraphMenu() {
    setGraphMenu(null)
  }

  // 菜单定位:回调 ref 按触发点摆放,靠近视口边缘时向内收
  function graphMenuElRef(el: HTMLDivElement | null) {
    if (!el || !graphMenu) return
    const x = Math.min(graphMenu.x, window.innerWidth - el.offsetWidth - 10)
    const y = Math.min(graphMenu.y, window.innerHeight - el.offsetHeight - 10)
    el.style.left = `${Math.max(10, x)}px`
    el.style.top = `${Math.max(10, y)}px`
  }

  // 以资产图为主形象创建新角色(名字取自资产文件名,重名自动加序号)
  async function createCharacterFromAsset(assetId: string, rawName: string, x: number, y: number) {
    const base = rawName.replace(/\.[^.]+$/, '').trim() || '新角色'
    const collection = activeCollectionForNew()
    let name = base
    for (let i = 2; characters.some((c) => c.name === name); i++) name = `${base}${i}`
    const created = await createCharacter(characterLibraryScopeRef.current, { name, aliases: [], description: '', kind: 'character', collection })
    void markDirBindingHasCharacterData(characterLibraryScopeRef.current).catch(() => {})
    const withImages = await setCharacterImages(created.id, [{ assetId, note: '', isPrimary: true }])
    await setCharacterPosition(created.id, x, y)
    setCharacters((prev) => [...prev, { ...withImages, relX: x, relY: y }])
  }

  // 在指定世界坐标插入参考图
  async function insertRefImageAt(assetId: string, x: number, y: number) {
    const created = await createCanvasImage(characterLibraryScopeRef.current, { assetId, collection: activeCollectionForNew(), x, y })
    setCanvasImages((prev) => [...prev, created])
  }

  // 画布菜单四个插入入口:来源(资产库/本地上传)× 实体(新角色/参考图)。
  // 必须走 Raw 入口:openPicker/pickUploadImages 会把用途重置为「给当前角色加形象」
  function menuInsert(kind: 'canvas-char' | 'canvas-ref', source: 'asset' | 'upload') {
    if (!graphMenu) return
    pickIntentRef.current = { kind, x: graphMenu.worldX, y: graphMenu.worldY }
    setGraphMenu(null)
    if (source === 'asset') openPickerRaw()
    else uploadRaw()
  }

  /* ---------- 右键新建空白角色(不必上传图片,先登记名字/别名) ---------- */

  function menuNewCharacter() {
    if (graphMenu?.kind === 'canvas') {
      setQuickNew({ x: graphMenu.worldX, y: graphMenu.worldY, name: '', aliases: '', kind: 'character' })
    }
    setGraphMenu(null)
  }

  function setQuickNewField(field: 'name' | 'aliases', value: string) {
    setQuickNew((old) => (old ? { ...old, [field]: value } : old))
  }

  function setQuickNewKind(kind: CharacterKind) {
    setQuickNew((old) => (old ? { ...old, kind } : old))
  }

  function closeQuickNew() {
    setQuickNew(null)
  }

  async function saveQuickNew() {
    if (!quickNew) return
    const name = quickNew.name.trim().slice(0, 40)
    const { x, y } = quickNew
    if (!name) {
      showToast('先给角色起个名字')
      return
    }
    const collection = activeCollectionForNew()
    if (characters.some((c) => c.name === name)) {
      showToast(`已有同名角色「${name}」`)
      return
    }
    setBusy(true)
    try {
      const created = await createCharacter(characterLibraryScopeRef.current, {
        name,
        aliases: parseAliases(quickNew.aliases, name),
        description: '',
        kind: quickNew.kind,
        collection,
      })
      void markDirBindingHasCharacterData(characterLibraryScopeRef.current).catch(() => {})
      await setCharacterPosition(created.id, x, y)
      setCharacters((prev) => [...prev, { ...created, relX: x, relY: y }])
      setSelectedId(created.id)
      setQuickNew(null)
      showToast(`已创建「${name}」,描述与形象可稍后补全`)
    } catch (err) {
      showToast(errMsg(err, '创建角色失败'))
    } finally {
      setBusy(false)
    }
  }

  /* ---------- 名册右键菜单(编辑 / 删除) ---------- */

  function onRosterContextMenu(e: ReactMouseEvent, id: number) {
    e.preventDefault()
    setGraphMenu({ kind: 'roster', x: e.clientX, y: e.clientY, worldX: 0, worldY: 0, id })
  }

  /* ---------- 资产库面板右键(重命名 / 删除) ---------- */

  function onLibContextMenu(e: ReactMouseEvent, assetId: string) {
    e.preventDefault()
    setGraphMenu({ kind: 'libimg', x: e.clientX, y: e.clientY, worldX: 0, worldY: 0, id: 0, assetId })
  }

  function menuRenameLibAsset() {
    const assetId = graphMenu?.kind === 'libimg' ? graphMenu.assetId : undefined
    setGraphMenu(null)
    const asset = assetId ? libItems.find((a) => a.id === assetId) : undefined
    if (asset) setRenameBox({ assetId: asset.id, name: asset.name })
  }

  function setRenameBoxName(name: string) {
    setRenameBox((old) => (old ? { ...old, name } : old))
  }

  function closeRenameBox() {
    setRenameBox(null)
  }

  async function saveRenameBox() {
    if (!renameBox) return
    const name = renameBox.name.trim()
    const asset = libItems.find((a) => a.id === renameBox.assetId)
    if (!asset) {
      setRenameBox(null)
      return
    }
    if (!name) {
      showToast('文件名不能为空')
      return
    }
    if (name === asset.name) {
      setRenameBox(null)
      return
    }
    setBusy(true)
    try {
      const saved = await updateAsset(asset.id, { name, tags: asset.tags })
      setLibItems((prev) => prev.map((a) => (a.id === saved.id ? saved : a)))
      setAssetItems((prev) => prev.map((a) => (a.id === saved.id ? saved : a)))
      setRenameBox(null)
      showToast('已重命名')
    } catch (err) {
      showToast(errMsg(err, '重命名失败'))
    } finally {
      setBusy(false)
    }
  }

  function menuDeleteLibAsset() {
    const assetId = graphMenu?.kind === 'libimg' ? graphMenu.assetId : undefined
    setGraphMenu(null)
    const asset = assetId ? libItems.find((a) => a.id === assetId) : undefined
    if (!asset) return
    askConfirm(`删除资产「${asset.name}」?`, '文件将从资产库删除;引用它的角色形象与画布参考图会失效,不可恢复。', () => {
      void (async () => {
        try {
          await deleteAsset(asset.id)
          setLibItems((prev) => prev.filter((a) => a.id !== asset.id))
          setAssetItems((prev) => prev.filter((a) => a.id !== asset.id))
          showToast('资产已删除')
        } catch (err) {
          showToast(errMsg(err, '删除失败'))
        }
      })()
    })
  }

  /* ---------- 角色卡右键操作 ---------- */

  function menuEditCharacter() {
    if (graphMenu?.kind === 'node' || graphMenu?.kind === 'roster') openCharEditor(graphMenu.id)
    setGraphMenu(null)
  }

  function menuStartLink() {
    if (graphMenu?.kind === 'node') {
      setPendingLinkFrom(graphMenu.id)
      showToast('连线模式:点击另一张角色卡完成,点空白取消')
    }
    setGraphMenu(null)
  }

  function menuPickPrimary() {
    if (graphMenu?.kind === 'node') {
      setSelectedId(graphMenu.id)
      setPrimaryPickId(graphMenu.id)
    }
    setGraphMenu(null)
  }

  // 从画布移除(角色与关系保留,只清坐标)
  function menuRemoveFromCanvas() {
    if (graphMenu?.kind !== 'node') {
      setGraphMenu(null)
      return
    }
    const id = graphMenu.id
    setGraphMenu(null)
    setCharacters((prev) => prev.map((c) => (c.id === id ? { ...c, relX: undefined, relY: undefined } : c)))
    clearCharacterPosition(id).catch(() => showToast('移出画布失败'))
  }

  function menuDeleteCharacter() {
    if (graphMenu?.kind !== 'node' && graphMenu?.kind !== 'roster') {
      setGraphMenu(null)
      return
    }
    const id = graphMenu.id
    setGraphMenu(null)
    askDeleteCharacter(id)
  }

  function menuDeleteRefImage() {
    if (graphMenu?.kind !== 'refimg') {
      setGraphMenu(null)
      return
    }
    const id = graphMenu.id
    setGraphMenu(null)
    setCanvasImages((prev) => prev.filter((x) => x.id !== id))
    deleteCanvasImage(id).catch(() => showToast('删除参考图失败'))
  }

  /* ---------- 更换主形象弹层 ---------- */

  const primaryPickView = (() => {
    const c = primaryPickId !== null ? characters.find((x) => x.id === primaryPickId) : null
    if (!c) return null
    return {
      name: c.name,
      images: c.images
        .filter((im) => kindOfAssetId(im.assetId) === 'img')
        .map((im) => ({
          assetId: im.assetId,
          thumb: thumbOf(im.assetId),
          isPrimary: im.isPrimary,
          note: im.note,
        })),
    }
  })()

  function closePrimaryPick() {
    setPrimaryPickId(null)
  }

  function pickPrimaryImage(assetId: string) {
    const id = primaryPickId
    setPrimaryPickId(null)
    if (id === null) return
    enqueueImageSave(
      id,
      (images) => images.map((im) => ({ ...im, isPrimary: im.assetId === assetId })),
      '已更换主形象',
    )
  }

  // 打开称谓编辑:这对角色已有关系则带出既有称谓,否则新建
  function openRelationEditor(aId: number, bId: number) {
    const ex = relations.find((r) => (r.aId === aId && r.bId === bId) || (r.aId === bId && r.bId === aId))
    if (ex) setRelEdit({ id: ex.id, aId: ex.aId, bId: ex.bId, labelAb: ex.labelAb, labelBa: ex.labelBa })
    else setRelEdit({ id: null, aId, bId, labelAb: '', labelBa: '' })
  }

  function editRelationById(id: number) {
    const r = relations.find((item) => item.id === id)
    if (r) setRelEdit({ id: r.id, aId: r.aId, bId: r.bId, labelAb: r.labelAb, labelBa: r.labelBa })
  }

  function setRelEditField(field: 'labelAb' | 'labelBa', value: string) {
    setRelEdit((old) => (old ? { ...old, [field]: value } : old))
  }

  function closeRelEdit() {
    setRelEdit(null)
  }

  async function saveRelation() {
    if (!relEdit) return
    try {
      const saved = await upsertRelation(characterLibraryScopeRef.current, {
        aId: relEdit.aId,
        bId: relEdit.bId,
        labelAb: relEdit.labelAb,
        labelBa: relEdit.labelBa,
      })
      setRelations((prev) => [...prev.filter((r) => r.id !== saved.id), saved])
      setRelEdit(null)
      showToast('关系已保存,工作流 @角色 时会一并注入')
    } catch (err) {
      showToast(errMsg(err, '保存关系失败'))
    }
  }

  async function removeRelation() {
    if (!relEdit) return
    if (relEdit.id === null) {
      setRelEdit(null)
      return
    }
    try {
      await deleteRelation(relEdit.id)
      setRelations((prev) => prev.filter((r) => r.id !== relEdit.id))
      setRelEdit(null)
      showToast('关系已删除')
    } catch (err) {
      showToast(errMsg(err, '删除关系失败'))
    }
  }

  /* ---------- 形象 ---------- */

  // 形象整组保存统一入队:同一角色的保存任务串行执行,任务开始时才从
  // charactersRef 取最新基线做变换,并发上传/操作不再用陈旧数组互相覆盖
  function enqueueImageSave(
    characterId: number,
    transform: (images: ApiCharacterImage[]) => ApiCharacterImage[] | null, // 返回 null = 无需保存
    doneText: string | ((fresh: number) => string) | null,
  ) {
    const prev = imageQueueRef.current.get(characterId) ?? Promise.resolve()
    const next = prev.then(async () => {
      const target = charactersRef.current.find((c) => c.id === characterId)
      if (!target) return
      const images = transform(target.images)
      if (images === null) return
      setBusy(true)
      try {
        applyCharacter(await setCharacterImages(characterId, images))
        if (doneText) showToast(typeof doneText === 'function' ? doneText(images.length - target.images.length) : doneText)
      } catch (err) {
        showToast(errMsg(err, '保存形象失败'))
      } finally {
        setBusy(false)
      }
    })
    imageQueueRef.current.set(characterId, next)
    return next
  }

  function setPrimaryImage(assetId: string) {
    if (!current) return
    enqueueImageSave(
      current.id,
      (images) => images.map((im) => ({ ...im, isPrimary: im.assetId === assetId })),
      '已设为主形象',
    )
  }

  function removeImage(assetId: string) {
    if (!current) return
    enqueueImageSave(current.id, (images) => images.filter((im) => im.assetId !== assetId), '媒体已移除')
  }

  function commitImageNote(assetId: string, note: string) {
    if (!current) return
    const characterId = current.id
    void enqueueImageSave(
      current.id,
      (images) => {
        const im = images.find((item) => item.assetId === assetId)
        if (!im || im.note === note.trim()) return null
        return images.map((item) => (item.assetId === assetId ? { ...item, note: note.trim() } : item))
      },
      '媒体名称已保存',
    ).then(() => syncCharacterMediaFor(characterId, true))
  }

  // 给指定角色追加形象(资产库拖到画布节点、编辑弹窗添加共用);无主形象时首图自动成为主形象
  function appendImagesTo(characterId: number, assetIds: string[]) {
    if (assetIds.length === 0) return Promise.resolve()
    const name = charactersRef.current.find((c) => c.id === characterId)?.name ?? ''
    return enqueueImageSave(
      characterId,
      (images) => {
        const seen = new Set(images.map((im) => im.assetId))
        const fresh = assetIds.filter((id) => !seen.has(id)).map((assetId) => ({ assetId, note: '', isPrimary: false }))
        if (fresh.length === 0) {
          showToast('所选媒体已在角色资料里')
          return null
        }
        return [...images, ...fresh]
      },
      (fresh) => `已为「${name}」添加 ${fresh} 个媒体`,
    )
  }

  // 上传:触发页面根部的隐藏文件框。编辑弹窗入口 = 给当前角色加形象
  function pickUploadImages() {
    pickIntentRef.current = { kind: 'char-images', x: 0, y: 0 }
    uploadRaw()
  }

  function uploadRaw() {
    document.getElementById('presetImgInput')?.click()
  }

  // 同名防覆盖(仅本地目录用):与目录已有文件重名的上传文件自动加序号改名
  // (格式与后端一致:名 (2).png)。平台上传的冲突处理由后端 conflict=rename 承担:
  // 不撞名不改名,同名同内容复用已有资产(名字也不变),同名不同内容才加序号。
  function freeNames(files: File[], taken: Set<string>): File[] {
    const used = new Set(taken)
    return files.map((f) => {
      let name = f.name
      if (used.has(name)) {
        const dot = name.lastIndexOf('.')
        const stem = dot > 0 ? name.slice(0, dot) : name
        const ext = dot > 0 ? name.slice(dot) : ''
        for (let i = 2; used.has(name); i++) name = `${stem} (${i})${ext}`
      }
      used.add(name)
      return name === f.name ? f : new File([f], name, { type: f.type })
    })
  }

  // 本机目录下已有的文件名;目录不存在(首次上传)视为空
  async function takenNamesLocal(dir: string): Promise<Set<string>> {
    const provider = localProviderRef.current
    if (!provider) return new Set()
    try {
      const items = await provider.list(dir)
      return new Set(items.map((a) => a.name))
    } catch {
      return new Set()
    }
  }

  // 本地上传角色媒体:写入本机分类目录并返回 local: id(仅锦囊内可看,不进服务器工作流)。
  async function uploadCharacterMediaLocal(dir: string, files: File[]): Promise<string[]> {
    const provider = localProviderRef.current
    const root = localRootRef.current
    if (!provider || !root) {
      throw new Error('该分类保存到本地目录,请先在「分类目录」里连接本机目录')
    }
    // 本机 getFileHandle(create) 对同名文件是直接覆盖,先改名规避
    const safe = freeNames(files, await takenNamesLocal(dir))
    await provider.upload(dir, safe.map((f) => ({ rel: f.name, file: f })))
    const ids: string[] = []
    for (const f of safe) {
      const path = dir ? `${dir}/${f.name}` : f.name
      const id = localAssetId(path)
      localUrlsRef.current.set(id, URL.createObjectURL(f))
      ids.push(id)
    }
    setLocalUrls(new Map(localUrlsRef.current))
    void refreshLocalDirs()
    void refreshLocalAssetPanels()
    return ids
  }

  type CharacterMediaInput = { file: File; index: number; note?: string }

  // 所有角色媒体入口的唯一落盘点:目录取角色分类设置,文件名取角色名 + 形象名/媒体序号。
  async function storeCharacterMedia(target: ApiCharacter, inputs: CharacterMediaInput[]): Promise<string[]> {
    if (inputs.length === 0) return []
    const t = targetForKind(toKind(target.kind, 'character'))
    const files = inputs.map(({ file, index, note }) => canonicalMediaFile(target, file, index, note))
    if (t.source === 'local') {
      return uploadCharacterMediaLocal(t.dir, files)
    }
    // 同名同内容复用;同名不同内容加序号,不会覆盖另一角色卡已经引用的媒体。
    const assets = await uploadAssets(t.dir, files, files.map((f) => f.name), 'rename')
    void refreshAssetPanels()
    return assets.map((a) => a.id)
  }

  async function fileOfCharacterAsset(assetId: string): Promise<File> {
    if (isLocalAsset(assetId)) {
      const root = localRootRef.current
      if (!root) throw new Error('素材来自本机目录,请先在「分类目录」中重新连接本机目录')
      return readLocalFile(root, localPathOf(assetId))
    }
    const meta = assetItems.find((asset) => asset.id === assetId)
      ?? pickerItems.find((asset) => asset.id === assetId)
      ?? libItems.find((asset) => asset.id === assetId)
    const response = await fetch(assetRawUrl(assetId))
    if (!response.ok) throw new Error(`读取资产失败(${response.status})`)
    const blob = await response.blob()
    return new File([blob], meta?.name || `素材-${assetId}`, {
      type: blob.type || meta?.mime || 'application/octet-stream',
    })
  }

  // 给某角色加一批文件:上传、剪贴板、资产库选择/拖拽最终都走同一归档规则。
  async function addMediaFilesToCharacter(target: ApiCharacter, files: File[]) {
    const latest = charactersRef.current.find((character) => character.id === target.id) ?? target
    const nextIndex: Record<AssetKind, number> = {
      img: latest.images.filter((media) => kindOfAssetId(media.assetId) === 'img').length,
      audio: latest.images.filter((media) => kindOfAssetId(media.assetId) === 'audio').length,
      video: latest.images.filter((media) => kindOfAssetId(media.assetId) === 'video').length,
      doc: 0,
    }
    const ids = await storeCharacterMedia(
      latest,
      files.map((file) => {
        const kind = mediaKindOfFile(file)
        const index = nextIndex[kind]
        nextIndex[kind] += 1
        return { file, index }
      }),
    )
    await appendImagesTo(latest.id, ids)
  }

  async function attachAssetsToCharacter(characterId: number, assetIds: string[]) {
    const target = charactersRef.current.find((character) => character.id === characterId)
    if (!target || assetIds.length === 0) return
    const attached = new Set(target.images.map((image) => image.assetId))
    const freshIds = assetIds.filter((id) => !attached.has(id))
    if (freshIds.length === 0) {
      showToast('所选媒体已在角色资料里')
      return
    }
    setBusy(true)
    try {
      const files = await Promise.all(freshIds.map(fileOfCharacterAsset))
      await addMediaFilesToCharacter(target, files)
    } catch (err) {
      showToast(errMsg(err, '归档角色媒体失败'))
    } finally {
      setBusy(false)
    }
  }

  function reservePlatformName(expected: string, used: Set<string>): string {
    if (!used.has(expected)) {
      used.add(expected)
      return expected
    }
    const dot = expected.lastIndexOf('.')
    const stem = dot > 0 ? expected.slice(0, dot) : expected
    const ext = dot > 0 ? expected.slice(dot) : ''
    let index = 2
    let name = `${stem} (${index})${ext}`
    while (used.has(name)) name = `${stem} (${++index})${ext}`
    used.add(name)
    return name
  }

  // 整理历史数据。平台→平台时直接移动并重命名原资产,资产库页面会立刻看到正确名字,
  // 且资产 id 不变;跨平台/本地来源时才复制并替换角色引用。
  async function syncCharacterMediaFor(characterId: number, notify: boolean, manageBusy = true) {
    const target = charactersRef.current.find((character) => character.id === characterId)
    if (!target || target.images.length === 0) {
      if (notify) showToast('当前角色还没有可整理的媒体')
      return 0
    }
    if (manageBusy) setBusy(true)
    try {
      const destination = targetForKind(toKind(target.kind, 'character'))
      let platformAssets = assetItems
      const platformIds = target.images.filter((image) => !isLocalAsset(image.assetId)).map((image) => image.assetId)
      if (platformIds.some((id) => !platformAssets.some((asset) => asset.id === id))) {
        platformAssets = await listAssets({ dir: '*', q: '' })
        setAssetItems(platformAssets)
      }
      const replacements = new Map<string, string>()
      const pending: CharacterMediaInput[] = []
      const pendingImages: ApiCharacterImage[] = []
      const localCopies: { source: AssetItem; sourceId: string; targetPath: string; targetId: string }[] = []
      const usedNames = new Set(
        platformAssets.filter((asset) => asset.dir === destination.dir).map((asset) => asset.name),
      )
      let movedOrRenamed = 0
      let localRelocated = 0
      const mediaIndex: Record<AssetKind, number> = { img: 0, audio: 0, video: 0, doc: 0 }
      for (let index = 0; index < target.images.length; index++) {
        const image = target.images[index]
        const local = isLocalAsset(image.assetId)
        const meta = local
          ? null
          : platformAssets.find((asset) => asset.id === image.assetId)
            ?? pickerItems.find((asset) => asset.id === image.assetId)
            ?? libItems.find((asset) => asset.id === image.assetId)
        if (!local && !meta) throw new Error(`资产 ${image.assetId} 不存在或已被删除`)
        const localPath = local ? localPathOf(image.assetId) : ''
        const actualDir = local
          ? (localPath.includes('/') ? localPath.slice(0, localPath.lastIndexOf('/')) : '')
          : (meta?.dir ?? '')
        const actualName = local ? localPath.split('/').pop() || '' : meta?.name || `素材-${image.assetId}`
        // 先仅用元数据规划名字,平台内移动/重命名无需下载大图、音频或视频。
        const plannedFile = new File([], actualName, { type: meta?.mime || 'application/octet-stream' })
        const plannedKind = mediaKindOfFile(plannedFile)
        const kindIndex = mediaIndex[plannedKind]
        mediaIndex[plannedKind] += 1
        const expected = canonicalMediaFile(target, plannedFile, kindIndex, image.note)
        const sourceMatches = destination.source === (local ? 'local' : 'platform')
        if (sourceMatches && actualDir === destination.dir && sameCanonicalFileName(actualName, expected.name)) continue

        // 本地→本地直接在资产库当前根目录内移动并重命名，随后更新 local: 引用。
        // 旧实现走“复制上传”但不删源文件，正是历史随机文件名残留的原因。
        if (local && destination.source === 'local') {
          const provider = localProviderRef.current
          const root = localRootRef.current
          if (!provider || !root) throw new Error('请先连接资产库当前使用的本地目录')
          const item = (await provider.list(actualDir)).find((asset) => asset.path === localPath)
          if (!item) throw new Error(`本地素材 ${localPath} 不存在或已被移动`)
          // 先复制，角色引用保存成功后再删源文件；接口失败时可安全回滚新副本。
          const nextPath = await provider.copyAs(item, destination.dir, expected.name)
          const nextId = localAssetId(nextPath)
          replacements.set(image.assetId, nextId)
          localUrlsRef.current.set(nextId, await readLocalUrl(root, nextPath))
          localCopies.push({ source: item, sourceId: image.assetId, targetPath: nextPath, targetId: nextId })
          localRelocated++
          continue
        }

        // 平台资产移动/重命名不改变 id,工作流等既有引用仍然有效,同时不会在资产库留下旧文件名。
        if (!local && destination.source === 'platform') {
          let saved = meta
          if (saved?.dir === destination.dir) usedNames.delete(saved.name)
          if (!saved || saved.dir !== destination.dir) saved = await moveAsset(image.assetId, destination.dir)
          const wanted = reservePlatformName(expected.name, usedNames)
          if (saved.name !== wanted) saved = await updateAsset(saved.id, { name: wanted, tags: saved.tags })
          movedOrRenamed++
          continue
        }
        const file = await fileOfCharacterAsset(image.assetId)
        pending.push({ file, index: kindIndex, note: image.note })
        pendingImages.push(image)
      }

      if (pending.length > 0) {
        const ids = await storeCharacterMedia(target, pending)
        pendingImages.forEach((image, index) => {
          const id = ids[index]
          if (id) replacements.set(image.assetId, id)
        })
      }
      if (replacements.size > 0) {
        await enqueueImageSave(
          target.id,
          (images) => images.map((image) => ({ ...image, assetId: replacements.get(image.assetId) ?? image.assetId })),
          notify ? `已整理 ${movedOrRenamed + replacements.size} 个媒体到「${destination.dir || '根目录'}」` : null,
        )
        const saved = charactersRef.current.find((character) => character.id === target.id)
        const committed = saved !== undefined && [...replacements.entries()].every(([before, after]) =>
          !saved.images.some((image) => image.assetId === before)
          && saved.images.some((image) => image.assetId === after),
        )
        if (!committed) {
          const provider = localProviderRef.current
          if (provider) {
            for (const copy of localCopies) {
              const targetDir = copy.targetPath.includes('/')
                ? copy.targetPath.slice(0, copy.targetPath.lastIndexOf('/'))
                : ''
              const copied = (await provider.list(targetDir)).find((asset) => asset.path === copy.targetPath)
              if (copied) await provider.remove(copied)
              const url = localUrlsRef.current.get(copy.targetId)
              if (url) URL.revokeObjectURL(url)
              localUrlsRef.current.delete(copy.targetId)
            }
          }
          throw new Error('角色媒体引用保存失败，新文件已回滚')
        }
        const provider = localProviderRef.current
        if (provider) {
          const removedSources = new Set<string>()
          for (const copy of localCopies) {
            const stillUsed = charactersRef.current.some((character) =>
              character.images.some((image) => image.assetId === copy.sourceId),
            )
            if (!stillUsed && !removedSources.has(copy.sourceId)) {
              await provider.remove(copy.source)
              removedSources.add(copy.sourceId)
            }
            if (!stillUsed) {
              const oldUrl = localUrlsRef.current.get(copy.sourceId)
              if (oldUrl) URL.revokeObjectURL(oldUrl)
              localUrlsRef.current.delete(copy.sourceId)
            }
          }
        }
      }
      if (movedOrRenamed > 0) void refreshAssetPanels()
      if (localRelocated > 0) {
        setLocalUrls(new Map(localUrlsRef.current))
        void refreshLocalDirs()
      }
      const changed = movedOrRenamed + replacements.size
      if (notify && changed === 0) showToast('媒体目录和文件名已经与角色分类一致')
      if (notify && changed > 0 && replacements.size === 0) {
        showToast(`已修正资产库中的 ${changed} 个文件名/目录`)
      }
      return changed
    } catch (err) {
      if (notify) showToast(errMsg(err, '整理角色媒体失败'))
      return 0
    } finally {
      if (manageBusy) setBusy(false)
    }
  }

  async function syncAllCharacterMedia(notify = true) {
    const targets = charactersRef.current.filter((character) => character.images.length > 0)
    const needsLocal = targets.some((character) => targetForKind(toKind(character.kind, 'character')).source === 'local')
    if (needsLocal && !localProviderRef.current) {
      if (notify) showToast('请先连接资产库当前打开的本地目录')
      return
    }
    setBusy(true)
    let changed = 0
    try {
      for (const character of targets) changed += await syncCharacterMediaFor(character.id, false, false)
      await refreshLocalDirs()
      await refreshAssetPanels()
      if (notify) {
        showToast(changed > 0
          ? `已按角色卡名称整理 ${changed} 个素材`
          : '全部素材的名称和分类目录已经一致')
      }
    } finally {
      setBusy(false)
    }
  }

  async function syncCharacterMedia() {
    if (current) await syncCharacterMediaFor(current.id, true)
  }

  async function onUploadInput(e: ReactChangeEvent<HTMLInputElement>) {
    const intent = pickIntentRef.current
    const picked = Array.from(e.target.files ?? [])
    const files = picked.filter((file) => isCharacterMediaKind(mediaKindOfFile(file)))
    e.target.value = ''
    if (files.length === 0) return
    if (intent.kind === 'char-images' && !current) return
    setBusy(true)
    try {
      // 给角色加媒体:按分类目录归档并使用角色资料生成文件名。
      if (intent.kind === 'char-images' && current) {
        await addMediaFilesToCharacter(current, files)
        return
      }
      // 画布右键插入(参考图 / 新角色)始终走平台服务器:需要可被下游引用的资产 id
      const images = files.filter((file) => mediaKindOfFile(file) === 'img')
      if (images.length === 0) throw new Error('画布节点只支持上传图片')
      const charT = targetForKind('character')
      const dir =
        intent.kind === 'canvas-ref'
          ? CANVAS_REF_DIR
          : charT.source === 'platform'
            ? charT.dir
            : DEFAULT_KIND_DIRS.character.dir
      const assets = await uploadAssets(dir, images, images.map((f) => f.name), 'rename')
      for (let i = 0; i < assets.length; i++) {
        const off = i * 36
        if (intent.kind === 'canvas-char') {
          await createCharacterFromAsset(assets[i].id, assets[i].name, intent.x + off, intent.y + off)
        } else {
          await insertRefImageAt(assets[i].id, intent.x + off, intent.y + off)
        }
      }
      showToast(intent.kind === 'canvas-char' ? `已插入 ${assets.length} 个新角色` : `已插入 ${assets.length} 张参考图`)
      void refreshAssetPanels()
    } catch (err) {
      showToast(errMsg(err, '上传失败'))
    } finally {
      setBusy(false)
    }
  }

  /* ---------- 从剪贴板粘贴图片/音频(编辑弹窗内 Ctrl+V,或主动读取按钮) ---------- */

  const pasteSeqRef = useRef(0)
  const [pasteSessionId] = useState(() => crypto.randomUUID())

  // 剪贴板媒体常无文件名或名称固定,生成跨会话唯一的临时文件名。
  // 会话内序号在页面刷新后会归零,曾因此与上一次粘贴重名 → 后端按「同名=更新」
  // 就地覆盖旧资产,把其他形象的图片换掉;改用会话唯一 id + 序号避免。
  function uniqueClipboardMediaFile(blob: Blob, index: number, clipboardType = blob.type): File {
    pasteSeqRef.current += 1
    const mime = clipboardType.startsWith('web ') ? clipboardType.slice(4) : (blob.type || clipboardType)
    const ext = EXT_BY_MIME[mime.toLowerCase()] ?? (mime.split('/')[1] || 'bin').replace('jpeg', 'jpg')
    const name = `粘贴-${pasteSessionId}-${pasteSeqRef.current}-${index + 1}.${ext}`
    return new File([blob], name, { type: mime || 'application/octet-stream' })
  }

  function isClipboardMediaType(type: string): boolean {
    const mime = type.startsWith('web ') ? type.slice(4) : type
    return mime.startsWith('image/') || mime.startsWith('audio/')
  }

  async function addPastedFiles(files: File[]) {
    if (!current || files.length === 0) return
    setBusy(true)
    try {
      await addMediaFilesToCharacter(current, files)
    } catch (err) {
      showToast(errMsg(err, '粘贴失败'))
    } finally {
      setBusy(false)
    }
  }

  // 编辑弹窗内的粘贴事件:仅当剪贴板含图片/音频时接管,普通文本仍可粘贴到输入框。
  function onEditorPaste(e: ReactClipboardEvent) {
    if (!current) return
    const items = e.clipboardData?.items
    if (!items) return
    const files: File[] = []
    let i = 0
    for (const it of Array.from(items)) {
      if (it.kind === 'file' && isClipboardMediaType(it.type)) {
        const f = it.getAsFile()
        if (f) files.push(uniqueClipboardMediaFile(f, i++, it.type))
      }
    }
    if (files.length === 0) return // 非媒体(如文本)不拦截
    e.preventDefault()
    void addPastedFiles(files)
  }

  // 「从剪贴板粘贴」按钮:主动读剪贴板(需浏览器授权;失败提示改用 Ctrl+V)
  async function pasteMediaFromClipboard() {
    if (!current) return
    if (!navigator.clipboard?.read) {
      showToast('当前浏览器不支持读取剪贴板,请在编辑弹窗内用 Ctrl+V 粘贴')
      return
    }
    setBusy(true)
    try {
      const items = await navigator.clipboard.read()
      const files: File[] = []
      let i = 0
      for (const it of items) {
        const type = it.types.find(isClipboardMediaType)
        if (!type) continue
        files.push(uniqueClipboardMediaFile(await it.getType(type), i++, type))
      }
      if (files.length === 0) {
        showToast('剪贴板里没有图片或音频')
        return
      }
      await addMediaFilesToCharacter(current, files)
    } catch (err) {
      showToast(errMsg(err, '读取剪贴板失败,可改用 Ctrl+V 粘贴'))
    } finally {
      setBusy(false)
    }
  }

  /* ---------- JSON 一键导入(角色 / 场景 / 道具共用 name/aliases/description 结构) ---------- */
  // 两条入口:直接粘贴 JSON 文本,或从文件读取到文本框;统一由弹层的「导入」提交

  const [importOpen, setImportOpen] = useState(false)
  const [importText, setImportText] = useState('')
  const [importKind, setImportKind] = useState<CharacterKind>('character') // 导入默认分类
  const [importKindWarning, setImportKindWarning] = useState<ImportKindWarning | null>(null)
  const pendingImportEntriesRef = useRef<ImportEntry[] | null>(null)
  const [importReport, setImportReport] = useState<{
	summary: string
	failures: { index: number; name: string; reason: string }[]
  } | null>(null)

  function openImportJson() {
    setImportText('')
    setImportReport(null)
    setImportKindWarning(null)
    pendingImportEntriesRef.current = null
    setImportOpen(true)
  }

  function setImportJsonKind(kind: CharacterKind) {
    setImportKind(kind)
    setImportKindWarning(null)
    pendingImportEntriesRef.current = null
  }

  function closeImportJson() {
    setImportKindWarning(null)
    pendingImportEntriesRef.current = null
    setImportOpen(false)
  }

  function setImportJsonText(text: string) {
    setImportText(text)
    setImportReport(null)
    setImportKindWarning(null)
    pendingImportEntriesRef.current = null
  }

  // 选择文件:把文件内容读入文本框,供预览/编辑后再统一导入(不直接落库)
  function pickImportJsonFile() {
    document.getElementById('presetJsonInput')?.click()
  }

  async function onImportJsonFile(e: ReactChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    try {
      setImportText(await file.text())
      setImportReport(null)
      setImportKindWarning(null)
      pendingImportEntriesRef.current = null
    } catch {
      showToast('读取文件失败')
    }
  }

  // 逐条 upsert 导入:名字/别名任一命中已有角色则合并,否则新建;
  // 合并时保留已有主名、分类与描述,导入名字/别名只补充到别名,差异描述追加为形象二/三……;
  // 分类取条目自带的 kind/type/category,缺省用弹层选定的 defaultKind;
  // latest 随导入推进,同一批次里的重复名字也能正确合并
  async function importEntries(
    entries: ImportEntry[],
    defaultKind: CharacterKind,
  ): Promise<{ created: number; updated: number; skipped: number; failures: { index: number; name: string; reason: string }[] }> {
    let created = 0
    let updated = 0
    let skipped = 0
    const failures: { index: number; name: string; reason: string }[] = []
    let latest = characters
    try {
      for (let index = 0; index < entries.length; index++) {
		const raw = entries[index]
        const entry = (raw ?? {}) as ImportEntry
        const name = String(entry.name ?? '').trim().slice(0, 40)
        if (!name) {
          skipped++
		  failures.push({ index: index + 1, name: '(未命名)', reason: '缺少 name 字段' })
          continue
        }
        const aliasRaw = Array.isArray(entry.aliases) ? entry.aliases.join(',') : String(entry.aliases ?? '')
        const description = String(entry.description ?? '')
        const kind = toKind(entry.kind ?? entry.type ?? entry.category, defaultKind)
        const collection = Array.from(
          String(entry.collection ?? entry.project ?? activeCollectionForNew()).trim(),
        ).slice(0, 40).join('')
        const aliases = parseAliases(aliasRaw, name)
        // 只在相同资料类型内合并；名字/别名相同的场景与道具必须分别保留。
        const exist = findImportDuplicate(
          latest.filter((character) => character.collection === collection && toKind(character.kind, 'character') === kind),
          name,
          aliases,
        )
        try {
          if (exist) {
            const union = mergeImportAliases(exist, name, aliases)
            const mergedDescription = mergeImportDescription(exist.description, description)
            if (
              union.length === exist.aliases.length &&
              union.every((alias, index) => alias === exist.aliases[index]) &&
              mergedDescription === exist.description
            ) {
              continue
            }
            const saved = await updateCharacter(exist.id, {
              name: exist.name,
              aliases: union.slice(0, 8),
              description: mergedDescription,
              collection: exist.collection,
            })
            latest = latest.map((c) => (c.id === saved.id ? saved : c))
            updated++
          } else {
            const saved = await createCharacter(characterLibraryScopeRef.current, { name, aliases, description, kind, collection })
            void markDirBindingHasCharacterData(characterLibraryScopeRef.current).catch(() => {})
            latest = [...latest, saved]
            created++
          }
        } catch (err) {
          skipped++
		  failures.push({ index: index + 1, name, reason: errMsg(err, '保存失败') })
        }
      }
    } finally {
      setCharacters(latest)
      setCharacterCollections((items) => Array.from(new Set([
        ...items,
        ...latest.map((character) => character.collection).filter(Boolean),
      ])))
    }
    return { created, updated, skipped, failures }
  }

  async function runImportEntries(entries: ImportEntry[]) {
    const { created, updated, skipped, failures } = await importEntries(entries, importKind)
    const summary = `导入完成:新建 ${created} · 更新 ${updated}${skipped ? ` · 跳过 ${skipped}` : ''}`
    if (failures.length > 0) {
      setImportReport({ summary, failures })
    } else {
      setImportOpen(false)
    }
    showToast(summary)
  }

  function cancelImportKindWarning() {
    setImportKindWarning(null)
    pendingImportEntriesRef.current = null
  }

  async function confirmImportKindWarning() {
    const entries = pendingImportEntriesRef.current
    if (!entries) return
    setImportKindWarning(null)
    pendingImportEntriesRef.current = null
    setBusy(true)
    try {
      await runImportEntries(entries)
    } finally {
      setBusy(false)
    }
  }

  // 提交文本框内容:解析 → DeepSeek 类型预检 → 不一致时确认 → 逐条导入
  async function submitImportJson() {
    const text = importText.trim()
    if (!text) {
      showToast('请粘贴 JSON 内容,或点「从文件读取」')
      return
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(text)
    } catch {
      showToast('导入失败:不是合法的 JSON')
      return
    }
    if (!Array.isArray(parsed) || parsed.length === 0) {
      showToast('导入失败:JSON 需为非空数组,每项含 name / aliases / description')
      return
    }
    setBusy(true)
    try {
      const entries = parsed as ImportEntry[]
      const candidates = entries.map((entry, index) => ({
        index: index + 1,
        name: String(entry?.name ?? '').trim(),
        aliases: Array.isArray(entry?.aliases) ? entry.aliases.join(',') : String(entry?.aliases ?? ''),
        description: String(entry?.description ?? ''),
      }))
      const analysis = await classifyPresetKinds(candidates)
      const detected = new Map((analysis.kinds ?? []).map((result) => [result.index, result]))
      const rows: ImportKindWarning['rows'] = []
      for (let index = 0; index < entries.length; index++) {
        const entry = entries[index] ?? {}
        const intendedKind = toKind(entry.kind ?? entry.type ?? entry.category, importKind)
        const result = detected.get(index + 1)
        if (!result) continue
        const detectedKind = toKind(result.kind, intendedKind)
        if (detectedKind === intendedKind) continue
        rows.push({
          index: index + 1,
          name: String(entry.name ?? '').trim() || '(未命名)',
          intendedKind,
          detectedKind,
          reason: result.reason,
        })
      }
      if (rows.length > 0) {
        pendingImportEntriesRef.current = entries
        setImportKindWarning({ model: analysis.model || 'deepseek-chat', rows })
        return
      }
      await runImportEntries(entries)
    } catch (err) {
      showToast(errMsg(err, 'AI 类型检测失败,尚未导入任何数据'))
    } finally {
      setBusy(false)
    }
  }

  /* ---------- 角色详情左侧的资产库媒体栏 ---------- */

  function toggleLib() {
    hideImageHoverPreview()
    setLibOpen((v) => !v)
  }

  function positionImageHoverPreview(clientX: number, clientY: number) {
    imageHoverCursorRef.current = { x: clientX, y: clientY }
    const preview = imageHoverPreviewElRef.current
    if (!preview) return
    const gap = 18
    const padding = 10
    const width = preview.offsetWidth
    const height = preview.offsetHeight
    let x = clientX + gap
    let y = clientY + gap
    if (x + width + padding > window.innerWidth) x = clientX - width - gap
    if (y + height + padding > window.innerHeight) y = clientY - height - gap
    x = Math.min(Math.max(padding, x), Math.max(padding, window.innerWidth - width - padding))
    y = Math.min(Math.max(padding, y), Math.max(padding, window.innerHeight - height - padding))
    preview.style.setProperty('--image-preview-x', `${Math.round(x)}px`)
    preview.style.setProperty('--image-preview-y', `${Math.round(y)}px`)
  }

  function showImageHoverPreview(e: ReactMouseEvent<HTMLImageElement>, src: string, name: string) {
    if (!src) return
    imageHoverCursorRef.current = { x: e.clientX, y: e.clientY }
    setImageHoverPreview({ src, name })
    positionImageHoverPreview(e.clientX, e.clientY)
  }

  function moveImageHoverPreview(e: ReactMouseEvent<HTMLImageElement>) {
    positionImageHoverPreview(e.clientX, e.clientY)
  }

  function hideImageHoverPreview() {
    setImageHoverPreview(null)
  }

  // 主 hook 只向窄化预览组件提供回调 ref，不把 ref 对象交给页面视图。
  function setImageHoverPreviewEl(element: HTMLElement | null) {
    imageHoverPreviewElRef.current = element
    if (!element) return
    const cursor = imageHoverCursorRef.current
    positionImageHoverPreview(cursor.x, cursor.y)
  }

  function repositionImageHoverPreview() {
    const cursor = imageHoverCursorRef.current
    positionImageHoverPreview(cursor.x, cursor.y)
  }

  function applyAssetLibraryPanelPosition(x: number, y: number, persist: boolean) {
    const panel = assetLibraryPanelElRef.current
    const stage = panel?.parentElement
    if (!panel || !stage) return
    const padding = 8
    const maxX = Math.max(padding, stage.clientWidth - panel.offsetWidth - padding)
    const maxY = Math.max(padding, stage.clientHeight - panel.offsetHeight - padding)
    const next = {
      x: Math.round(Math.min(Math.max(x, padding), maxX)),
      y: Math.round(Math.min(Math.max(y, padding), maxY)),
    }
    assetLibraryPositionRef.current = next
    panel.style.setProperty('--asset-lib-x', `${next.x}px`)
    panel.style.setProperty('--asset-lib-y', `${next.y}px`)
    if (!persist) return
    try {
      localStorage.setItem(ASSET_LIBRARY_POSITION_KEY, JSON.stringify(next))
    } catch {
      // 本地存储不可用时位置仅在当前页面有效。
    }
  }

  // 首次打开仍位于左下；已有记录时恢复上次拖拽位置。
  function setAssetLibraryPanelEl(element: HTMLElement | null) {
    assetLibraryPanelElRef.current = element
    if (!element) return
    const stage = element.parentElement
    const position = assetLibraryPositionRef.current ?? {
      x: 14,
      y: Math.max(8, (stage?.clientHeight ?? element.offsetHeight + 22) - element.offsetHeight - 14),
    }
    applyAssetLibraryPanelPosition(position.x, position.y, false)
  }

  function onAssetLibraryPanelPointerDown(e: ReactPointerEvent<HTMLDivElement>) {
    if (e.button !== 0 || (e.target as HTMLElement).closest('button, input, select, textarea, a')) return
    const panel = assetLibraryPanelElRef.current
    if (!panel) return
    e.preventDefault()
    const position = assetLibraryPositionRef.current ?? { x: 14, y: 62 }
    assetLibraryPanelDragRef.current = {
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startX: position.x,
      startY: position.y,
    }
    panel.dataset.dragging = 'true'
    e.currentTarget.setPointerCapture(e.pointerId)
  }

  function onAssetLibraryPanelPointerMove(e: ReactPointerEvent<HTMLDivElement>) {
    const drag = assetLibraryPanelDragRef.current
    if (!drag || drag.pointerId !== e.pointerId) return
    e.preventDefault()
    applyAssetLibraryPanelPosition(
      drag.startX + e.clientX - drag.startClientX,
      drag.startY + e.clientY - drag.startClientY,
      false,
    )
  }

  function finishAssetLibraryPanelDrag(e: ReactPointerEvent<HTMLDivElement>) {
    const drag = assetLibraryPanelDragRef.current
    if (!drag || drag.pointerId !== e.pointerId) return
    assetLibraryPanelDragRef.current = null
    const panel = assetLibraryPanelElRef.current
    if (panel) panel.dataset.dragging = 'false'
    const position = assetLibraryPositionRef.current
    if (position) applyAssetLibraryPanelPosition(position.x, position.y, true)
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
  }

  // 按目录 + 搜索词加载;搜索为全库口径(后端语义),目录为直接子项
  async function loadLib(dir: string, q: string) {
    setLibLoading(true)
    try {
      const items = localProviderRef.current
        ? await listLocalLibraryAssets(dir, q)
        : await listAssets({ dir: dir || '*', q })
      setLibItems(items.filter((a) => isCharacterMediaKind(a.kind)))
    } catch (err) {
      showToast(errMsg(err, '读取资产库失败'))
    } finally {
      setLibLoading(false)
    }
  }

  function onLibQChange(q: string) {
    setLibQ(q)
    void loadLib(libDir, q)
  }

  function onLibDirChange(dir: string) {
    setLibDir(dir)
    void loadLib(dir, libQ)
  }

  const libViews = useMemo(() => libItems.map((asset) => ({
    id: asset.id,
    name: asset.name,
    dir: asset.dir,
    thumb: isLocalAsset(asset.id) ? (localUrls.get(asset.id) ?? '') : assetRawUrl(asset.id),
    kind: asset.kind,
    kindText: ASSET_KIND_TEXT[asset.kind],
  })), [libItems, localUrls])

  // 拖拽:把资产库媒体拖到右侧角色详情的媒体区
  function onLibDragStart(e: ReactDragEvent, id: string) {
    hideImageHoverPreview()
    e.dataTransfer.setData('text/preset-asset', id)
    e.dataTransfer.effectAllowed = 'copy'
  }

  function onImagesDragOver(e: ReactDragEvent) {
    if (e.dataTransfer.types.includes('text/preset-asset')) e.preventDefault()
  }

  function onImagesDrop(e: ReactDragEvent) {
    const id = e.dataTransfer.getData('text/preset-asset')
    if (!id) return
    e.preventDefault()
    addLibImage(id)
  }

  // 点击资产库媒体:先复制进角色分类目录并规范文件名,再挂到角色资料。
  function addLibImage(assetId: string) {
    if (charEditorOpen && current) {
      void attachAssetsToCharacter(current.id, [assetId])
      return
    }
    showToast('把媒体拖到画布上的角色卡上,即可加入 TA 的资料')
  }

  // 资产库媒体拖到画布节点上:按该角色分类目录归档后加入资料。
  function onNodeAssetDragOver(e: ReactDragEvent) {
    if (e.dataTransfer.types.includes('text/preset-asset')) {
      e.preventDefault()
      e.stopPropagation()
    }
  }

  function onNodeAssetDrop(e: ReactDragEvent, characterId: number) {
    const assetId = e.dataTransfer.getData('text/preset-asset')
    if (!assetId) return
    e.preventDefault()
    e.stopPropagation()
    void attachAssetsToCharacter(characterId, [assetId])
  }

  /* ---------- 角色编辑弹窗(名册条目 / 画布节点双入口) ---------- */

  function openCharEditor(id: number) {
    setSelectedId(id)
    setCharacterMediaAssetId(null)
    setCharacterViewId(null)
    setCharEditorOpen(true)
    // 进入编辑页即静默校正历史资产的真实目录/文件名;无需再到资产库手工重命名。
    void syncCharacterMediaFor(id, false)
  }

  function closeCharEditor() {
    setCharEditorOpen(false)
  }

  function toggleRoster() {
    setRosterOpen((v) => !v)
  }

  function applyRosterPanelPosition(x: number, y: number, persist: boolean) {
    const panel = rosterPanelElRef.current
    const stage = panel?.parentElement
    if (!panel || !stage) return
    const padding = 8
    const maxX = Math.max(padding, stage.clientWidth - panel.offsetWidth - padding)
    const maxY = Math.max(padding, stage.clientHeight - panel.offsetHeight - padding)
    const next = {
      x: Math.round(Math.min(Math.max(x, padding), maxX)),
      y: Math.round(Math.min(Math.max(y, padding), maxY)),
    }
    rosterPositionRef.current = next
    panel.style.setProperty('--roster-x', `${next.x}px`)
    panel.style.setProperty('--roster-y', `${next.y}px`)
    if (!persist) return
    try {
      localStorage.setItem(ROSTER_POSITION_KEY, JSON.stringify(next))
    } catch {
      // 本地存储不可用时位置仅在当前页面有效。
    }
  }

  // 主 hook 不向视图暴露 ref 对象，只提供回调式 DOM setter。
  function setRosterPanelEl(element: HTMLElement | null) {
    rosterPanelElRef.current = element
    if (!element) return
    const position = rosterPositionRef.current
    applyRosterPanelPosition(position.x, position.y, false)
  }

  function onRosterPanelPointerDown(e: ReactPointerEvent<HTMLDivElement>) {
    if (e.button !== 0 || (e.target as HTMLElement).closest('button, input, select, textarea, a')) return
    const panel = rosterPanelElRef.current
    if (!panel) return
    e.preventDefault()
    const position = rosterPositionRef.current
    rosterPanelDragRef.current = {
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startX: position.x,
      startY: position.y,
    }
    panel.dataset.dragging = 'true'
    e.currentTarget.setPointerCapture(e.pointerId)
  }

  function onRosterPanelPointerMove(e: ReactPointerEvent<HTMLDivElement>) {
    const drag = rosterPanelDragRef.current
    if (!drag || drag.pointerId !== e.pointerId) return
    e.preventDefault()
    applyRosterPanelPosition(
      drag.startX + e.clientX - drag.startClientX,
      drag.startY + e.clientY - drag.startClientY,
      false,
    )
  }

  function finishRosterPanelDrag(e: ReactPointerEvent<HTMLDivElement>) {
    const drag = rosterPanelDragRef.current
    if (!drag || drag.pointerId !== e.pointerId) return
    rosterPanelDragRef.current = null
    const panel = rosterPanelElRef.current
    if (panel) panel.dataset.dragging = 'false'
    const position = rosterPositionRef.current
    applyRosterPanelPosition(position.x, position.y, true)
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
  }

  /* ---------- 资产库媒体选择器 ---------- */

  async function loadPicker(dir: string, q: string) {
    setPickerLoading(true)
    try {
      const items = localProviderRef.current
        ? await listLocalLibraryAssets(dir, q)
        : await listAssets({ dir: dir || '*', q })
      // 画布新建角色/参考图仍只接受图片;角色编辑入口可选择图片、音频、视频。
      const media = pickIntentRef.current.kind === 'char-images'
        ? items.filter((a) => isCharacterMediaKind(a.kind))
        : items.filter((a) => a.kind === 'img')
      setPickerItems(media)
    } catch (err) {
      showToast(errMsg(err, '读取资产库失败'))
    } finally {
      setPickerLoading(false)
    }
  }

  function onPickerDirChange(dir: string) {
    setPickerDir(dir)
    void loadPicker(dir, pickerQ)
  }

  // 编辑弹窗入口 = 给当前角色加形象;右键插入走 openPickerRaw(保留已设的用途)
  function openPicker() {
    pickIntentRef.current = { kind: 'char-images', x: 0, y: 0 }
    openPickerRaw()
  }

  function openPickerRaw() {
    setPickerOpen(true)
    setPickerSel(new Set())
    setPickerQ('')
    void loadPicker(pickerDir, '')
    // 目录树顺带刷新(上传可能新建了目录)
    if (localProviderRef.current) {
      void refreshLocalAssetPanels()
    } else {
      fetchAssetTree()
        .then((tree) => {
          setAssetDirs(flattenAssetDirs(tree, 0))
          setAssetTree(tree)
        })
        .catch(() => {})
    }
  }

  function closePicker() {
    setPickerOpen(false)
  }

  function onPickerQChange(q: string) {
    setPickerQ(q)
    void loadPicker(pickerDir, q)
  }

  function togglePickerItem(id: string) {
    setPickerSel((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function confirmPicker() {
    finishPicker([...pickerSel])
  }

  // 双击某张图片 = 立即以这一张确认(不依赖勾选状态)
  function onPickerItemDoubleClick(id: string) {
    finishPicker([id])
  }

  function finishPicker(ids: string[]) {
    setPickerOpen(false)
    const intent = pickIntentRef.current
    if (ids.length === 0) return
    if (intent.kind === 'char-images') {
      if (current) void attachAssetsToCharacter(current.id, ids)
      return
    }
    // 右键插入:逐张落到触发点,多张按 36px 级联错开
    void (async () => {
      try {
        for (let i = 0; i < ids.length; i++) {
          const off = i * 36
          if (intent.kind === 'canvas-char') {
            const asset = pickerItems.find((a) => a.id === ids[i])
            await createCharacterFromAsset(ids[i], asset?.name ?? '新角色', intent.x + off, intent.y + off)
          } else {
            await insertRefImageAt(ids[i], intent.x + off, intent.y + off)
          }
        }
        showToast(intent.kind === 'canvas-char' ? `已插入 ${ids.length} 个新角色` : `已插入 ${ids.length} 张参考图`)
      } catch (err) {
        showToast(errMsg(err, '插入失败'))
      }
    })()
  }

  const pickerViews = useMemo(() => pickerItems.map((asset) => ({
    id: asset.id,
    name: asset.name,
    dir: asset.dir,
    thumb: isLocalAsset(asset.id) ? (localUrls.get(asset.id) ?? '') : assetRawUrl(asset.id),
    kind: asset.kind,
    kindText: ASSET_KIND_TEXT[asset.kind],
    selected: pickerSel.has(asset.id),
  })), [localUrls, pickerItems, pickerSel])

  return {
    loading, busy, toast,
    // 站内确认弹层
    confirmBox, confirmOk, confirmCancel,
    // 关系图
    graphNodes, graphEdgeViews, relEditView,
    setGraphWorldEl, setGraphWrapEl, setGhostLinkEl, graphNodeElRef, graphEdgeElRef, graphChipElRef,
    onRosterDragStart, onGraphDragOver, onGraphDrop, onGraphNodeMouseDown, onLinkHandleMouseDown,
    onGraphCanvasMouseDown, graphZoomPct, graphZoomIn, graphZoomOut, graphZoomReset,
    unplacedCount: unplacedCharacters.length, arrangingUnplaced, arrangeUnplacedCharacters,
    onNodeImgLoad, onNodeAssetDragOver, onNodeAssetDrop,
    editRelationById, setRelEditField, closeRelEdit, saveRelation, removeRelation,
    // 无限画布 / 参考图 / 右键菜单 / 连线模式 / 主形象弹层
    graphFitAll, refImageViews, refImgElRef, onRefImgMouseDown,
    graphMenu, graphMenuElRef, closeGraphMenu, onGraphContextMenu, onGraphDoubleClick,
    menuInsert, menuEditCharacter, menuStartLink, menuPickPrimary,
    menuRemoveFromCanvas, menuDeleteCharacter, menuDeleteRefImage,
    // 右键新建空白角色 / 名册与资产库右键 / JSON 导入
    menuNewCharacter, quickNew, setQuickNewField, setQuickNewKind, closeQuickNew, saveQuickNew,
    onRosterContextMenu, onLibContextMenu, menuRenameLibAsset, menuDeleteLibAsset,
    renameBox, setRenameBoxName, closeRenameBox, saveRenameBox,
    // JSON 导入弹层:粘贴文本 / 从文件读取 / 默认分类
    importOpen, importText, importKind, importReport, openImportJson, closeImportJson, setImportJsonText,
    setImportJsonKind, pickImportJsonFile, onImportJsonFile, submitImportJson,
    importKindWarning, cancelImportKindWarning, confirmImportKindWarning,
    // 分类目录设置(人物 / 场景 / 道具的保存目标:平台服务器 / 本地目录;子目录下拉选择)
    kindDirs, dirSettingsOpen, openDirSettings, closeDirSettings, setKindDirSource, setKindDirPath,
    localSupported, localName, localDirs, connectLocalDir,
    dirPickKind, dirTreeExpanded, beginDirPick, toggleDirNode, pickDirNode, dirTreeFor, syncAllCharacterMedia,
    linkMode: pendingLinkFrom !== null,
    primaryPickView, closePrimaryPick, pickPrimaryImage,
    // 角色编辑弹窗与悬浮面板
    charEditorOpen, openCharEditor, closeCharEditor, rosterOpen, toggleRoster,
    setRosterPanelEl, onRosterPanelPointerDown, onRosterPanelPointerMove,
    finishRosterPanelDrag,
    // 提示词
    categories, promptCategory, setPromptCategory, promptQ, setPromptQ, promptViews,
    promptForm, promptFormCounts,
    newPrompt, editPrompt, onPromptField, closePromptForm, savePromptForm,
    addPromptExtra, removePromptExtraAt, onPromptExtraField,
    removePrompt, copyPrompt, copyPromptExtraAt, togglePromptExpand,
    promptDetailView, openPromptView, closePromptView,
    // 角色卡
    rosterViews, rosterGroups, rosterView, changeRosterSort, changeRosterPriority,
    bulkCopyOpen, bulkCopyRunning, bulkCopyKinds, bulkCopyCounts, bulkCopyTotal,
    openBulkCopy, closeBulkCopy, toggleBulkCopyKind, copySelectedCharacterCards,
    detailView, characterQ, setCharacterQ, newCharacter, setSelectedId,
    characterView, characterMediaView, openCharacterView, closeCharacterView,
    openCharacterMedia, closeCharacterMedia, copyCharacterData,
    copyCharacterMedia, copyCharacterMediaById, copyCharacterMediaAddress,
    characterCollectionViews, characterCollection, allCharacterCollections,
    currentCharacterCollectionView, characterCollectionBarOpen, toggleCharacterCollectionBar,
    selectCharacterCollection, collectionNewOpen, collectionDraft, setCollectionDraft,
    collectionRenaming, canManageCollection: characterCollection !== '*' && characterCollection !== '',
    openCollectionNew, openCollectionRename, removeCurrentCollection, closeCollectionNew, saveCollectionNew,
    commitName, commitDescription, changeCharacterKind, changeCharacterCollection,
    aliasDraft, setAliasDraft, addAlias, removeAlias, removeCharacter,
    // 形象与媒体(归档 / 上传 / 剪贴板粘贴)
    setPrimaryImage, removeImage, commitImageNote, syncCharacterMedia, pickUploadImages, onUploadInput,
    onEditorPaste, pasteMediaFromClipboard,
    // 资产库图片栏(多级目录导航)
    libOpen, toggleLib, libQ, onLibQChange, libViews, libLoading,
    setAssetLibraryPanelEl, onAssetLibraryPanelPointerDown, onAssetLibraryPanelPointerMove,
    finishAssetLibraryPanelDrag,
    imageHoverPreview, showImageHoverPreview, moveImageHoverPreview, hideImageHoverPreview,
    setImageHoverPreviewEl, repositionImageHoverPreview,
    libDir, onLibDirChange, assetDirs, pickerDir, onPickerDirChange,
    onLibDragStart, onImagesDragOver, onImagesDrop, addLibImage,
    // 资产库选择器
    pickerOpen, openPicker, closePicker, pickerQ, onPickerQChange, pickerViews, pickerLoading,
    togglePickerItem, confirmPicker, onPickerItemDoubleClick,
  }
}
