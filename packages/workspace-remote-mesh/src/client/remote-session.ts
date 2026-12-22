/**
 * Remote conversation page state.
 *
 * Two independent lifecycles are kept separate:
 * - Sync health (`phase`, `error`, `lastSyncedAt`): how the last history read went.
 * - Delivery (`sending`, `sendFailure`): whether the latest prompt reached the peer.
 * `poll()` updates only sync health and events, so a background poll can never
 * erase a failed send or its retained message. Drafts are cleared only from
 * `onAccepted` after `/api/mesh/session/prompt` answers `ok: true`.
 *
 * Opening a peer Session is deferred to the first message on a draft page.
 */
import { useSyncExternalStore } from 'react'
import { currentDispatchTarget, currentShellSessionId, nextViewNonce, setDispatchTarget } from './dispatch-target'
import { dispatchTargetKey, isRemoteViewActive } from './remote-rules'
import { refreshRemoteWorkspaces } from './remote-workspaces'
import type { DispatchTarget } from './dispatch-target'
import { dropEntries, EMPTY_LIVE, foldFrames } from './remote-live'
import { openLiveStream } from './remote-live-stream'
import type { LivePage, LiveStreamHandle } from './remote-live-stream'
import type { LiveEntry, LiveState } from './remote-live'

/** One durable event, as the peer's log records it (already lossless JSON). */
export interface RemoteEvent {
  readonly seq: number
  readonly type?: string
  readonly time?: number
  readonly data?: unknown
  readonly [key: string]: unknown
}

/** Connection/history sync phase (never send status). */
export type RemotePhase = 'idle' | 'opening' | 'live' | 'error'

/** One failed prompt, kept until retried, dismissed or returned to the draft. */
export interface SendFailure {
  readonly text: string
  readonly message: string
  readonly nodeId: string
  readonly workspaceId: string
  readonly sessionId?: string | undefined
  readonly retrying: boolean
  readonly at: number
}

/** What the page renders from. */
export interface RemotePageState {
  readonly target: DispatchTarget | undefined
  readonly sessionId: string | undefined
  readonly phase: RemotePhase
  readonly error: string | undefined
  /** Epoch ms of the last successful events sync, when any. */
  readonly lastSyncedAt: number | undefined
  /** Whether a prompt is currently in flight to the peer. */
  readonly sending: boolean
  readonly sendFailure: SendFailure | undefined
  /** Composer guidance (e.g. attachments awaiting removal), persistent across polls. */
  readonly composerNotice: string | undefined
  readonly events: readonly RemoteEvent[]
  readonly hasMore: boolean
  readonly running: boolean
  readonly live: readonly LiveEntry[]
  /** Bumped whenever the event window or live rows changed. */
  readonly revision: number
}

const IDLE: RemotePageState = {
  target: undefined,
  sessionId: undefined,
  phase: 'idle',
  error: undefined,
  lastSyncedAt: undefined,
  sending: false,
  sendFailure: undefined,
  composerNotice: undefined,
  events: [],
  hasMore: false,
  running: false,
  live: [],
  revision: 0,
}

let state: RemotePageState = IDLE
const listeners = new Set<() => void>()
let timer: ReturnType<typeof setInterval> | undefined
let inflight = false
/** Bumped on session switches so in-flight event responses are dropped. */
let pollGeneration = 0
let liveTimer: ReturnType<typeof setInterval> | undefined
let liveInflight = false
let liveIdle = 0
let liveState: LiveState = EMPTY_LIVE
let appliedTargetKey = ''
/** Generation of the current view selection, guarding session-open calls. */
let openGeneration = 0
let openPromise: Promise<string | undefined> | undefined

function publish(next: RemotePageState): void {
  state = next
  for (const listener of [...listeners]) {
    try {
      listener()
    } catch (error) {
      console.error('[remote-mesh] page subscriber failed:', error)
    }
  }
}

function patchState(update: (current: RemotePageState) => RemotePageState): void {
  publish(update(state))
}

export function remotePageState(): RemotePageState {
  return state
}

export function subscribeRemotePage(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

async function post(path: string, body: unknown): Promise<Record<string, unknown>> {
  const response = await fetch(path, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify(body),
  })
  const payload = (await response.json().catch(() => undefined)) as Record<string, unknown> | undefined
  return payload ?? { ok: false, error: `HTTP ${String(response.status)}` }
}

