/**
 * Remote conversation page rendered through the official slots.
 *
 * Header, transcript and frame shadow the shipped seats only while a dispatch
 * target is bound to this seat's shell Session. Otherwise each seat renders
 * the shipped entry untouched, so local Sessions keep their exact official UI.
 */
import { Component, useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import {
  Button, IconGlobeOutlineRegular, IconWarningOutlineRegular, StateDot, Tag, Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives'
import { clearDispatchTarget, useActiveRemoteTarget } from './dispatch-target'
import type { DispatchTarget } from './dispatch-target'
import { useRemoteChatView } from './remote-chat'
import type { RemoteChatView } from './remote-chat'
import {
  dismissComposerNotice, dismissSendFailure, refreshRemotePage, retryRemoteMessage,
  setComposerNotice, setShellSession, useRemotePageState,
} from './remote-session'
import type { RemotePageState } from './remote-session'
import { restoreTextToComposer } from './composer-bridge'
import type { RemoteTranslate } from './locales'

/** The slot registry slice this module reads. */
interface SlotSeat {
  entriesOfSlot(key: string): readonly StoredEntryLike[]
}

/** One registration, as this module uses it. */
interface StoredEntryLike {
  readonly component: unknown
  readonly options?: { readonly id?: string, readonly key?: string, readonly priority?: number }
  readonly store?: { create?: () => { getSnapshot(): unknown, subscribe(listener: () => void): () => void, actions?: Record<string, unknown> } }
  readonly locale?: string
  readonly children?: Record<string, unknown>
  readonly inject?: unknown
}

/** Kit sources for one entry drawn outside the host renderer. */
interface KitSources {
  standard?: Record<string, unknown>
  translate?: (namespace: string) => unknown
  storeOf?: (entry: StoredEntryLike, sessionId?: string) => { useStore: unknown, actions: unknown } | undefined
  scope?: { sessionId?: string | undefined }
  owner?: Record<string, unknown>
  hookContext?: unknown
  kitTap?: (kit: Record<string, unknown>) => Record<string, unknown>
}

/** One seat proton should shadow on this package's behalf. */
export interface ProtonOutlet {
  readonly slot: string
  readonly region: string
  readonly priority?: number
  readonly children?: Record<string, unknown>
  readonly render?: (entry: StoredEntryLike, owner: Record<string, unknown>) => ReactNode
  readonly alwaysShadow?: boolean
}

/** The proton service: entry drawing plus seat shadowing. */
export interface ProtonSeat {
  entryFace(entry: StoredEntryLike, sources?: KitSources): ReactNode
  renderEntry?(entry: StoredEntryLike, owner: Record<string, unknown>): ReactNode
  connect(outlets: readonly ProtonOutlet[], options?: { split?: unknown }): () => void
}

export function protonOf(ctx: Context): ProtonSeat | undefined {
  return (ctx as unknown as { proton?: ProtonSeat }).proton
}

export interface RemotePageContext {
  readonly ctx: Context
  readonly t: RemoteTranslate
}

type SeatOwner = Record<string, unknown>

export function standardOf(owner: SeatOwner): Record<string, unknown> {
  const standard: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(owner)) {
    if (/^use[A-Z]/u.test(key) || key === 'renderFactorySlot' || key === 'sessionId') standard[key] = value
  }
  return standard
}

export function seatPropsOf(owner: SeatOwner): Record<string, unknown> {
  const own: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(owner)) {
    if (/^use[A-Z]/u.test(key)) continue
    if (key === 'renderFactorySlot' || key === 'renderSlot' || key === 'renderSlotChain') continue
    if (key === 'useStore' || key === 'actions' || key === 't') continue
    own[key] = value
  }
  return own
}

const storeInstances = new WeakMap<object, Map<string, { useStore: unknown, actions: unknown }>>()

