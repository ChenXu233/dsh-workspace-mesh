/**
 * Remote tree inside the workspace list region (`workspace.list`).
 *
 * Four levels: collapsible「远程工作区」root → machine groups → synced peer
 * workspaces → peer Sessions. Rendered by `protonWorkspace.addSection` so the
 * section never competes for `sidebar.workspaces` with proton's adapter; with
 * `protonWorkspaceLayout` set to `stacked` it flows under the shipped list in
 * one scroll area, and under older adapters it still works in the split pane.
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties, type JSX } from 'react'
import {
  IconChevronDownOutlineRegular, IconChevronRightOutlineRegular, IconCloseOutlineRegular,
  IconGlobeOutlineRegular, IconNewChatOutlineRegular, IconProjectAddOutlineRegular,
  IconSearchOutlineRegular, StateDot, Toast, Tooltip, relativeTime,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { WorkspaceBrowserProps } from '../../vendor/ui-workspace/src/client/contract/slots.ts'
import { RemoteProjectRowItem } from '../../vendor/ui-workspace/src/client/rows/Rows.tsx'
import css from '../../vendor/ui-workspace/src/client/rows/Rows.module.css'
import type { GroupNode } from '../../vendor/ui-workspace/src/client/tree.ts'
import type { RemoteTranslate } from './locales'
import { RemoteWorkspaceDialog } from './remote-picker'
import { openNewRemoteSession, openRemoteSession, useRemotePageState } from './remote-session'
import type { DispatchTarget, PeerStatus } from './dispatch-target'
import { useRemoteNodes, useRemoteWorkspaces } from './remote-workspaces'
import { buildMachineTreeViews, treeWorkspaceKey, workspaceDisplayTitle } from './remote-tree'
import type { RemoteNodeRow, RemoteSessionRow, RemoteWorkspaceRow } from './remote-workspaces'

type RowTranslate = WorkspaceBrowserProps['t']
const CSS_EXTRA = css as Record<string, string>

const LS_ROOT = 'dwm.remoteRootOpen'
const LS_MACHINES = 'dwm.remoteExpandedMachines'
const LS_WORKSPACES = 'dwm.remoteExpandedWorkspaces'

function readJson(key: string): unknown {
  try {
    const raw = localStorage.getItem(key)
    return raw === null ? undefined : JSON.parse(raw)
  } catch {
    return undefined
  }
}

function writeJson(key: string, value: unknown): void {
  try { localStorage.setItem(key, JSON.stringify(value)) } catch { /* storage optional */ }
}

function readStringSet(key: string): Set<string> | null {
  const value = readJson(key)
  if (!Array.isArray(value)) return null
  return new Set(value.filter((item): item is string => typeof item === 'string'))
}

function baseName(path: string): string {
  const trimmed = path.replace(/[\/]+$/u, '')
  return trimmed.split(/[\/]/u).pop() || path
}

function workspaceTitle(row: RemoteWorkspaceRow): string {
  return row.title === '' ? baseName(row.remotePath) : row.title
}

function groupOf(row: RemoteWorkspaceRow, expanded: boolean, active: boolean): GroupNode {
  return {
    key: treeWorkspaceKey(row),
    workspaceId: undefined,
    cwd: row.remotePath,
    createdAt: undefined,
    label: workspaceDisplayTitle(row),
    sessionCount: row.sessionRows.length,
    expanded,
    containsCurrent: active,
    sessions: [],
    remote: {
      nodeId: row.nodeId,
      nodeLabel: row.nodeLabel,
      workspaceId: row.workspaceId,
      remotePath: row.remotePath,
      online: row.online,
      status: row.status,
    },
  }
}

function timeLabel(updatedAt: number, now: number, rowT: RowTranslate): string {
  const { unit, n } = relativeTime(updatedAt, now)
  return unit === 'now' ? rowT('time.now') : rowT(`time.${unit}`, { n })
}

function SessionRowBody({ session, now, rowT }: {
  session: RemoteSessionRow
  now: number
  rowT: RowTranslate
}): JSX.Element {
  const label = session.title === '' ? rowT('session.untitled') : session.title
  return (
    <>
      <span className={css.slot}>
        {session.busy ? <StateDot state="ongoing" size={10} /> : null}
      </span>
      <span className={css.title}>{label}</span>
      {session.updatedAt > 0 && !session.busy && (
        <span className={css.rowResting}>
          <span className={css.time}>{timeLabel(session.updatedAt, now, rowT)}</span>
        </span>
      )}
    </>
  )
}

