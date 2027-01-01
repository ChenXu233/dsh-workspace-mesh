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

/** State of the remote transcript error boundary, keyed to one view identity. */
export interface BoundaryState {
  readonly failed: boolean
  readonly message: string
  readonly resetKey: string | undefined
}

export function initialBoundaryState(resetKey: string | undefined): BoundaryState {
  return { failed: false, message: '', resetKey }
}

/** Human-readable reason for a caught render error; never an empty string. */
export function boundaryErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message !== '') return error.message
  const text = String(error ?? '').trim()
  return text === '' || text === 'undefined' ? 'unknown render error' : text
}

export function boundaryStateFromError(state: BoundaryState, error: unknown): BoundaryState {
  return { ...state, failed: true, message: boundaryErrorMessage(error) }
}

/** Switching sessions/views clears a previous failure; the same view keeps its state until retry. */
export function boundaryStateForResetKey(state: BoundaryState, resetKey: string | undefined): BoundaryState {
  return state.resetKey === resetKey ? state : initialBoundaryState(resetKey)
}

export function boundaryStateRetry(state: BoundaryState): BoundaryState {
  return { ...state, failed: false, message: '' }
}

const KNOWN_ASSISTANT_BLOCK_TYPES: ReadonlySet<string> = new Set(['text', 'reasoning', 'image', 'tool-call'])

/**
 * Peer content block types in assistant/message events that Chat projects as
 * kind 'other' and draws as a raw unknownBlock JSON card. Standard blocks
 * render normally and never appear in this list.
 */
export function customContentBlockTypes(events: readonly unknown[]): string[] {
  const found = new Set<string>()
  for (const event of events) {
    if (event === null || typeof event !== 'object') continue
    const record = event as Record<string, unknown>
    if (record.type !== 'assistant/message') continue
    const data = record.data !== null && typeof record.data === 'object' ? record.data as Record<string, unknown> : undefined
    if (data === undefined) continue
    const message = data.message !== null && typeof data.message === 'object' ? data.message as Record<string, unknown> : undefined
    const content = Array.isArray(message?.content) ? message.content : Array.isArray(data.content) ? data.content : undefined
    if (content === undefined) continue
    for (const block of content) {
      if (block === null || typeof block !== 'object') continue
      const type = (block as Record<string, unknown>).type
      if (typeof type === 'string' && KNOWN_ASSISTANT_BLOCK_TYPES.has(type)) continue
      found.add(typeof type === 'string' && type !== '' ? type : 'other')
    }
  }
  return [...found]
}

/** Remote file target shown in the notice bar, keeping a line number when given. */
export function formatRemoteFileTarget(path: string, line?: number): string {
  return typeof line === 'number' && Number.isSafeInteger(line) && line >= 1 ? path + ':' + String(line) : path
}

const REMOTE_IMAGE_SLOTS: ReadonlySet<string> = new Set([
  'conversation.chat.message.images',
  'conversation.chat.user.images',
  'tool.call.images',
])

export function isRemoteImageSlot(key: string): boolean {
  return REMOTE_IMAGE_SLOTS.has(key)
}

export type ScopedSlotRenderer = (
  key: string,
  owner?: Record<string, unknown>,
  options?: Record<string, unknown>,
) => unknown

/**
 * Page-local slot dispatcher for one remote flow subtree:
 * - image-gallery slots render a placeholder instead of calling loadImage against local attachments;
 * - every other slot delegates to the entry's own renderSlot with this dispatcher passed down in owner,
 *   so nested child entries keep routing through it without touching the global slot registry.
 */
export function createScopedRenderSlot(
  base: ScopedSlotRenderer | undefined,
  renderImage: (key: string, owner: Record<string, unknown>) => unknown,
): ScopedSlotRenderer {
  const wrapped: ScopedSlotRenderer = (key, owner = {}, options = {}) => {
    if (isRemoteImageSlot(key)) return renderImage(key, owner)
    if (base === undefined) {
      const fallback = options.fallback
      return fallback === undefined || fallback === null ? null : fallback
    }
    return base(key, { ...owner, renderSlot: wrapped }, options)
  }
  return wrapped
}