function errorText(value: unknown, fallback: string): string {
  return typeof value === 'string' && value !== '' ? value : fallback
}

function stopTimer(): void {
  if (timer !== undefined) clearInterval(timer)
  timer = undefined
  pollGeneration += 1
}

// --- Live frames (unchanged transport, guarded per session) ---

let liveStream: LiveStreamHandle | undefined
let liveGeneration = 0
let liveWanted = false
let liveStopTimer: ReturnType<typeof setTimeout> | undefined
let liveRetries = 0

function startLivePolling(): void {
  if (liveTimer !== undefined || state.sessionId === undefined) return
  liveIdle = 0
  liveTimer = setInterval(() => { void pollLive() }, 150)
  void pollLive()
}

function stopLivePolling(): void {
  if (liveTimer !== undefined) clearInterval(liveTimer)
  liveTimer = undefined
  liveIdle = 0
}

function startLive(): void {
  if (state.sessionId === undefined) return
  liveWanted = true
  if (liveStopTimer !== undefined) {
    clearTimeout(liveStopTimer)
    liveStopTimer = undefined
  }
  if (liveStream !== undefined || liveTimer !== undefined) return
  openLiveStreamNow()
}

function stopLive(): void {
  liveWanted = false
  liveGeneration += 1
  liveRetries = 0
  if (liveStopTimer !== undefined) {
    clearTimeout(liveStopTimer)
    liveStopTimer = undefined
  }
  liveStream?.close()
  liveStream = undefined
  stopLivePolling()
}

function settleLive(): void {
  if (!liveWanted || liveStopTimer !== undefined) return
  liveStopTimer = setTimeout(() => {
    liveStopTimer = undefined
    if (state.running) return
    stopLive()
  }, 1500)
}

function openLiveStreamNow(): void {
  const { target, sessionId } = state
  if (target === undefined || sessionId === undefined) return
  const generation = ++liveGeneration
  liveStream = openLiveStream({
    nodeId: target.nodeId,
    sessionId,
    since: liveState.revision,
    onPage(page) {
      if (generation === liveGeneration && state.sessionId === sessionId) applyLivePage(page)
    },
    onEnd() {
      if (generation !== liveGeneration) return
      liveStream = undefined
      if (!liveWanted) return
      liveRetries += 1
      if (liveRetries > 3) {
        startLivePolling()
        return
      }
      setTimeout(() => {
        if (!liveWanted || liveStream !== undefined || liveTimer !== undefined || state.sessionId !== sessionId) return
        openLiveStreamNow()
      }, Math.min(400 * liveRetries, 2000))
    },
  })
  if (liveStream !== undefined) liveRetries = 0
}

function applyLivePage(page: LivePage): void {
  const cursor = state.events.length === 0 ? 0 : state.events[state.events.length - 1]!.seq
  const folded = foldFrames(liveState, page.frames, cursor)
  if (folded.resync) {
    liveState = EMPTY_LIVE
    liveGeneration += 1
    liveStream?.close()
    liveStream = undefined
    if (liveWanted) openLiveStreamNow()
    return
  }
  if (folded === liveState) return
  liveState = folded
  patchState(current => ({ ...current, live: folded.entries, revision: current.revision + 1 }))
}

async function pollLive(): Promise<void> {
  if (liveInflight) return
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
  const { target, sessionId } = state
  if (target === undefined || sessionId === undefined) { stopLivePolling(); return }
  const gen = pollGeneration
  liveInflight = true
  try {
    const url = new URL('/api/mesh/session/live', globalThis.location.origin)
    url.searchParams.set('nodeId', target.nodeId)
    url.searchParams.set('sessionId', sessionId)
    url.searchParams.set('since', String(liveState.revision))
    const response = await fetch(url, { credentials: 'same-origin', headers: { accept: 'application/json' }, cache: 'no-store' })
    if (gen !== pollGeneration || state.sessionId !== sessionId) return
    const payload = (await response.json().catch(() => undefined)) as Record<string, unknown> | undefined
    if (gen !== pollGeneration || state.sessionId !== sessionId) return
    if (payload === undefined || payload.ok !== true) {
      stopLivePolling()
      return
    }
    const frames = Array.isArray(payload.frames) ? payload.frames as never[] : []
    const cursor = state.events.length === 0 ? 0 : state.events[state.events.length - 1]!.seq
    let folded = foldFrames(liveState, frames, cursor)
    if (folded.resync) {
      liveState = EMPTY_LIVE
      folded = foldFrames(EMPTY_LIVE, frames, cursor)
    }
    if (folded === liveState) {
      liveIdle += 1
      if (liveIdle >= 8 && state.running === false) stopLivePolling()
      return
    }
    liveIdle = 0
    liveState = folded
    patchState(current => ({ ...current, live: folded.entries, revision: current.revision + 1 }))
  } catch {
    liveIdle += 1
    if (liveIdle >= 8) stopLivePolling()
  } finally {
    liveInflight = false
  }
}