function SessionLeafRow({ session, nodeLabel, now, t, rowT, current = false, draft = false, onOpen }: {
  session: RemoteSessionRow
  nodeLabel: string
  now: number
  t: RemoteTranslate
  rowT: RowTranslate
  current?: boolean
  draft?: boolean
  onOpen?: () => void
}): JSX.Element {
  const className = (current ? css.sessionRow + ' ' + css.selected : css.sessionRow) + ' ' + CSS_EXTRA.remoteSessionItem
  return (
    <Tooltip label={t('session.remoteHint', { node: nodeLabel })} side="right" delayMs={600}>
      <div
        className={className}
        style={{ paddingLeft: 40 }}
        role="treeitem"
        aria-level={4}
        tabIndex={current ? -1 : 0}
        aria-selected={current}
        aria-current={current ? 'true' : undefined}
        data-remote-session={session.sessionId || undefined}
        data-remote-draft={draft ? '' : undefined}
        data-remote-current={current ? '' : undefined}
        onClick={current ? undefined : onOpen}
        onKeyDown={current ? undefined : (event) => {
          if (event.key !== 'Enter' && event.key !== ' ') return
          event.preventDefault()
          onOpen?.()
        }}
      >
        {draft ? (
          <>
            <span className={css.slot}><IconNewChatOutlineRegular size={13} /></span>
            <span className={css.title}>{t('section.current')}</span>
          </>
        ) : (
          <SessionRowBody session={session} now={now} rowT={rowT} />
        )}
      </div>
    </Tooltip>
  )
}

function currentRowOf(row: RemoteWorkspaceRow, sessionId: string, running: boolean, t: RemoteTranslate): RemoteSessionRow {
  const known = row.sessionRows.find(session => session.sessionId === sessionId)
  if (known !== undefined && known.title !== '') return { ...known, busy: running || known.busy }
  return { sessionId, title: t('section.current'), updatedAt: known?.updatedAt ?? 0, busy: running }
}

function targetOf(row: RemoteWorkspaceRow): DispatchTarget {
  return {
    nodeId: row.nodeId,
    nodeLabel: row.nodeLabel,
    workspaceId: row.workspaceId,
    title: row.title,
    remotePath: row.remotePath,
    online: row.online,
    status: row.status,
  }
}

function statusTextOf(status: PeerStatus, t: RemoteTranslate): string {
  return status === 'online' ? t('status.online') : status === 'offline' ? t('status.offline') : t('status.unknown')
}

export interface RemoteSectionProps {
  t: RemoteTranslate
  rowT: RowTranslate
}

