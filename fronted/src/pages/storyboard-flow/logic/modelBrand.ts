import minimaxIcon from '../../../assets/model-brands/minimax.ico'
import seedIcon from '../../../assets/model-brands/seed.ico'

export function modelBrandIcon(model: string) {
  if (/minimax|海螺/i.test(model)) return minimaxIcon
  if (/seedance|seedream|字节/i.test(model)) return seedIcon
  return undefined
}
