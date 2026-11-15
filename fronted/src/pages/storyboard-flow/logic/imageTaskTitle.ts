import type { FlowNode } from './types'

type SubjectKind = '人物' | '场景' | '道具'
interface Subject { kind: SubjectKind; name: string }
const sceneEnd = /(?:街景|内景|外景|夜景|大堂|大厅|房间|卧室|书房|厨房|院子|庭院|街道|街头|古镇|小镇|城镇|村庄|村落|山谷|森林|竹林|树林|花园|花田|海边|海滩|沙滩|湖边|河边|山顶|广场|车站|机场|学校|教室|医院|咖啡馆|图书馆|酒馆|客栈|药铺|店铺|宫殿|城堡|走廊|长廊|阁|殿|楼|寺|庙|镇|村|街|巷)$/u
const technical = /^(?:画质|画风|风格|比例|分辨率|尺寸|质量|色彩|光线|灯光|镜头|构图|背景|负面|正向|提示词|参考|图\s*\d|图片|人物|角色|主体|场景|环境|画面|模型|保持|不要|禁止|避免|不需要|无需|无人物|无角色|无|空|未知|未指定|未确定|待定|待确认|不是|不确定|谁|什么|哪里|哪儿|哪个|默认|自动|\d|[1248]k\b|3d\b|cg\b|hd\b|high\b|low\b)/iu
// A requested picture format is not a subject name, even with view/style words.
const pictureType = /^(?:(?:人物|角色|正面|侧面|背面|全身|半身|单人|高清|超高清|精细|精致|高精度|高质量|写实|古风)\s*(?:的\s*)?)*(?:肖像(?:图|画)?|人像(?:图|画)?|立绘图?|三视图|头像图?|全身像|半身像|设计图|设定图|展示图|形象图|特写图?)$/u
const pictureQualifier = /^(?:(?:正面|侧面|背面|全身|半身|单人|高清|超高清|精细|精致|高精度|高质量|写实|古风)\s*)+$/u
const unnamedPerson = /^(?:人|他|她|他们|她们|此人|这人|该人物|该角色|图(?:片)?中(?:的)?(?:人物|角色))$/u