export function RemoteSection({ t, rowT }: RemoteSectionProps): JSX.Element {
  const workspaces = useRemoteWorkspaces()
  const nodes = useRemoteNodes()
  const page = useRemotePageState()
  const [pickerState, setPickerState] = useState<{ open: boolean, nodeId?: string | undefined }>({ open: false })
  const [toast, setToast] = useState<{ id: number, text: string } | null>(null)
  const [rootOpen, setRootOpen] = useState<boolean>(() => readJson(LS_ROOT) !== false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [expandedMachines, setExpandedMachines] = useState<Set<string> | null>(() => readStringSet(LS_MACHINES))
  const [expandedWorkspaces, setExpandedWorkspaces] = useState<Set<string>>(() => readStringSet(LS_WORKSPACES) ?? new Set())
  const autoSeeded = useRef(expandedMachines !== null)
  const now = Date.now()

  const allMachineViews = useMemo(() => buildMachineTreeViews({ nodes, workspaces, query: '' }), [nodes, workspaces])
  const machineViews = useMemo(() => buildMachineTreeViews({ nodes, workspaces, query: searchQuery }), [nodes, workspaces, searchQuery])
  const filtering = searchQuery.trim() !== ''

  const activeNodeId = page.target?.nodeId
  const activeKey = page.target === undefined ? undefined : treeWorkspaceKey(page.target)

  // Initial default: expand one machine (active target's machine, else first with
  // workspaces) and its workspaces so all four levels are immediately readable.
  useEffect(() => {
    if (autoSeeded.current || allMachineViews.length === 0) return
    autoSeeded.current = true
    const preferred =
      (activeNodeId !== undefined ? allMachineViews.find(v => v.node.nodeId === activeNodeId) : undefined)
      ?? allMachineViews.find(v => v.rows.length > 0)
      ?? allMachineViews[0]!
    setExpandedMachines(new Set([preferred.node.nodeId]))
    setExpandedWorkspaces(prev => {
      const next = new Set(prev)
      for (const item of preferred.rows) next.add(treeWorkspaceKey(item.row))
      return next
    })
  }, [allMachineViews, activeNodeId])

  useEffect(() => {
    if (activeNodeId === undefined) return
    setExpandedMachines(prev => {
      const base = prev ?? new Set([activeNodeId])
      if (base.has(activeNodeId)) return base
      const next = new Set(base)
      next.add(activeNodeId)
      return next
    })
    if (activeKey !== undefined) {
      setExpandedWorkspaces(prev => {
        if (prev.has(activeKey)) return prev
        const next = new Set(prev)
        next.add(activeKey)
        return next
      })
    }
  }, [activeNodeId, activeKey])

  const toggleRoot = (): void => {
    setRootOpen(prev => {
      writeJson(LS_ROOT, !prev)
      return !prev
    })
  }

  const toggleMachine = (nodeId: string): void => {
    setExpandedMachines(prev => {
      const next = new Set(prev ?? [])
      if (next.has(nodeId)) next.delete(nodeId)
      else next.add(nodeId)
      writeJson(LS_MACHINES, [...next])
      return next
    })
  }

  const toggleWorkspace = (key: string): void => {
    setExpandedWorkspaces(prev => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      writeJson(LS_WORKSPACES, [...next])
      return next
    })
  }

  const openPicker = (nodeId?: string): void => {
    setPickerState({ open: true, nodeId })
  }

  const bodyVisible = rootOpen || filtering

  return (
    <section data-remote-section="" data-remote-root-open={bodyVisible ? 'true' : 'false'} style={SECTION}>
      <div role="tree" aria-label={t('section.title')}>
        <div
          className={css.projectRow + ' ' + CSS_EXTRA.remoteRow}
          style={ROOT_ROW}
          role="treeitem"
          aria-level={1}
          aria-expanded={bodyVisible}
          tabIndex={0}
          data-remote-root-row=""
          onClick={toggleRoot}
          onKeyDown={(event) => {
            if (event.target !== event.currentTarget) return
            if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); toggleRoot() }
          }}
        >
          <span className={css.slot} style={ICON_SLOT}>
            {bodyVisible ? <IconChevronDownOutlineRegular size={13} /> : <IconChevronRightOutlineRegular size={13} />}
          </span>
          <span style={ROOT_TITLE}>{t('section.title')}</span>
          <span className={css.rowActions} style={{ opacity: 1, pointerEvents: 'auto' }}>
            <Tooltip label={t('section.filter')} side="bottom" delayMs={400}>
              <button
                type="button"
                className={css.iconButton}
                aria-label={t('section.filter')}
                aria-pressed={searchOpen || filtering}
                data-remote-filter-toggle=""
                onClick={(event) => {
                  event.stopPropagation()
                  if (filtering && !searchOpen) { setSearchOpen(true); return }
                  const next = !searchOpen
                  setSearchOpen(next)
                  if (!next) setSearchQuery('')
                }}
              >
                <IconSearchOutlineRegular size={14} />
              </button>
            </Tooltip>
            <Tooltip label={t('section.add')} side="bottom" delayMs={400}>
              <button
                type="button"
                className={css.iconButton}
                aria-label={t('section.add')}
                onClick={(event) => { event.stopPropagation(); openPicker(undefined) }}
              >
                <IconProjectAddOutlineRegular size={14} />
              </button>
            </Tooltip>
          </span>
        </div>

        {searchOpen || filtering ? (
          <div style={FILTER_WRAP}>
            <input
              style={FILTER_INPUT}
              value={searchQuery}
              aria-label={t('section.filterPlaceholder')}
              placeholder={t('section.filterPlaceholder')}
              onChange={(event) => { setSearchQuery(event.target.value) }}
              data-remote-filter-input=""
            />
            {filtering ? (
              <button type="button" style={FILTER_CLEAR} aria-label={t('dialog.close')} onClick={() => { setSearchQuery('') }}>
                <IconCloseOutlineRegular size={12} />
              </button>
            ) : null}
          </div>
        ) : null}

        {bodyVisible ? (
          <div role="group">
            {allMachineViews.length === 0 ? (
              <div style={EMPTY_ROOT} role="status">{t('section.noMachines')}</div>
            ) : machineViews.length === 0 && filtering ? (
              <div style={EMPTY_ROOT} role="status">{t('section.noMatches')}</div>
            ) : machineViews.map(view => {
              const machineOpen = filtering ? true : (expandedMachines?.has(view.node.nodeId) ?? false)
              const label = view.node.label || view.node.nodeId
              return (
                <div key={view.node.nodeId}>
                  <div
                    className={css.projectRow + ' ' + CSS_EXTRA.remoteRow}
                    style={MACHINE_ROW}
                    role="treeitem"
                    aria-level={2}
                    aria-expanded={machineOpen}
                    tabIndex={0}
                    data-remote-machine={view.node.nodeId}
                    data-remote-machine-status={view.node.status}
                    onClick={() => { toggleMachine(view.node.nodeId) }}
                    onKeyDown={(event) => {
                      if (event.target !== event.currentTarget) return
                      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); toggleMachine(view.node.nodeId) }
                      else if (event.key === 'ArrowRight' && !machineOpen) { event.preventDefault(); toggleMachine(view.node.nodeId) }
                      else if (event.key === 'ArrowLeft' && machineOpen) { event.preventDefault(); toggleMachine(view.node.nodeId) }
                    }}
                  >
                    <span className={css.slot} style={ICON_SLOT}>
                      {machineOpen ? <IconChevronDownOutlineRegular size={12} /> : <IconChevronRightOutlineRegular size={12} />}
                    </span>
                    <span className={css.slot}>
                      <IconGlobeOutlineRegular className={view.node.status !== 'online' ? css.offline : undefined} />
                    </span>
                    <span className={css.projectText}>
                      <span className={css.title} style={MACHINE_TITLE}>{label}</span>
                    </span>
                    <span style={MACHINE_STATUS_STYLE(view.node.status)}>{statusTextOf(view.node.status, t)}</span>
                    <span className={css.rowActions} style={{ flex: 'none', marginLeft: 2 }}>
                      <Tooltip label={t('section.addOnMachine')} side="bottom" delayMs={400} portal>
                        <button
                          type="button"
                          className={css.iconButton}
                          aria-label={t('section.addOnMachineAria', { name: label })}
                          data-remote-machine-add={view.node.nodeId}
                          onClick={(event) => { event.stopPropagation(); openPicker(view.node.nodeId) }}
                        >
                          <IconProjectAddOutlineRegular size={14} />
                        </button>
                      </Tooltip>
                    </span>
                  </div>
                  {machineOpen ? (
                    <div role="group">
                      {view.rows.map(({ row, sessions, wsMatched }) => {
                        const key = treeWorkspaceKey(row)
                        const open = filtering ? true : expandedWorkspaces.has(key)
                        const active = key === activeKey
                        const title = workspaceDisplayTitle(row)
                        const otherSessions = filtering && !wsMatched
                          ? sessions
                          : sessions.filter(session => !(active && session.sessionId === page.sessionId))
                        const showDraft = active && page.sessionId === undefined
                        return (
                          <div key={key}>
                            <RemoteProjectRowItem
                              group={groupOf(row, open, active)}
                              containsCurrentDescendant={active}
                              t={rowT}
                              indentPx={24}
                              showMachineSuffix={false}
                              onToggle={() => { toggleWorkspace(key) }}
                              onCreateSession={() => {
                                setExpandedWorkspaces(prev => {
                                  const next = new Set(prev)
                                  next.add(key)
                                  writeJson(LS_WORKSPACES, [...next])
                                  return next
                                })
                                openNewRemoteSession(targetOf(row))
                              }}
                              createLabel={t('section.newSession')}
                              copyLabel={t('row.copyLabel')}
                              copiedLabel={t('row.copiedLabel')}
                              createAriaLabel={t('section.newSessionAria', { name: title })}
                            />
                            {open ? (
                              <div role="group">
                                {showDraft ? (
                                  <SessionLeafRow
                                    session={{ sessionId: '', title: t('section.current'), updatedAt: 0, busy: false }}
                                    nodeLabel={row.nodeLabel}
                                    now={now}
                                    t={t}
                                    rowT={rowT}
                                    current
                                    draft
                                  />
                                ) : null}
                                {active && page.sessionId !== undefined ? (
                                  <SessionLeafRow
                                    key={page.sessionId}
                                    session={currentRowOf(row, page.sessionId, page.running, t)}
                                    nodeLabel={row.nodeLabel}
                                    now={now}
                                    t={t}
                                    rowT={rowT}
                                    current
                                  />
                                ) : null}
                                {otherSessions.map(session => (
                                  <SessionLeafRow
                                    key={session.sessionId}
                                    session={session}
                                    nodeLabel={row.nodeLabel}
                                    now={now}
                                    t={t}
                                    rowT={rowT}
                                    onOpen={() => { openRemoteSession(targetOf(row), session.sessionId) }}
                                  />
                                ))}
                                {otherSessions.length === 0 && !showDraft && !(active && page.sessionId !== undefined) ? (
                                  <div style={EMPTY_WS}>
                                    <div style={EMPTY_TEXT}>{t('section.emptyGroup')}</div>
                                    <button
                                      type="button"
                                      style={EMPTY_BTN}
                                      onClick={() => { openNewRemoteSession(targetOf(row)) }}
                                    >
                                      <IconNewChatOutlineRegular size={12} />
                                      <span>{t('section.newSession')}</span>
                                    </button>
                                  </div>
                                ) : null}
                              </div>
                            ) : null}
                          </div>
                        )
                      })}
                    </div>
                  ) : null}
                </div>
              )
            })}
          </div>
        ) : null}
      </div>
      <RemoteWorkspaceDialog
        open={pickerState.open}
        initialNodeId={pickerState.nodeId}
        onClose={() => { setPickerState({ open: false }) }}
        t={t}
        onNotify={text => { setToast({ id: Date.now() + Math.random(), text }) }}
      />
      {toast !== null ? (
        <Toast key={toast.id} text={toast.text} tone="success" onDone={() => { setToast(null) }} />
      ) : null}
    </section>
  )
}

