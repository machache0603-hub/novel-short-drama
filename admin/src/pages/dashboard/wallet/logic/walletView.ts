import type { PillTone } from '../../../../components/StatusPill'
import type { CodeStateKey } from '../../../../utils/money'

export function stateTone(state: CodeStateKey): PillTone {
  return state === 'unused' ? 'success' : state === 'redeemed' ? 'accent' : 'neutral'
}
