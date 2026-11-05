// File System Access API 的补充声明(TS 内置 DOM 类型未包含这些实验性 API)。
// 仅 Chrome / Edge 桌面版支持,运行时需先做特性检测。

interface Window {
  showSaveFilePicker?(options?: {
    id?: string
    suggestedName?: string
    types?: { description?: string; accept: Record<string, string[]> }[]
  }): Promise<FileSystemFileHandle>
  showDirectoryPicker(options?: {
    mode?: 'read' | 'readwrite'
    id?: string
  }): Promise<FileSystemDirectoryHandle>
}

// 目录句柄的授权查询/申请(存入 IndexedDB 的句柄跨会话恢复时使用)
interface FileSystemHandle {
  queryPermission?(descriptor?: { mode?: 'read' | 'readwrite' }): Promise<PermissionState>
  requestPermission?(descriptor?: { mode?: 'read' | 'readwrite' }): Promise<PermissionState>
}
