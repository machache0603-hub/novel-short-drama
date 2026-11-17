export function billingHref(filters: Record<string, string>) { return `#/billing?${new URLSearchParams(filters)}` }
