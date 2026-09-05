// 远程服务器路径工具:绝对路径 ↔「相对工作根目录」路径的互转。
// 根目录可能就是 /,拼接与剥离时的斜杠要单独处理,否则会出现 // 或剥不干净。

// remoteJoin 把相对路径接到根目录上(rel 为空则返回根目录本身)
export function remoteJoin(root: string, rel: string): string {
  const base = root === '/' ? '' : root.replace(/\/+$/, '')
  const sub = rel.replace(/^\/+/, '')
  if (!sub) return base || '/'
  return `${base}/${sub}`
}

// remoteRel 把绝对路径转为相对根目录的路径(不在根目录下则原样返回)
export function remoteRel(root: string, abs: string): string {
  const base = root === '/' ? '' : root.replace(/\/+$/, '')
  if (!base) return abs.replace(/^\/+/, '')
  if (abs === base) return ''
  if (abs.startsWith(`${base}/`)) return abs.slice(base.length + 1)
  return abs
}

// remoteParent 上级目录(根目录的上级仍是根目录)
export function remoteParent(p: string): string {
  const i = p.replace(/\/+$/, '').lastIndexOf('/')
  return i <= 0 ? '/' : p.slice(0, i)
}

export interface PathCrumb {
  name: string
  path: string
}

// pathCrumbs 把绝对路径拆成可点击的面包屑,首项固定为根目录
export function pathCrumbs(p: string): PathCrumb[] {
  const crumbs: PathCrumb[] = [{ name: '/', path: '/' }]
  let cur = ''
  for (const seg of p.split('/')) {
    if (!seg) continue
    cur += `/${seg}`
    crumbs.push({ name: seg, path: cur })
  }
  return crumbs
}
