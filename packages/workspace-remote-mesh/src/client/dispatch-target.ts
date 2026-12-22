/**
 * Dispatch target and its local shell-session binding.
 *
 * A remote page borrows one local Session's conversation frame so the official
 * composer and slot scope exist. Remembering that shell Session id alongside the
 * target keeps a later local navigation local: seats, the target chip and the
 * composer tap all check this binding before touching remote state.
 *
 * In memory only: a reload starts on this machine.
 */
import { useSyncExternalStore } from 'react'
import { isRemoteViewActive, peerStatusOf, shouldClearTargetForShell } from './remote-rules'
import type { PeerStatus } from './remote-rules'

export type { PeerStatus } from './remote-rules'
export { isRemoteViewActive, peerStatusOf }

/** One remote Workspace a dispatch may target. */
export interface DispatchTarget {
  readonly nodeId: string
  readonly nodeLabel: string
  readonly workspaceId: string
  readonly title: string
  readonly remotePath: string
  /** Owner receipt from the last snapshot read (`status === 'online'`). */
  readonly online: boolean
  /** Tri-state owner status; `unknown` is never folded into `offline`. */
  readonly status?: PeerStatus | undefined
  /** Desired peer Session; undefined opens a fresh draft conversation. */
  readonly sessionId?: string | undefined
  /** Local Session whose conversation seat hosts this remote page. */
  readonly shellSessionId?: string | undefined
  /** Monotonic token bumped on explicit row/new-session picks. */
  readonly viewNonce?: number | undefined
}

let target: DispatchTarget | undefined
const listeners = new Set<() => void>()
let viewCounter = 0

function changed(): void {
  for (const listener of [...listeners]) listener()
}

export function currentDispatchTarget(): DispatchTarget | undefined {
  return target
}

export function setDispatchTarget(next: DispatchTarget): void {
  target = next
  changed()
}

export function clearDispatchTarget(): void {
  if (target === undefined) return
  target = undefined
  changed()
}

export function subscribeDispatchTarget(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

const getSnapshot = (): DispatchTarget | undefined => target

export function useDispatchTarget(): DispatchTarget | undefined {
  return useSyncExternalStore(subscribeDispatchTarget, getSnapshot, getSnapshot)
}

/** Allocate one fresh view token for an explicit navigation pick. */
export function nextViewNonce(): number {
  viewCounter += 1
  return viewCounter
}

// --- Current local shell Session id (the seam `dsh-proton-adapter-dsh` reads) ---

const SHELL_STORAGE_KEY = 'dsh.sessions.current'
let lastRawStorage: string | null = null
let cachedShellId: string | undefined
let shellPrimed = false
const shellListeners = new Set<() => void>()
let shellTimer: ReturnType<typeof setInterval> | undefined
let selectionSource: SelectionSourceLike | undefined
let selectionDisposer: (() => void) | undefined

interface SelectionSourceLike {
  getSnapshot(): unknown
  subscribe?(listener: () => void): () => void
}

function readRawStorage(): string | null {
  try {
    if (typeof localStorage === 'undefined') return null
    return localStorage.getItem(SHELL_STORAGE_KEY)
  } catch {
    return null
  }
}

function extractSessionId(raw: string | null): string | undefined {
  if (raw === null || raw === '') return undefined
  try {
    const parsed = JSON.parse(raw) as { sessionId?: unknown } | null
    return parsed !== null && typeof parsed === 'object' && typeof parsed.sessionId === 'string' && parsed.sessionId !== ''
      ? parsed.sessionId
      : undefined
  } catch {
    return undefined
  }
}

/** Re-read the current local Session id and notify subscribers when it changed. */
export function refreshShellSessionId(): string | undefined {
  const prev = cachedShellId
  let nextId: string | undefined
  if (selectionSource !== undefined) {
    try {
      const snap = selectionSource.getSnapshot() as { sessionId?: unknown } | null
      nextId = snap !== null && typeof snap === 'object' && typeof snap.sessionId === 'string' && snap.sessionId !== ''
        ? snap.sessionId
        : undefined
    } catch {
      nextId = extractSessionId(readRawStorage())
    }
  } else {
    const raw = readRawStorage()
    if (shellPrimed && raw === lastRawStorage) return cachedShellId
    lastRawStorage = raw
    nextId = extractSessionId(raw)
  }
  cachedShellId = nextId
  shellPrimed = true
  if (nextId !== prev) {
    for (const listener of [...shellListeners]) listener()
  }
  return cachedShellId
}

/** Bind the host's persisted selection store when reachable (instant updates). */
export function attachShellSelectionStore(candidate: unknown): () => void {
  const source = candidate as Partial<SelectionSourceLike> | undefined
  if (source === undefined || source === null || typeof source.getSnapshot !== 'function') return () => {}
  selectionSource = source as SelectionSourceLike
  if (typeof selectionSource.subscribe === 'function') {
    selectionDisposer = selectionSource.subscribe(() => { refreshShellSessionId() })
  }
  shellPrimed = false
  refreshShellSessionId()
  return () => {
    selectionDisposer?.()
    selectionDisposer = undefined
    selectionSource = undefined
    shellPrimed = false
    lastRawStorage = null
    refreshShellSessionId()
  }
}

function ensureShellTimer(): void {
  if (shellTimer !== undefined) return
  shellTimer = setInterval(() => {
    const id = refreshShellSessionId()
    if (shouldClearTargetForShell(target, id)) clearDispatchTarget()
  }, 200)
}

function subscribeShellSession(listener: () => void): () => void {
  shellListeners.add(listener)
  ensureShellTimer()
  return () => {
    shellListeners.delete(listener)
    if (shellListeners.size === 0 && shellTimer !== undefined) {
      clearInterval(shellTimer)
      shellTimer = undefined
    }
  }
}

function getShellSnapshot(): string | undefined {
  return refreshShellSessionId()
}

/** Current local shell Session id, updated on host navigation. */
export function currentShellSessionId(): string | undefined {
  return refreshShellSessionId()
}

/** Current local shell Session id as React state. */
export function useShellSessionId(): string | undefined {
  return useSyncExternalStore(subscribeShellSession, getShellSnapshot, getShellSnapshot)
}

/** Target only while it is bound to the conversation seat being rendered. */
export function useActiveRemoteTarget(ownerSessionId: string | undefined): DispatchTarget | undefined {
  const current = useDispatchTarget()
  const shellId = useShellSessionId()
  if (!isRemoteViewActive(current, ownerSessionId, shellId)) return undefined
  return current
}
