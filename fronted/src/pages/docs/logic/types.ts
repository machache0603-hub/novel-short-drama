import type { Route } from '../../../hooks/useHashRoute'

export interface DocSection {
  id: string
  title: string
  intro: string
  steps?: string[]
  tips?: string[]
  note?: string
  example?: { label: string; code: string }
  shortcuts?: { keys: string; action: string }[]
}

export interface DocTopic {
  id: string
  title: string
  summary: string
  description: string
  route?: Exclude<Route, 'auth' | 'docs'>
  keywords: string[]
  sections: DocSection[]
}
