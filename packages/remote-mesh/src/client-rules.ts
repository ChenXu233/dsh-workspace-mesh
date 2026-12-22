/**
 * Pure rules for the settings page: minute-unit lease fields, cross-field
 * validation matching `dispatch.ts`, config payload assembly and connection
 * link previews (secret never leaves the wire input).
 *
 * Zero runtime imports and no DOM-only globals so node:test runs this module
 * directly while the browser bundle inlines it.
 */

export type LinkKind = 'pair' | 'hub' | 'unknown'

export type LeaseFailureReason = 'positive' | 'order' | 'leaseOwner'

export type LeaseValidation =
  | { readonly ok: true, readonly leaseMs: number, readonly timeoutMs: number, readonly suggestedLeaseMin: number }
  | { readonly ok: false, readonly reason: LeaseFailureReason, readonly suggestedLeaseMin: number }

export interface ConfigDraftResult {
  readonly ok: boolean
  readonly payload: Record<string, unknown>
  readonly reason?: LeaseFailureReason
  readonly suggestedLeaseMin?: number
}

export interface LinkPreview {
  readonly kind: 'pair' | 'hub'
  readonly nodeId: string
  readonly url: string
  readonly sameOrigin: boolean
  readonly isHttp: boolean
}

export function minutesFromMs(ms: unknown): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return ''
  return String(Math.round((ms / 60_000) * 100) / 100)
}

export function minutesToMs(text: string): number | undefined {
  const trimmed = text.trim()
  if (!/^\d+(?:\.\d+)?$/u.test(trimmed)) return undefined
  const value = Number(trimmed)
  if (!Number.isFinite(value) || value <= 0) return undefined
  const ms = Math.round(value * 60_000)
  return Number.isInteger(ms) && ms > 0 ? ms : undefined
}

/** `leaseMs` must exceed `dispatchTimeoutMs` so a lease outlives its wait. */
export function validateLeaseTimeout(leaseMinText: string, timeoutMinText: string): LeaseValidation {
  const leaseMs = minutesToMs(leaseMinText)
  const timeoutMs = minutesToMs(timeoutMinText)
  const timeoutMin = Number(timeoutMinText)
  const suggested = Number.isFinite(timeoutMin) && timeoutMin > 0
    ? Math.ceil(timeoutMin * 1.5 * 10) / 10
    : 15
  if (leaseMs === undefined || timeoutMs === undefined) {
    return { ok: false, reason: 'positive', suggestedLeaseMin: Math.max(suggested, 15) }
  }
  if (leaseMs <= timeoutMs) {
    return { ok: false, reason: 'order', suggestedLeaseMin: suggested }
  }
  return { ok: true, leaseMs, timeoutMs, suggestedLeaseMin: suggested }
}

/**
 * Convert touched settings fields into a POST body (milliseconds on the wire).
 * `transport` is never emitted: its only mode is `auto` and it is restart-only.
 */
export function validateConfigDraft(
  dirty: Record<string, unknown>,
  served: Record<string, unknown>,
): ConfigDraftResult {
  const payload: Record<string, unknown> = {}
  const touchesLease = dirty.leaseMs !== undefined || dirty.dispatchTimeoutMs !== undefined
  if (touchesLease) {
    const leaseText = dirty.leaseMs !== undefined ? String(dirty.leaseMs) : minutesFromMs(served.leaseMs)
    const timeoutText = dirty.dispatchTimeoutMs !== undefined ? String(dirty.dispatchTimeoutMs) : minutesFromMs(served.dispatchTimeoutMs)
    const checked = validateLeaseTimeout(leaseText, timeoutText)
    if (!checked.ok) return { ok: false, payload: {}, reason: checked.reason, suggestedLeaseMin: checked.suggestedLeaseMin }
    payload.leaseMs = checked.leaseMs
    payload.dispatchTimeoutMs = checked.timeoutMs
  }
  if (dirty.leaseOwner !== undefined) {
    const owner = String(dirty.leaseOwner).trim()
    if (owner === '') return { ok: false, payload: {}, reason: 'leaseOwner' }
    payload.leaseOwner = owner
  }
  if (dirty.assignmentFile !== undefined) {
    payload.assignmentFile = String(dirty.assignmentFile).trim()
  }
  return { ok: true, payload }
}