const SECTION: CSSProperties = { flex: 'none', display: 'flex', flexDirection: 'column', paddingBottom: 8, minWidth: 0 }
const ROOT_ROW: CSSProperties = { height: 32, paddingLeft: 6, fontWeight: 500 }
const ICON_SLOT: CSSProperties = { display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }
const ROOT_TITLE: CSSProperties = { flex: 1, minWidth: 0, fontSize: 13, lineHeight: '20px', color: 'var(--dsw-alias-label-primary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }
const MACHINE_ROW: CSSProperties = { height: 32, paddingLeft: 8, fontWeight: 400 }
const MACHINE_TITLE: CSSProperties = { fontSize: 13, fontWeight: 500, overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis' }
function MACHINE_STATUS_STYLE(status: PeerStatus): CSSProperties {
  return {
    flex: 'none', fontSize: 11, lineHeight: '16px', marginLeft: 'auto', marginRight: 4,
    color: status === 'offline' ? 'var(--dsw-alias-state-error-primary)' : 'var(--dsw-alias-label-tertiary)',
  }
}
const FILTER_WRAP: CSSProperties = { display: 'flex', alignItems: 'center', gap: 4, margin: '2px 8px 6px 28px' }
const FILTER_INPUT: CSSProperties = {
  flex: 1, minWidth: 0, height: 26, boxSizing: 'border-box', padding: '0 8px',
  border: '0.5px solid var(--dsw-alias-border-l2)', borderRadius: 'var(--dsw-radius-sm)',
  background: 'var(--dsw-alias-bg-layer-1)', color: 'var(--dsw-alias-label-primary)', fontSize: 12,
}
const FILTER_CLEAR: CSSProperties = {
  flex: 'none', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 22, height: 22,
  border: 'none', borderRadius: 'var(--dsw-radius-xs)', background: 'transparent', color: 'var(--dsw-alias-label-tertiary)', cursor: 'pointer',
}
const EMPTY_ROOT: CSSProperties = { padding: '8px 12px 10px 28px', fontSize: 12, lineHeight: '18px', color: 'var(--dsw-alias-label-tertiary)' }
const EMPTY_WS: CSSProperties = { padding: '4px 8px 6px 40px', display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 6 }
const EMPTY_TEXT: CSSProperties = { fontSize: 12, lineHeight: '18px', color: 'var(--dsw-alias-label-tertiary)' }
const EMPTY_BTN: CSSProperties = {
  display: 'inline-flex', alignItems: 'center', gap: 4, height: 24, padding: '0 8px',
  border: '0.5px solid var(--dsw-alias-border-l2)', borderRadius: 'var(--dsw-radius-sm)',
  background: 'transparent', color: 'var(--dsw-alias-label-secondary)', font: 'inherit', fontSize: 12, cursor: 'pointer',
}