// This is a local, conservative title hint, not a second generation request.
// Unknown reference tokens and asset IDs must never become a visible title.
function cleanName(value: string): string {
  const name = value.trim().replace(/^(?:[#*\-•]+\s*|\d+[.、)]\s*)/u, '').replace(/^(?:一张|一幅|一位|一名|一个|一把|一柄|一件|一盏|一枚|一只|一套|这位|这名|这个|这件|无人的|无人)/u, '')
    .split(/[，,。；;！!？?\n:：]/u)[0].replace(/^[\s“”"'「」『』【】]+|[\s“”"'「」『』【】]+$/gu, '').replace(/的$/u, '').trim()
  if (!name || /^(?:图|道具|物品|空镜|全景图)$/u.test(name) || pictureType.test(name) || pictureQualifier.test(name) || unnamedPerson.test(name) || technical.test(name) || /(?:https?:|www\.|[/\\]|\.[a-z0-9]{2,5}\b|[a-f\d]{12,}|\b(?:asset|task|imgtask|node)[_-])/iu.test(name)) return ''
  if (!/[\p{L}]/u.test(name) || Array.from(name).length > 64) return ''
  return name
}

function subject(kind: SubjectKind, value: string): Subject | undefined {
  const name = cleanName(value)
  return name ? { kind, name } : undefined
}

function subjectKind(label: string): SubjectKind {
  if (/^(?:场景|地点)/u.test(label)) return '场景'
  return /^(?:道具|物品)/u.test(label) ? '道具' : '人物'
}

// Match complete clauses, not a character/prop named inside reference notes or
// a negated sentence. Both natural language and colon-style metadata work.
function declaredSubject(text: string, preferredKind?: SubjectKind): Subject | undefined {
  const fields = /(?:^|[\n，,。；;！!？?])\s*(?:[#*\-•]\s*)*(?:(?:这个|这位|这件|该|本次(?:生成)?的?|画面中的|这张图中的)\s*)?(?:【\s*)?(场景名称|场景名|人物姓名|人物名称|人物名|角色姓名|角色名称|角色名|道具名称|道具名|物品名称|物品名|姓名|地点|场景|人物|角色|道具|物品)\s*(?:】\s*)?(?:[:：]|(?:是|为|叫做|叫|名叫|名为)\s*[:：]?)\s*([^\n，,。；;！!？?]+)/gu
  for (const match of text.matchAll(fields)) {
    const result = subject(subjectKind(match[1]), match[2])
    if (result && (!preferredKind || result.kind === preferredKind)) return result
  }
  // Names stated in ordinary prose need no surname dictionary. Keep the clause
  // boundary so names mentioned only inside reference/background notes stay out.
  const people = /(?:^|[\n，,。；;！!？?])\s*(?:[#*\-•]\s*)*(?:这个人|此人|这人|这位(?:人物|角色|男人|女人|男子|女子|少年|少女|老人|老者|青年)?|这名(?:人物|角色|男人|女人|男子|女子|少年|少女|老人|老者|青年))\s*(?:的?\s*(?:姓名|名字)\s*(?:[:：]|(?:是|为|叫做|叫|名叫|名为)\s*[:：]?)|(?:叫做|叫|名叫|名为)\s*[:：]?)\s*([^\n，,。；;！!？?]+)/gu
  for (const match of text.matchAll(people)) {
    const result = subject('人物', match[1])
    if (result) return result
  }
}

function looksLikePerson(name: string, allowName = false): boolean {
  if (/(?:猫|狗|鸟|兔|狐狸|汽车|列车|火车|马车|飞机|轮船)$/u.test(name)) return false
  return /(?:少女|少年|女子|男子|女人|男人|女孩|男孩|老人|老者|青年|剑客|侠客|侍者|店主|掌柜|公主|将军|书生)$/u.test(name)
    || allowName && /^(?:欧阳|司马|诸葛|上官|南宫|慕容|[赵钱孙李周吴郑王冯陈朱沈杨许苏林陆顾秦白刘张何唐宋叶楚萧江程谢徐袁黄])\p{Script=Han}{1,3}$/u.test(name)
}

function requestedBodies(text: string): string[] {
  const bodies: string[] = []
  for (const match of text.matchAll(/(?:生成|绘制|创作|画出|制作|设计|描绘)\s*([^。！？!?\n；;]{1,160})/gu)) {
    const before = text.slice(0, match.index).split(/[。！？!?\n；;，,]/u).at(-1) ?? ''
    if (/(?:不要|禁止|避免|不需要|无需|不必|不再)/u.test(before) || /不\s*$/u.test(before)) continue
    bodies.push(match[1].split(/[，,]/u)[0].replace(/^(?:一张|一幅|一个|一位|一名|一件|一把|一柄|一盏|一枚|一只|一套)/u, '').trim())
  }
  return bodies
}

function requestedSubject(bodies: string[]): Subject | undefined {
  for (const body of bodies) {
    if (pictureType.test(body)) continue
    const declared = declaredSubject(body)
    if (declared) return declared
    const namedPerson = /^(?:人物|角色)\s*[:：]?\s*(.+?)(?:的)?(?:三视图|(?:全身|半身)?(?:立绘|肖像|人像)图?)/u.exec(body)
    if (namedPerson) { const result = subject('人物', namedPerson[1]); if (result) return result }
    const person = /^(.+?)(?:的)?(?:(?:人物|角色)(?:三视图|设计|(?:全身|半身)?(?:立绘|肖像|人像)图?)|(?:全身|半身)?(?:人像|肖像)图?)/u.exec(body)
    if (person) { const result = subject('人物', person[1]); if (result) return result }
    const scene = /^(.+?)(?:的)?(?:场景图|环境图|场景|空镜|俯视图|全景图)/u.exec(body)
    if (scene) { const result = subject('场景', scene[1]); if (result) return result }
    const prop = /^(.+?)(?:的)?(?:道具三视图|道具设计图|道具设定图|道具展示图|道具图|道具设计|道具设定)/u.exec(body)
    if (prop) { const result = subject('道具', prop[1]); if (result) return result }
    const labeled = /^(人物|角色|场景|道具|物品)\s*[:：]?\s*(.+)/u.exec(body)
    if (labeled) {
      const name = labeled[2].replace(/(?:的)?(?:人物三视图|角色三视图|全身立绘图?|半身立绘图?|场景图|环境图|道具设计图|道具设定图|道具展示图|三视图|设计图|设定图|展示图|肖像图?|人像图?|立绘图?|特写图?|空镜|全景图)$/u, '')
      const result = subject(subjectKind(labeled[1]), name)
      if (result) return result
    }
    const described = descriptiveSubject(body.split(/[，,]/u)[0])
    if (described) return described
  }
}

function descriptiveSubject(text: string): Subject | undefined {
  const person = /^(.{2,24}?)(?:站在|站立|坐在|走在|身穿|穿着|手持|全身立绘|半身立绘|立绘|三视图)/u.exec(text.trim())
  if (person && looksLikePerson(cleanName(person[1]), true)) { const result = subject('人物', person[1]); if (result) return result }
  const place = cleanName(text).replace(/(?:内|外|中|里)$/u, '')
  if (/(?:正在|驶过|驶入|站在|走在|坐在|跑向)/u.test(place)) return
  if (sceneEnd.test(place)) return subject('场景', place)
  const character = cleanName(text)
  if (looksLikePerson(character)) return subject('人物', character)
}

function imagePromptSubject(prompt: string): Subject | undefined {
  const text = prompt.replace(/\{\{[^{}]*\}\}/gu, ' ').replace(/https?:\/\/\S+/giu, ' ')
  // A requested subject wins over the background and supplementary cast notes.
  const main = text.split(/(?:【\s*(?:角色|人物|场景|道具|物品|参考)资料\s*】|(?:角色|人物|场景|道具|物品|参考)资料\s*[:：])/u)[0]
  const requests = requestedBodies(main)
  // "Generate a portrait" identifies the kind, not a name. In that case a
  // background location must not win over a later explicit character name.
  const preferredKind = requests.some(body => pictureType.test(body) && /人物|角色|肖像|人像|立绘|头像|全身像|半身像/u.test(body)) ? '人物' : undefined
  let chosen = requestedSubject(requests) ?? declaredSubject(main, preferredKind)
  if (!chosen) {
    const sections = /【\s*(场景|人物|角色|道具|物品)(?:名称|姓名|名|设定|设置|描述)?\s*】\s*([^【]+)/gu
    for (const match of main.matchAll(sections)) {
      if (preferredKind && subjectKind(match[1]) !== preferredKind) continue
      const firstLine = match[2].split('\n').map(line => line.trim()).find(Boolean) ?? ''
      chosen = subject(subjectKind(match[1]), firstLine)
      if (chosen) break
    }
  }
  if (!chosen) {
    for (const match of main.matchAll(/【([^【】\n]+)】/gu)) {
      const candidate = descriptiveSubject(match[1])
      chosen = candidate && (!preferredKind || candidate.kind === preferredKind) ? candidate : undefined
      if (chosen) break
    }
  }
  if (!chosen) {
    for (const line of main.split(/[\n。；;]/u)) {
      const candidate = descriptiveSubject(line.split(/[，,]/u)[0])
      chosen = candidate && (!preferredKind || candidate.kind === preferredKind) ? candidate : undefined
      if (chosen) break
    }
  }
  return chosen
}

export function imagePromptSubjectKind(prompt: string): SubjectKind | undefined {
  return imagePromptSubject(prompt)?.kind
}

export function imagePromptTitle(prompt: string): string {
  const chosen = imagePromptSubject(prompt)
  if (!chosen) return ''
  const name = Array.from(chosen.name)
  return name.length > 19 ? `${name.slice(0, 18).join('')}…` : chosen.name
}

export function imageTaskTitle(node: Pick<FlowNode, 'title' | 'role' | 'imageDisplayOnly' | 'mediaDisplayOnly' | 'titleSource'>, prompt: string): string {
  if (node.role !== 'image' || node.imageDisplayOnly || node.mediaDisplayOnly) return ''
  if (node.titleSource === 'user' || node.titleSource !== 'auto' && node.title.trim()) return ''
  if (!/^(?:图片|图片块|图片 [1-9]\d*)?$/u.test(node.title.trim())) return ''
  return imagePromptTitle(prompt)
}
