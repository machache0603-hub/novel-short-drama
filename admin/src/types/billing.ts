// 与后端 rating 契约保持一致；金额均为每元 1,000,000 个整数单位。
export interface PriceDescription { status: string; label: string; detail?: string; versionId?: string; scope?: string; legacy?: boolean }
export interface PriceCondition { field: string; op: string; values: string[] }
export interface PriceItem { id: string; metric: string; basis: number; rateMicros: number; step?: number; minimum?: number; conditions?: PriceCondition[] }
export interface ChargePolicy { success: string; storageFailure: string; auxiliary: string; quantityRounding: string; settlementRounding: string; reservationRounding: string }
export interface PriceVersion { id: string; subject: string; scope: string; kind: string; currency: string; schema: number; semantics: string; items: PriceItem[]; policy: ChargePolicy; domains?: Record<string, string[]>; legacy?: boolean; legacyMode?: string; createdAt?: string; publishedAt?: string }
export interface BillingMetric { id: string; unit: string; sources: string[]; aggregation: string; includes?: string[] }
export interface PriceCandidate { id: string; model: string; metrics: string[]; active: boolean; reason?: string }
export interface PriceOffering { subject: string; kind: string; model: string; title: string; scope: string; metrics: string[]; domains?: Record<string, string[]>; candidates?: PriceCandidate[]; legacy?: PriceVersion; compatibility?: string }
export interface PriceRow { offering: PriceOffering; draft?: PriceVersion; revision: string; published?: PriceVersion; description: PriceDescription }
export interface BillingLine { itemId: string; metric: string; actualQuantity: number; billableQuantity: number; basis: number; rateMicros: number; exactMicros: string; amountMicros: number }
export interface BillingResult { versionId: string; semantics: string; lines: BillingLine[]; totalMicros: number; status: string; reasons?: string[]; fingerprint: string }
export interface PriceEvaluation { version: PriceVersion; specification: Record<string, string>; quantities: Record<string, number>; reserve: boolean }
export interface BillingFact { operationId: string; invocationId: string; attemptId: string; metric: string; quantity: number; source: string; receiptId: string; version: number; kind: string; final: boolean }
export interface BillingQuote { estimateKnown?: boolean; id: string; operationId: string; invocationId: string; subject: string; version: PriceVersion; specification: Record<string, string>; expected: Record<string, number>; estimatedMicros: number; reservedMicros: number; authorizedMicros: number; executionFingerprint?: string; fingerprint: string }
export interface BillingRecord { id: string; userId: number; label: string; settlement: BillingSettlement; createdAt: string; updatedAt: string; dispatchIntent: boolean; dispatchAllowed: boolean; finished: boolean; pendingActions: number; fingerprint?: string; effectiveAuthorizedMicros?: number; additionalRequiredMicros?: number; authorizations?: { amountMicros: number; createdAt: string }[] }
export interface BillingRecordPage { list: BillingRecord[]; total: number; page: number; pageSize: number }
export interface BillingCost { status: string; referenceMicros?: number; estimatedMicros?: number; actualMicros?: number; channel?: string; model?: string; result?: BillingResult }
export interface BillingSettlement { operationId: string; invocationId: string; attemptId: string; purpose: string; payer: string; quote?: BillingQuote; facts?: BillingFact[]; result?: BillingResult; executionStatus: string; usageStatus: string; eligibility: string; status: string; reviewReason?: string; cost?: BillingCost }