// --- Session open, history poll, send ---

function formatReason(prefixZh: string, payload: Record<string, unknown>): string {
  const code = typeof payload.code === 'string' && payload.code !== '' ? payload.code + ': ' : ''
  const msg = errorText(payload.error, 'unknown error')
  return code + msg
}

/** Open the peer Session lazily (shared in-flight promise, never duplicates). */
function ensureSession(target: DispatchTarget): Promise<string | undefined> {
  if (state.sessionId !== undefined) return Promise.resolve(state.sessionId)
  if (openPromise !== undefined) return openPromise
  const gen = openGeneration
  patchState(current => ({ ...current, phase: 'opening', error: undefined }))
  openPromise = (async () => {
    try {
      const payload = await post('/api/mesh/session/open', {
        nodeId: target.nodeId,
        workspaceId: target.workspaceId,
      })
      if (gen !== openGeneration) return undefined
      const sessionId = typeof payload.sessionId === 'string' ? payload.sessionId : ''
      if (payload.ok !== true || sessionId === '') {
        const reason = formatReason('open failed', payload)
        patchState(current => ({
          ...current,
          phase: 'idle',
          error: undefined,
          sending: false,
          sendFailure: {
            text: pendingDraftText,
            message: reason,
            nodeId: target.nodeId,
            workspaceId: target.workspaceId,
            retrying: false,
            at: Date.now(),
          },
        }))
        return undefined
      }
      patchState(current => ({ ...current, sessionId, phase: 'live', error: undefined }))
      refreshRemoteWorkspaces()
      startPolling()
      return sessionId
    } catch (error) {
      if (gen === openGeneration) {
        patchState(current => ({
          ...current,
          phase: 'idle',
          sending: false,
          sendFailure: {
            text: pendingDraftText,
            message: error instanceof Error ? error.message : String(error),
            nodeId: target.nodeId,
            workspaceId: target.workspaceId,
            retrying: false,
            at: Date.now(),
          },
        }))
      }
      return undefined
    } finally {
      openPromise = undefined
    }
  })()
  return openPromise
}

// Message text carried alongside an in-flight open failure so the failure card names the body.
let pendingDraftText = ''

async function poll(): Promise<void> {
  if (inflight) return
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
  const { target, sessionId } = state
  if (target === undefined || sessionId === undefined) return
  const gen = pollGeneration
  inflight = true
  try {
    const url = new URL('/api/mesh/session/events', globalThis.location.origin)
    url.searchParams.set('nodeId', target.nodeId)
    url.searchParams.set('sessionId', sessionId)
    url.searchParams.set('maxMessages', '200')
    const response = await fetch(url, {
      credentials: 'same-origin',
      headers: { accept: 'application/json' },
      cache: 'no-store',
    })
    if (gen !== pollGeneration || state.sessionId !== sessionId || state.target !== target) return
    const payload = (await response.json().catch(() => undefined)) as Record<string, unknown> | undefined
    if (gen !== pollGeneration || state.sessionId !== sessionId || state.target !== target) return
    if (payload === undefined) {
      patchState(current => ({ ...current, phase: 'error', error: `HTTP ${String(response.status)}` }))
      return
    }
    if (payload.ok !== true) {
      patchState(current => ({ ...current, phase: 'error', error: errorText(payload.error, 'session read failed') }))
      return
    }
    patchState(current => {
      if (current.sessionId !== sessionId || current.target !== target) return current
      const incoming = Array.isArray(payload.events) ? payload.events as RemoteEvent[] : []
      const events = mergeEvents(current.events, incoming)
      const running = payload.running === true
      if (incoming.some(event => settlesLive(event))) liveState = dropEntries(liveState)
      const hasMore = payload.hasMore === true
      const changed = events !== current.events || running !== current.running || hasMore !== current.hasMore
      const liveChanged = liveState.entries !== current.live
      return {
        ...current,
        phase: 'live',
        error: undefined,
        lastSyncedAt: Date.now(),
        events,
        hasMore,
        running,
        live: liveState.entries,
        revision: changed || liveChanged ? current.revision + 1 : current.revision,
      }
    })
    if (state.running) startLive()
    else settleLive()
  } catch (error) {
    if (gen !== pollGeneration || state.sessionId !== sessionId) return
    patchState(current => ({
      ...current,
      phase: 'error',
      error: error instanceof Error ? error.message : String(error),
    }))
  } finally {
    inflight = false
  }
}