export function storeSeat(entry: StoredEntryLike, sessionId?: string): { useStore: unknown, actions: unknown } | undefined {
  const decl = entry.store
  if (decl === undefined || typeof decl.create !== 'function') return undefined
  const scopeKey = sessionId ?? ''
  let perEntry = storeInstances.get(entry as object)
  if (perEntry === undefined) {
    perEntry = new Map()
    storeInstances.set(entry as object, perEntry)
  }
  const cached = perEntry.get(scopeKey)
  if (cached !== undefined) return cached
  const instance = decl.create()
  if (instance === undefined || typeof instance.getSnapshot !== 'function' || typeof instance.subscribe !== 'function') {
    return undefined
  }
  function useStore<T>(selector: (snapshot: unknown) => T): T {
    const holder = useRef<{ raw: unknown, selected: T } | undefined>(undefined)
    const selectorRef = useRef(selector)
    selectorRef.current = selector
    const subscribe = useMemo(() => (listener: () => void) => instance.subscribe(listener), [])
    const getSnapshot = useMemo(() => (): T => {
      const raw = instance.getSnapshot()
      const held = holder.current
      if (held !== undefined && held.raw === raw) return held.selected
      const selected = selectorRef.current(raw)
      holder.current = { raw, selected }
      return selected
    }, [])
    return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
  }
  const bound = { useStore, actions: instance.actions }
  perEntry.set(scopeKey, bound)
  return bound
}

export function findEntry(ctx: Context, slot: string, id?: string): StoredEntryLike | undefined {
  const slots = (ctx as unknown as { slots?: SlotSeat }).slots
  const entries = slots?.entriesOfSlot(slot) ?? []
  if (id === undefined) return entries[0]
  return entries.find(entry => entry.options?.id === id)
}

function sourcesFor(ctx: Context): Pick<KitSources, 'translate' | 'storeOf'> {
  const locale = (ctx as unknown as { locale?: { bind(namespace: string): unknown } }).locale
  return {
    translate: namespace => (locale === undefined ? (key: string) => key : locale.bind(namespace)),
    storeOf: (entry, sessionId) => storeSeat(entry, sessionId),
  }
}

class PageBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  constructor(props: { children: ReactNode }) {
    super(props)
    this.state = { failed: false }
  }
  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true }
  }
  override componentDidCatch(error: unknown): void {
    console.error('[remote-mesh] remote page failed:', error)
  }
  override render(): ReactNode {
    if (this.state.failed) return null
    return this.props.children
  }
}

function useGroupAction(hidden: boolean, reveal: () => void): { current: HTMLDivElement | null } {
  const ref = useRef<HTMLDivElement | null>(null)
  useLayoutEffect(() => {
    const element = ref.current
    if (element === null) return
    if (hidden) element.setAttribute('hidden', '')
    else element.removeAttribute('hidden')
  }, [hidden])
  return ref
}

function useGroupHeaderAction(ref: { current: HTMLElement | null }, hidden: boolean): void {
  useLayoutEffect(() => {
    const element = ref.current
    if (element === null) return
    if (hidden) element.setAttribute('hidden', '')
    else element.removeAttribute('hidden')
  }, [ref, hidden])
}

/** Draw the shipped entry this seat would have rendered. */
export function ShippedSlot({ ctx, entry, owner }: {
  ctx: Context
  entry: StoredEntryLike | undefined
  owner: SeatOwner
}): ReactNode {
  const proton = protonOf(ctx)
  if (proton === undefined || entry === undefined) return null
  if (typeof proton.renderEntry === 'function') return proton.renderEntry(entry, owner)
  return proton.entryFace(entry, {
    ...sourcesFor(ctx),
    standard: standardOf(owner),
    scope: { sessionId: typeof owner.sessionId === 'string' ? owner.sessionId : undefined },
    owner: seatPropsOf(owner),
  })
}

/**
 * Draw the shipped conversation frame for one seat. While this seat owns a
 * remote target, present the frame as non-blank so the composer docks at the
 * bottom instead of rendering the hero welcome layout.
 */
