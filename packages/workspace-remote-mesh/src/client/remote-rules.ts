/**
 * Pure decision rules for remote page ownership, composer routing and drafts.
 * No React or DOM imports so node:test covers every branch directly.
 */

export type PeerStatus = 'online' | 'offline' | 'unknown'

/** Structural slice of DispatchTarget these rules read. */
export interface TargetViewShape {
  readonly nodeId: string
  readonly workspaceId: string
  readonly sessionId?: string | undefined
  readonly shellSessionId?: string | undefined
  readonly viewNonce?: number | undefined
}

/**
 * Peer status from a snapshot row. An explicit wire status wins; when only
 * `online: false` is present the receipt is missing, which is `unknown` rather
 * than an invented offline claim.
 */
export function peerStatusOf(rawStatus: unknown, rawOnline: unknown): PeerStatus {
  if (rawStatus === 'online' || rawStatus === 'offline' || rawStatus === 'unknown') return rawStatus
  return rawOnline === true ? 'online' : 'unknown'
}

/** Stable key identifying one selected remote view (peer session or draft). */
export function dispatchTargetKey(target: TargetViewShape | undefined): string {
  if (target === undefined) return ''
  return [target.nodeId, target.workspaceId, target.sessionId ?? '', target.shellSessionId ?? '', target.viewNonce ?? 0].join('|')
}

/**
 * Whether a remote page belongs on the conversation outlet currently rendering.
 * Bound targets render only for their shell session; a seat explicitly showing
 * another local session or the shell having navigated elsewhere both decline.
 */
export function isRemoteViewActive(
  target: TargetViewShape | undefined,
  ownerSessionId: string | undefined,
  currentShellSessionId: string | undefined,
): boolean {
  if (target === undefined) return false
  const bound = target.shellSessionId
  if (bound !== undefined && bound !== '') {
    if (ownerSessionId !== undefined && ownerSessionId !== bound) return false
    if (currentShellSessionId !== undefined && currentShellSessionId !== bound) return false
    return true
  }
  return ownerSessionId === undefined && currentShellSessionId === undefined
}

/** Whether a composer submit on a given session belongs to the remote target. */
export function shouldInterceptSubmit(
  target: TargetViewShape | undefined,
  requestSessionId: string | undefined,
  currentShellSessionId: string | undefined,
): boolean {
  if (!isRemoteViewActive(target, undefined, currentShellSessionId)) return false
  const bound = target?.shellSessionId
  if (bound !== undefined && bound !== '') {
    if (requestSessionId !== undefined) return requestSessionId === bound
    return currentShellSessionId === undefined || currentShellSessionId === bound
  }
  return requestSessionId === undefined && currentShellSessionId === undefined
}

/**
 * Whether local navigation has moved away from the bound shell session, in
 * which case the remote target must be dropped so the local session owns its view.
 */
export function shouldClearTargetForShell(
  target: TargetViewShape | undefined,
  currentShellSessionId: string | undefined,
): boolean {
  if (target === undefined || target.shellSessionId === undefined || target.shellSessionId === '') return false
  return currentShellSessionId !== undefined && currentShellSessionId !== target.shellSessionId
}

/** Proton service slice needed to draw one shadowed entry. */
export interface ShippedSeatDrawer<E, S> {
  entryFace?(entry: E, sources?: S): unknown
  renderEntry?(entry: E, owner: Record<string, unknown>): unknown
}

/**
 * Draw a shadowed slot's shipped entry.
 *
 * Prefer proton's entryFace, which assembles locale, store and child-slot sources
 * for any StoredEntry. renderEntry falls back to a plain-shape renderer that
 * rejects entries carrying children or locale — which real host seats declare.
 * renderEntry remains only as a fallback for proton builds without entryFace.
 */
export function drawShippedEntry<E, S extends Record<string, unknown> | undefined>(
  proton: ShippedSeatDrawer<E, S> | undefined,
  entry: E | undefined,
  owner: Record<string, unknown>,
  sources: S,
): unknown {
  if (proton === undefined || entry === undefined) return null
  if (typeof proton.entryFace === 'function') return proton.entryFace(entry, sources)
  if (typeof proton.renderEntry === 'function') return proton.renderEntry(entry, owner)
  return null
}

/** Append a failed message back into the draft without losing newer text. */
export function mergeDraftText(currentDraft: string, failedText: string): string {
  const trimmedEnd = currentDraft.replace(/\s+$/u, '')
  return trimmedEnd.trim() === '' ? failedText : trimmedEnd + '\n' + failedText
}

/**
 * Decide what happens to the live composer draft once the peer has accepted a
 * submission. Only an untouched draft is cleared; text typed while waiting for
 * admission survives.
 */
export function clearAcceptedDraft(
  currentDraft: string,
  submittedDraft: string,
  submittedText: string,
): { readonly clear: boolean, readonly nextText: string } {
  if (currentDraft === submittedDraft) return { clear: true, nextText: '' }
  if (submittedDraft !== '' && currentDraft.startsWith(submittedDraft)) {
    return { clear: false, nextText: currentDraft.slice(submittedDraft.length).replace(/^\r?\n/u, '') }
  }
  if (currentDraft.trim() === submittedText.trim()) return { clear: true, nextText: '' }
  return { clear: false, nextText: currentDraft }
}