function mergeEvents(previous: readonly RemoteEvent[], incoming: readonly RemoteEvent[]): readonly RemoteEvent[] {
  if (incoming.length === 0) return previous
  const bySeq = new Map<number, RemoteEvent>()
  for (const event of previous) bySeq.set(event.seq, event)
  const before = bySeq.size
  for (const event of incoming) bySeq.set(event.seq, event)
  const grew = bySeq.size !== before
  const tailChanged = previous.length === 0
    || incoming[incoming.length - 1]?.seq !== previous[previous.length - 1]?.seq
  if (!grew && !tailChanged) return previous
  return [...bySeq.values()].sort((left, right) => left.seq - right.seq)
}

let shellSession: string | undefined
const EMPTY_HIDDEN: readonly string[] = []
let shellSnapshot: readonly string[] = EMPTY_HIDDEN
const shellListeners = new Set<() => void>()

export function setShellSession(sessionId: string | undefined): void {
  if (shellSession === sessionId) return
  shellSession = sessionId
  shellSnapshot = sessionId === undefined ? EMPTY_HIDDEN : [sessionId]
  for (const listener of [...shellListeners]) {
    try {
      listener()
    } catch (error) {
      console.error('[remote-mesh] hidden-session subscriber failed:', error)
    }
  }
}

export const shellSessionSource = {
  getSnapshot: (): readonly string[] => shellSnapshot,
  subscribe: (listener: () => void): (() => void) => {
    shellListeners.add(listener)
    return () => { shellListeners.delete(listener) }
  },
}

function begin(target: DispatchTarget): void {
  const key = dispatchTargetKey(target)
  if (key === appliedTargetKey && state.target !== undefined) {
    if (state.sessionId !== undefined) startPolling()
    return
  }
  appliedTargetKey = key
  openGeneration += 1
  openPromise = undefined
  stopTimer()
  stopLive()
  liveState = EMPTY_LIVE
  inflight = false
  pendingDraftText = ''
  publish({
    ...IDLE,
    target,
    sessionId: target.sessionId,
    phase: target.sessionId !== undefined ? 'live' : 'idle',
    revision: state.revision + 1,
  })
  if (target.sessionId !== undefined) {
    startPolling()
    void poll()
  }
}

function startPolling(): void {
  if (timer !== undefined) return
  timer = setInterval(() => { void poll() }, 900)
}

function end(): void {
  appliedTargetKey = ''
  openGeneration += 1
  openPromise = undefined
  stopTimer()
  stopLive()
  liveState = EMPTY_LIVE
  inflight = false
  pendingDraftText = ''
  setShellSession(undefined)
  if (state.target === undefined && state.sessionId === undefined) return
  publish({ ...IDLE, revision: state.revision + 1 })
}

/** Follow the dispatch target (also reacts to sessionId changes on one target). */
export function syncRemoteSession(target: DispatchTarget | undefined): void {
  if (target === undefined) end()
  else begin(target)
}

/** Open one existing peer Session in the remote page. */
export function openRemoteSession(target: DispatchTarget, sessionId: string): void {
  const shell = currentShellSessionId() ?? target.shellSessionId
  setDispatchTarget({
    ...target,
    sessionId,
    ...(shell !== undefined ? { shellSessionId: shell } : {}),
    viewNonce: nextViewNonce(),
  })
}

/** Open a fresh draft conversation in a remote Workspace (first send opens the Session). */
export function openNewRemoteSession(target: DispatchTarget): void {
  const shell = currentShellSessionId() ?? target.shellSessionId
  setDispatchTarget({
    ...target,
    sessionId: undefined,
    ...(shell !== undefined ? { shellSessionId: shell } : {}),
    viewNonce: nextViewNonce(),
  })
}