export function ShippedConversation({ ctx, entry, owner }: {
  ctx: Context
  entry: StoredEntryLike
  owner: SeatOwner
}): ReactNode {
  const proton = protonOf(ctx)
  const activeTarget = useActiveRemoteTarget(typeof owner.sessionId === 'string' ? owner.sessionId : undefined)
  const active = activeTarget !== undefined
  const seat = useMemo(() => (active ? { ...entry } : entry), [active, entry])
  if (proton === undefined) return null
  return proton.entryFace(seat, {
    ...sourcesFor(ctx),
    standard: standardOf(owner),
    scope: { sessionId: typeof owner.sessionId === 'string' ? owner.sessionId : undefined },
    owner: seatPropsOf(owner),
    kitTap: (kit: Record<string, unknown>) => {
      if (!active) return kit
      const actual = kit['useSession'] as ((selector: (snapshot: unknown) => unknown) => unknown) | undefined
      const useSession = actual === undefined
        ? (selector: (snapshot: unknown) => unknown) => selector({ blank: false, awaitingFirstTurn: false })
        : (selector: (snapshot: unknown) => unknown) => selector({
          ...(actual(snapshot => snapshot) as Record<string, unknown> | undefined),
          blank: false,
          awaitingFirstTurn: false,
        })
      return { ...kit, useSession }
    },
  })
}

/** Composer model/permission/plan seats: read-only remote note or shipped control. */
export function RemoteInputControl({ ctx, entry, owner, kind, t }: {
  ctx: Context
  entry: StoredEntryLike
  owner: SeatOwner
  kind: 'model' | 'permission' | 'plan'
  t: RemoteTranslate
}): ReactNode {
  const target = useActiveRemoteTarget(typeof owner.sessionId === 'string' ? owner.sessionId : undefined)
  if (target === undefined) return <ShippedSlot ctx={ctx} entry={entry} owner={owner} />
  if (kind === 'plan') return null
  return (
    <Tooltip label={t('composer.remoteControlHint')} side="top" delayMs={300}>
      <span>
        <Tag tone="outline">{kind === 'model' ? t('composer.model') : t('composer.permission')}</Tag>
      </span>
    </Tooltip>
  )
}

function pad(n: number): string { return n < 10 ? '0' + n : String(n) }
function clockLabel(ms: number): string {
  const d = new Date(ms)
  return pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds())
}

function peerTag(tone: 'success' | 'danger' | 'neutral' | 'warning', label: string): ReactNode {
  return <Tag tone={tone}>{label}</Tag>
}

/** Header naming the target workspace, machine and connection state. */
export function RemoteSessionHeader({ ctx, owner, t, shipped }: RemotePageContext & { owner: SeatOwner, shipped: StoredEntryLike }): ReactNode {
  const activeTarget = useActiveRemoteTarget(typeof owner.sessionId === 'string' ? owner.sessionId : undefined)
  const state = useRemotePageState()
  if (activeTarget === undefined) return <ShippedSlot ctx={ctx} entry={shipped} owner={owner} />
  const target = state.target ?? activeTarget
  return (
    <div data-remote-session-header="" style={HEADER}>
      <span style={HEADER_ICON}><IconGlobeOutlineRegular size={15} /></span>
      <span style={HEADER_MAIN} title={`${target.nodeLabel} · ${target.title} · ${target.remotePath}`}>
        <span style={HEADER_TITLE}>{target.title === '' ? target.workspaceId : target.title}</span>
        <span style={HEADER_PATH}>{target.nodeLabel} · {target.remotePath}</span>
      </span>
      <span style={HEADER_TAGS}>
        {state.sessionId === undefined
          ? peerTag('neutral', t('page.newSession'))
          : state.phase === 'error'
            ? peerTag('danger', t('page.failed'))
            : state.phase === 'opening' || state.lastSyncedAt === undefined
              ? peerTag('neutral', t('page.connecting'))
              : peerTag('success', t('page.online'))}
        {state.running ? (
          <span style={HEADER_RUNNING}>
            <StateDot state="ongoing" size={12} />
            <span>{t('page.running')}</span>
          </span>
        ) : null}
      </span>
      <span style={HEADER_BACK}>
        <Button variant="ghost" size="sm" onClick={() => { clearDispatchTarget() }}>{t('page.back')}</Button>
      </span>
    </div>
  )
}

const EMPTY_EVENTS: readonly never[] = []
const EMPTY_LIVE: readonly never[] = []

