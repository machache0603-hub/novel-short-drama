import type { SyntheticEvent } from 'react'
export function stopImageActionEvent(event: SyntheticEvent) { event.stopPropagation() }

export const IMAGE_ACTIONS = [
 { id:'edit', label:'智能改图', icon:'edit' }, { id:'expand', label:'扩图', icon:'expand' },
 { id:'enhance', label:'智能超清', icon:'enhance' }, { id:'cutout', label:'抠图', icon:'cutout' },
 { id:'angles', label:'多角度', icon:'angles' },
] as const
export const IMAGE_PRESETS = [
 { id:'overhead', label:'场景俯视图' }, { id:'storyboard', label:'连续分镜图' },
 { id:'cameras', label:'多机位九宫格' }, { id:'character', label:'人物三视图' },
 { id:'face', label:'面部三视图' }, { id:'product', label:'产品三视图' },
] as const
export const IMAGE_ACTION_PROMPTS: Record<string,string> = {
 edit:'', expand:'向画面四周自然扩展参考图，保持原主体、画面风格、光线和透视一致。',
 enhance:'提升参考图的清晰度与细节，保持主体身份、构图、色彩和风格不变，不添加新元素。',
 cutout:'提取参考图中的主体，去掉背景，保留完整边缘和细节，输出透明背景图片。',
 angles:'保持参考图主体的身份、服装与风格一致，生成不同观察角度的展示图。',
 overhead:'将参考场景转换为俯视构图，保持空间结构、主体和风格一致。',
 storyboard:'依据参考图创作连续分镜图，保持角色、场景与视觉风格一致。',
 cameras:'依据参考图生成多机位九宫格，分别展示不同景别和观察角度，保持主体与场景一致。',
 character:'依据参考人物制作正面、侧面和背面三视图，保持面貌、服装和身材比例一致。',
 face:'依据参考人物制作面部正面、侧面和四分之三角度三视图，保持身份和风格一致。',
 product:'依据参考产品制作正面、侧面和背面三视图，保持产品结构、材质和颜色一致。',
}

export const IMAGE_EDIT_TOOLS = [
 { id: 'erase', label: '消除笔' }, { id: 'crop', label: '构图' },
 { id: 'grid', label: '宫格切分' }, { id: 'annotate', label: '标注' },
 { id: 'describe', label: '提示词反推' },
] as const