function escapeXml(value: string): string {
  return value
    .replace(/&/gu, '&amp;')
    .replace(/</gu, '&lt;')
    .replace(/>/gu, '&gt;')
    .replace(/"/gu, '&quot;')
    .replace(/'/gu, '&apos;')
}

/** Wrap a remote path by character budget for SVG lines without losing common paths. */
export function wrapPlaceholderLines(text: string, maxChars = 38, maxLines = 6): string[] {
  const clean = text.replace(/[\r\n]+/gu, ' ')
  if (clean === '') return ['']
  const lines: string[] = []
  let rest = clean
  while (rest !== '' && lines.length < maxLines) {
    if (rest.length <= maxChars) {
      lines.push(rest)
      return lines
    }
    lines.push(rest.slice(0, maxChars))
    rest = rest.slice(maxChars)
  }
  if (rest !== '' && lines.length > 0) {
    const last = lines.length - 1
    const prev = lines[last] ?? ''
    lines[last] = prev.slice(0, Math.max(1, maxChars - 1)) + '…'
  }
  return lines
}

/**
 * Self-contained SVG placeholder for a local-path image inside a peer's Markdown.
 * Returned as a data: URI so the browser img element never requests this Host's
 * /api/file and never fetches file bytes from the peer (SPEC §16.6: no remote file service).
 */
export function remoteImagePlaceholderSvg(path: string, title: string): string {
  const lines = wrapPlaceholderLines(path, 38, 6)
  const height = 56 + lines.length * 20
  const iconTop = Math.max(18, Math.floor(height / 2) - 14)
  const textNodes = lines.map((line, index) =>
    '<text x="68" y="' + String(56 + index * 20) + '" font-family="ui-monospace, monospace" font-size="12" fill="#8a8a8a">' + escapeXml(line) + '</text>',
  ).join('')
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" width="360" height="' + String(height) + '" viewBox="0 0 360 ' + String(height) + '">',
    '<title>' + escapeXml(title + ': ' + path) + '</title>',
    '<rect x="0.5" y="0.5" width="359" height="' + String(height - 1) + '" rx="10" fill="#8a8a8a" fill-opacity="0.12" stroke="#8a8a8a" stroke-opacity="0.35"/>',
    '<rect x="20" y="' + String(iconTop) + '" width="32" height="28" rx="5" fill="none" stroke="#8a8a8a" stroke-width="2"/>',
    '<circle cx="29" cy="' + String(iconTop + 8) + '" r="3" fill="#8a8a8a"/>',
    '<path d="M24 ' + String(iconTop + 24) + ' L33 ' + String(iconTop + 12) + ' L39 ' + String(iconTop + 18) + ' L45 ' + String(iconTop + 10) + ' L49 ' + String(iconTop + 14) + ' L49 ' + String(iconTop + 24) + ' Z" fill="#8a8a8a" fill-opacity="0.45"/>',
    '<text x="68" y="32" font-family="system-ui, -apple-system, sans-serif" font-size="13" font-weight="600" fill="#7a7a7a">' + escapeXml(title) + '</text>',
    textNodes,
    '</svg>',
  ].join('')
}

export function remoteImagePlaceholderUrl(path: string, title: string): string {
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(remoteImagePlaceholderSvg(path, title))
}

export type RemoteImageLoader = ((attachment: unknown) => Promise<string>) & {
  peek?: (attachment: unknown) => string | undefined
}

/**
 * Image loader used by galleries the local factory pipeline renders (such as user-message
 * attachments): resolves immediately to an inline SVG placeholder for the attachment name,
 * so neither `peek` nor the async load ever touches local `/api/file` or peer file bytes.
 */
export function createRemoteImageLoader(title: string, fallbackBody: string): RemoteImageLoader {
  const urlFor = (attachment: unknown): string => {
    const record = attachment !== null && typeof attachment === 'object' ? attachment as Record<string, unknown> : undefined
    const name = typeof record?.name === 'string' && record.name !== '' ? record.name : fallbackBody
    return remoteImagePlaceholderUrl(name, title)
  }
  const load: RemoteImageLoader = attachment => Promise.resolve(urlFor(attachment))
  load.peek = attachment => urlFor(attachment)
  return load
}