/** The transcript: peer Session's events drawn by the shipped Chat flow. */
export function RemoteTranscript({ ctx, owner, t, shipped }: RemotePageContext & { owner: SeatOwner, shipped: StoredEntryLike }): ReactNode {
  const activeTarget = useActiveRemoteTarget(typeof owner.sessionId === 'string' ? owner.sessionId : undefined)
  const state = useRemotePageState()
  const flow = useMemo(() => findEntry(ctx, 'conversation.chat.flow'), [ctx])
  const useSession = owner.useSession as ((selector: (snapshot: unknown) => unknown) => unknown) | undefined
  const blank = useSession === undefined
    ? undefined
    : useSession(snapshot => (snapshot as { blank?: boolean } | undefined)?.blank)
  const shellId = typeof owner.sessionId === 'string' ? owner.sessionId : undefined
  const active = activeTarget !== undefined
  useEffect(() => {
    setShellSession(active && (blank === true || shellId === state.target?.shellSessionId) ? shellId : undefined)
  }, [active, blank, shellId, state.target?.shellSessionId])
  useEffect(() => () => { setShellSession(undefined) }, [])

  const target = activeTarget
  const sessionKey = target === undefined ? 'local' : `${target.nodeId}/${target.workspaceId}/${state.sessionId ?? 'draft'}/${String(target.viewNonce ?? 0)}`
  const view = useRemoteChatView(
    ctx,
    active ? state.events : EMPTY_EVENTS,
    active ? state.live : EMPTY_LIVE,
    active ? state.hasMore : false,
    sessionKey,
  )

  const columnRef = useRef<HTMLDivElement | null>(null)
  const revision = state.revision
  useEffect(() => {
    if (!active) return
    const node = columnRef.current
    if (node === null) return
    const scroller = node.closest('[data-conversation-scroll]') as HTMLElement | null
    if (scroller === null) return
    const distance = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight
    if (distance < 160 || revision === 0) scroller.scrollTop = scroller.scrollHeight
  }, [revision, active])

  if (!active || target === undefined) return <ShippedSlot ctx={ctx} entry={shipped} owner={owner} />

  const snapshot = view.snapshot()
  const order = snapshot?.order ?? []
  let body: ReactNode
  if (order.length > 0 && flow !== undefined) {
    body = <FlowSlot ctx={ctx} flow={flow} view={view} owner={owner} state={state} t={t} />
  } else if (state.sessionId === undefined) {
    body = (
      <div style={EMPTY}>
        <div style={EMPTY_TITLE}>{t('page.newSession')}</div>
        <div style={EMPTY_HINT}>{t('page.newSessionHint', { node: target.nodeLabel, name: target.title })}</div>
      </div>
    )
  } else if (state.lastSyncedAt === undefined && state.phase !== 'error') {
    body = (
      <div style={EMPTY} role="status">
        <StateDot state="ongoing" size={14} />
        <div style={EMPTY_TITLE}>{t('page.loading')}</div>
        <div style={EMPTY_HINT}>{t('page.loadingHint', { node: target.nodeLabel })}</div>
      </div>
    )
  } else if (state.lastSyncedAt !== undefined || state.phase !== 'error') {
    body = (
      <div style={EMPTY}>
        <div style={EMPTY_TITLE}>{t('page.empty')}</div>
        <div style={EMPTY_HINT}>{t('page.emptyHint', { node: target.nodeLabel })}</div>
      </div>
    )
  } else {
    body = null
  }

  return (
    <PageBoundary>
      <div data-remote-transcript="" style={TRANSCRIPT}>
        <div ref={columnRef} style={COLUMN}>
          {state.phase === 'error' ? (
            <div style={SYNC_BOX} role="status" data-remote-sync-error="">
              <div style={SYNC_HEAD}>
                <IconWarningOutlineRegular size={15} />
                <span>{t('page.syncInterrupted', { node: target.nodeLabel })}</span>
              </div>
              <div style={SYNC_TEXT}>
                {(state.lastSyncedAt !== undefined ? t('page.syncLastAt', { time: clockLabel(state.lastSyncedAt) }) + ' · ' : '') + t('page.syncDetail')}
              </div>
              {state.error ? <div style={SYNC_REASON}>{state.error}</div> : null}
              <div><Button variant="outline" size="sm" onClick={() => { refreshRemotePage() }}>{t('page.retryNow')}</Button></div>
            </div>
          ) : null}
          {body}
          {state.sendFailure !== undefined ? (
            <div style={SEND_BOX} role="alert" data-remote-send-error="">
              <div style={SEND_HEAD}>
                <span style={{ display: 'inline-flex', flex: 'none', marginTop: 2 }}><IconWarningOutlineRegular size={15} /></span>
                <span>{t('send.failedTitle')}</span>
              </div>
              <div style={SEND_DETAIL}>{state.sendFailure.message}</div>
              <div style={SEND_PREVIEW}>{state.sendFailure.text}</div>
              <div style={SEND_DETAIL}>{t('send.hint')}</div>
              <div style={SEND_ACTIONS}>
                <Button
                  variant="primary"
                  size="sm"
                  disabled={state.sendFailure.retrying || state.sending}
                  onClick={() => { void retryRemoteMessage() }}
                  data-send-retry=""
                >
                  {state.sendFailure.retrying ? t('send.retrying') : t('send.retry')}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    if (restoreTextToComposer(state.sendFailure?.text ?? '')) dismissSendFailure()
                  }}
                  data-send-restore=""
                >
                  {t('send.restore')}
                </Button>
                <Button variant="ghost" size="sm" onClick={() => { dismissSendFailure() }} data-send-dismiss="">
                  {t('send.dismiss')}
                </Button>
              </div>
            </div>
          ) : null}
          {state.composerNotice !== undefined ? (
            <div style={NOTICE_BOX} role="status" data-remote-composer-notice="">
              <div style={NOTICE_TEXT}>{state.composerNotice}</div>
              <Button variant="ghost" size="sm" onClick={() => { dismissComposerNotice() }}>{t('composer.dismissNotice')}</Button>
            </div>
          ) : null}
        </div>
      </div>
    </PageBoundary>
  )
}