interface SendOptions {
  readonly clearDraftOnSuccess: boolean
  readonly onAccepted?: () => void
  readonly submittedDraft?: string
}

async function performSend(body: string, options: SendOptions): Promise<boolean> {
  const target = currentDispatchTarget()
  if (target === undefined) return false
  if (!isRemoteViewActive(target, undefined, currentShellSessionId())) return false
  const capturedTarget = target
  pendingDraftText = body
  patchState(current => ({
    ...current,
    sending: true,
    composerNotice: undefined,
    ...(options.clearDraftOnSuccess
      ? { sendFailure: undefined }
      : { sendFailure: current.sendFailure === undefined ? undefined : { ...current.sendFailure, retrying: true } }),
  }))

  const sessionId = await ensureSession(target)
  if (sessionId === undefined) {
    if (state.target === capturedTarget) patchState(current => ({ ...current, sending: false }))
    return false
  }
  try {
    const payload = await post('/api/mesh/session/prompt', {
      nodeId: capturedTarget.nodeId,
      sessionId,
      text: body,
    })
    if (payload.ok === true) {
      // Peer accepted the prompt: clear the originating draft now (never earlier).
      if (options.clearDraftOnSuccess && typeof options.onAccepted === 'function') options.onAccepted()
      if (state.target === capturedTarget) {
        patchState(current => ({ ...current, sending: false, sendFailure: undefined, composerNotice: undefined }))
        void poll()
        startPolling()
        startLive()
      }
      refreshRemoteWorkspaces()
      return true
    }
    const reason = formatReason('prompt failed', payload)
    if (state.target === capturedTarget) {
      patchState(current => ({
        ...current,
        sending: false,
        sendFailure: {
          text: body,
          message: reason,
          nodeId: capturedTarget.nodeId,
          workspaceId: capturedTarget.workspaceId,
          sessionId,
          retrying: false,
          at: Date.now(),
        },
      }))
    }
    return false
  } catch (error) {
    if (state.target === capturedTarget) {
      patchState(current => ({
        ...current,
        sending: false,
        sendFailure: {
          text: body,
          message: error instanceof Error ? error.message : String(error),
          nodeId: capturedTarget.nodeId,
          workspaceId: capturedTarget.workspaceId,
          sessionId,
          retrying: false,
          at: Date.now(),
        },
      }))
    }
    return false
  }
}

/**
 * Send one message from the composer into the bound remote target.
 * `onAccepted` runs only after the peer answers `ok: true`.
 */
export async function sendRemoteMessage(text: string, options?: { onAccepted?: () => void }): Promise<boolean> {
  const body = text.trim()
  if (body === '') return false
  return performSend(body, {
    clearDraftOnSuccess: true,
    ...(options?.onAccepted !== undefined ? { onAccepted: options.onAccepted } : {}),
  })
}

/** Re-deliver the persisted failed message without touching composer text. */
export async function retryRemoteMessage(): Promise<boolean> {
  const failure = state.sendFailure
  if (failure === undefined || failure.retrying || state.sending) return false
  return performSend(failure.text, { clearDraftOnSuccess: false })
}

export function dismissSendFailure(): void {
  if (state.sendFailure === undefined) return
  patchState(current => ({ ...current, sendFailure: undefined }))
}

/** Publish (or clear) a composer-level guidance notice, e.g. attachment guard. */
export function setComposerNotice(message: string | undefined): void {
  if (state.composerNotice === message) return
  patchState(current => ({ ...current, composerNotice: message }))
}

export function dismissComposerNotice(): void {
  setComposerNotice(undefined)
}

/** Trigger an immediate sync read (the「立即同步」button). */
export function refreshRemotePage(): void {
  void poll()
}

function settlesLive(event: RemoteEvent): boolean {
  if (liveState.entries.length === 0 && liveState.attemptId === undefined) return false
  if (event.type === 'turn/end') return true
  if (event.type !== 'assistant/message') return false
  const data = event.data as { turn?: unknown, step?: unknown } | undefined
  if (typeof data?.turn !== 'number') return true
  if (data.turn > liveState.turn) return true
  if (data.turn < liveState.turn) return false
  return typeof data.step !== 'number' || data.step >= liveState.step
}

export function useRemotePageState(): RemotePageState {
  return useSyncExternalStore(subscribeRemotePage, remotePageState, remotePageState)
}
