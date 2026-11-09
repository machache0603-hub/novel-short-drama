type LeaveGuard = (proceed: () => void) => void
let guard: LeaveGuard | undefined

export function registerRouteLeaveGuard(next: LeaveGuard) {
  guard = next
  return () => { if (guard === next) guard = undefined }
}

export function requestRouteLeave(proceed: () => void) {
  if (guard) guard(proceed)
  else proceed()
}