/** Draw the shipped Chat flow over the page's assembled snapshot. */
function FlowSlot({ ctx, flow, view, owner, state, t }: {
  ctx: Context
  flow: StoredEntryLike
  view: RemoteChatView
  owner: SeatOwner
  state: RemotePageState
  t: RemoteTranslate
}): ReactNode {
  const proton = protonOf(ctx)
  const target = state.target
  if (proton === undefined) return null
  const snapshot = view.snapshot()
  const order = snapshot?.order ?? []
  const entries = order.map(key => ({ kind: 'node' as const, key }))
  const noop = (): void => {}
  const localUseSession = owner.useSession as ((selector: (snapshot: unknown) => unknown) => unknown) | undefined
  const running = state.running
  const useSession = localUseSession === undefined
    ? (selector: (snapshot: unknown) => unknown) => selector({ running })
    : (selector: (snapshot: unknown) => unknown) => selector({
      ...(localUseSession(value => value) as Record<string, unknown> | undefined),
      running,
    })
  const nodeLabel = target?.nodeLabel ?? ''
  const openRemoteFile = (arg: unknown): Promise<void> => {
    let path = ''
    if (typeof arg === 'string') path = arg
    else if (arg !== null && typeof arg === 'object' && typeof (arg as { path?: unknown }).path === 'string') path = (arg as { path: string }).path
    if (path !== '') setComposerNotice(t('page.remoteFileNotice', { node: nodeLabel, path }))
    return Promise.resolve()
  }
  return proton.entryFace(flow, {
    ...sourcesFor(ctx),
    standard: { ...standardOf(owner), useSession },
    scope: { sessionId: typeof owner.sessionId === 'string' ? owner.sessionId : undefined },
    hookContext: { motion: false },
    owner: {
      ...view.hooks,
      useSession,
      entries,
      pendingInputs: [],
      lastInputTurn: undefined,
      deferCollapse: false,
      cwd: target?.remotePath,
      openFile: openRemoteFile,
      inspectCall: undefined,
      forkAt: noop,
      loadImage: () => Promise.resolve(''),
      useGroupAction,
      useGroupHeaderAction,
    },
  })
}

