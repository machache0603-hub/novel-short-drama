import { lazy } from 'react'

// 主页面按 hash 路由拆包，避免编辑器、工作流与资产库同时进入首屏。
export const WorkbenchPage = lazy(() => import('../pages/workbench'))
export const StoryboardFlowPage = lazy(() => import('../pages/storyboard-flow'))
export const AssetsPage = lazy(() => import('../pages/assets'))
export const PresetsPage = lazy(() => import('../pages/presets'))
export const CharactersPage = lazy(() => import('../pages/presets/characters'))
export const DocsPage = lazy(() => import('../pages/docs'))
export const ApiAccessPage = lazy(() => import('../pages/api-access'))