/** Extract param value from a whole link, hash/query string or bare token. */
function paramFromText(input: string, name: string): string {
  const trimmed = input.trim()
  if (trimmed === '') return ''
  try {
    const url = new URL(trimmed)
    const hashParams = new URLSearchParams(url.hash.replace(/^#/u, ''))
    const fromHash = hashParams.get(name)
    if (fromHash) return fromHash
    const fromQuery = url.searchParams.get(name)
    if (fromQuery) return fromQuery
  } catch {
    // Not a full URL; fall through to substring scan.
  }
  const marker = name + '='
  const at = trimmed.indexOf(marker)
  if (at >= 0) {
    const rest = trimmed.slice(at + marker.length)
    const cut = rest.search(/[&#\s]/u)
    return cut >= 0 ? rest.slice(0, cut) : rest
  }
  return ''
}

export function extractLinkToken(input: string): { readonly kind: LinkKind, readonly token: string } {
  const pair = paramFromText(input, 'mesh-pair')
  if (pair !== '') return { kind: 'pair', token: pair }
  const hub = paramFromText(input, 'mesh-hub')
  if (hub !== '') return { kind: 'hub', token: hub }
  const trimmed = input.trim()
  if (/^[A-Za-z0-9_-]+={0,2}$/u.test(trimmed) && trimmed.length > 12) return { kind: 'unknown', token: trimmed }
  return { kind: 'unknown', token: trimmed }
}

function decodeBase64UrlUtf8(body: string): string | undefined {
  try {
    const normalized = body.replace(/-/gu, '+').replace(/_/gu, '/')
    const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4)
    const atobFn = (globalThis as unknown as { atob?: (data: string) => string }).atob
    if (typeof atobFn !== 'function') return undefined
    const binary = atobFn(padded)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
    return new TextDecoder().decode(bytes)
  } catch {
    return undefined
  }
}

/** Decode a link for display. Never returns the secret or any token body. */
export function decodeLinkPreview(input: string, selfOrigin: string, expectedKind?: 'pair' | 'hub'): LinkPreview | { readonly error: string } {
  const extracted = extractLinkToken(input)
  if (extracted.token === '') return { error: 'empty' }
  const decoded = decodeBase64UrlUtf8(extracted.token)
  if (decoded === undefined) return { error: 'base64' }
  let parsed: unknown
  try {
    parsed = JSON.parse(decoded)
  } catch {
    return { error: 'json' }
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return { error: 'shape' }
  const record = parsed as Record<string, unknown>
  const url = typeof record.url === 'string' ? record.url.trim().replace(/\/+$/, '') : ''
  if (url === '' || !/^https?:\/\//u.test(url)) return { error: 'url' }
  if (typeof record.secret !== 'string' || record.secret.trim() === '') return { error: 'secret' }
  const nodeId = typeof record.nodeId === 'string' && record.nodeId.trim() !== '' ? record.nodeId.trim() : ''
  if (extracted.kind === 'pair' && nodeId === '') return { error: 'nodeId' }
  let targetOrigin = ''
  try {
    targetOrigin = new URL(url).origin
  } catch {
    return { error: 'url' }
  }
  const originNorm = selfOrigin.replace(/\/+$/, '')
  return {
    kind: extracted.kind !== 'unknown' ? extracted.kind : (expectedKind ?? 'pair'),
    nodeId,
    url,
    sameOrigin: targetOrigin === originNorm,
    isHttp: url.startsWith('http:'),
  }
}