const TRANSCRIPT: React.CSSProperties = { display: 'flex', flex: 1, minHeight: 0, flexDirection: 'column', paddingTop: 16 }
const COLUMN: React.CSSProperties = {
  display: 'flex', flexDirection: 'column', width: '100%', maxWidth: 'var(--dsh-chat-content-width, 760px)',
  margin: '0 auto', paddingBottom: 24, gap: 12,
}
const EMPTY: React.CSSProperties = {
  display: 'flex', flexDirection: 'column', gap: 8, alignItems: 'center', justifyContent: 'center',
  padding: '72px 24px', textAlign: 'center',
}
const EMPTY_TITLE: React.CSSProperties = { fontSize: 14, color: 'var(--dsw-alias-label-secondary)' }
const EMPTY_HINT: React.CSSProperties = { fontSize: 12, color: 'var(--dsw-alias-label-secondary)', maxWidth: 480 }
const HEADER: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, padding: '6px 0' }
const HEADER_ICON: React.CSSProperties = { display: 'inline-flex', flex: 'none', color: 'var(--dsw-alias-label-tertiary)' }
const HEADER_MAIN: React.CSSProperties = { display: 'flex', flexDirection: 'column', gap: 1, minWidth: 0 }
const HEADER_TITLE: React.CSSProperties = {
  fontSize: 14, fontWeight: 500, lineHeight: '20px', color: 'var(--dsw-alias-label-primary)',
  whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
}
const HEADER_PATH: React.CSSProperties = {
  fontSize: 12, lineHeight: '16px', color: 'var(--dsw-alias-label-tertiary)',
  whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
}
const HEADER_TAGS: React.CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 6, flex: 'none', marginLeft: 'auto' }
const HEADER_RUNNING: React.CSSProperties = {
  display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12, color: 'var(--dsw-alias-label-secondary)',
}
const HEADER_BACK: React.CSSProperties = { flex: 'none' }
const SYNC_BOX: React.CSSProperties = {
  display: 'flex', flexDirection: 'column', gap: 8, padding: 12, borderRadius: 'var(--dsw-radius-lg)',
  border: '0.5px solid color-mix(in srgb, var(--dsw-alias-state-warn-primary) 40%, transparent)',
  background: 'var(--dsw-alias-state-warn-tertiary)', marginBottom: 8,
}
const SYNC_HEAD: React.CSSProperties = {
  display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, lineHeight: '20px', fontWeight: 500,
  color: 'var(--dsw-alias-label-primary)',
}
const SYNC_TEXT: React.CSSProperties = { fontSize: 13, lineHeight: '20px', color: 'var(--dsw-alias-label-secondary)' }
const SYNC_REASON: React.CSSProperties = { fontSize: 12, lineHeight: '18px', color: 'var(--dsw-alias-label-tertiary)', overflowWrap: 'anywhere' }
const SEND_BOX: React.CSSProperties = {
  display: 'flex', flexDirection: 'column', gap: 10, padding: 12, borderRadius: 'var(--dsw-radius-md)',
  background: 'color-mix(in srgb, var(--dsw-alias-state-error-primary) 10%, transparent)',
}
const SEND_HEAD: React.CSSProperties = {
  display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: 13, lineHeight: '20px', fontWeight: 500,
  color: 'var(--dsw-alias-state-error-primary)',
}
const SEND_DETAIL: React.CSSProperties = { fontSize: 12, lineHeight: '18px', color: 'var(--dsw-alias-label-secondary)', overflowWrap: 'anywhere' }
const SEND_PREVIEW: React.CSSProperties = {
  padding: '8px 10px', borderRadius: 'var(--dsw-radius-sm)', background: 'var(--dsw-alias-bg-module-platform)',
  fontSize: 13, lineHeight: '20px', color: 'var(--dsw-alias-label-primary)', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere',
}
const SEND_ACTIONS: React.CSSProperties = { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8 }
const NOTICE_BOX: React.CSSProperties = {
  display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8,
  padding: '10px 12px', borderRadius: 'var(--dsw-radius-md)', border: '0.5px solid var(--dsw-alias-border-l2)',
  background: 'var(--dsw-alias-bg-layer-1)',
}
const NOTICE_TEXT: React.CSSProperties = { fontSize: 12, lineHeight: '18px', color: 'var(--dsw-alias-label-secondary)', flex: 1, minWidth: 0 }
