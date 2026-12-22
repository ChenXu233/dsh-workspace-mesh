/**
 * Add a remote workspace: browse a machine's folders with the shipped dialog
 * and register the chosen directory on the machine that owns it.
 *
 * The official `DirectoryBrowser` owns Miller columns, breadcrumbs, path edit,
 * new folder and hidden-files toggle (D18). Our context bands add the pieces a
 * remote flow needs: a persistent target-machine selector (switchable at any
 * time), real tri-state status, inline failure alerts, the exact target path and
 * an editable display name. Confirming registers the directory and opens a fresh
 * remote session draft in it.
 */
import { useCallback, useEffect, useMemo, useState, type JSX } from 'react'
import { Button, IconChevronDownOutlineRegular, Menu, Modal, Tag } from '@deepseek-ai/dsh-client-ui-primitives'
import type { DirectoryListing } from '@deepseek-ai/dsh-api-remotes/client'
import { DirectoryBrowser } from '../../vendor/ui-directory-picker-browse/src/client/DirectoryBrowser'
import type { RemoteTranslate } from './locales'
import type { DispatchTarget, PeerStatus } from './dispatch-target'
import { openNewRemoteSession, openRemoteSession } from './remote-session'
import {
  browseRemote, createRemoteWorkspace, mkdirRemote, remoteWorkspaceSource,
  useRemoteNodes, useRemoteWorkspaces,
} from './remote-workspaces'
import type { RemoteNodeRow, RemoteWorkspaceRow } from './remote-workspaces'

export interface RemoteWorkspaceDialogProps {
  open: boolean
  onClose: () => void
  t: RemoteTranslate
  onNotify?: (message: string) => void
  /** Preselect a target machine when opened from a machine row. */
  initialNodeId?: string | undefined
}

function baseName(path: string): string {
  const trimmed = path.replace(/[\/]+$/u, '')
  return trimmed.split(/[\/]/u).pop() || path
}

function parentOf(path: string): string | undefined {
  const cleaned = path.replace(/[\/]+$/u, '')
  const cut = Math.max(cleaned.lastIndexOf('/'), cleaned.lastIndexOf('\\'))
  if (cut <= 0) return undefined
  return cleaned.slice(0, cut)
}

function normalizePath(path: string): string {
  return path.replace(/\\/gu, '/').replace(/\/+$/, '')
}

function statusKeyOf(status: PeerStatus): 'status.online' | 'status.offline' | 'status.unknown' {
  return status === 'online' ? 'status.online' : status === 'offline' ? 'status.offline' : 'status.unknown'
}

function MachineSelect({ value, nodes, onChange, t }: {
  value: string
  nodes: readonly RemoteNodeRow[]
  onChange: (nodeId: string) => void
  t: RemoteTranslate
}): JSX.Element {
  const [open, setOpen] = useState(false)
  const current = nodes.find(node => node.nodeId === value)
  return (
    <Menu
      open={open}
      onClose={() => { setOpen(false) }}
      items={nodes.map(node => ({ id: node.nodeId, label: `${node.label} · ${t(statusKeyOf(node.status))}` }))}
      selectedId={value}
      onSelect={(id) => { onChange(id); setOpen(false) }}
      align="start"
      portal
      anchor={
        <button
          type="button"
          style={SELECTOR}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label={t('dialog.node')}
          onClick={() => { setOpen(!open) }}
        >
          <span style={SELECTOR_TEXT}>{current ? current.label : value}</span>
          <IconChevronDownOutlineRegular size={14} />
        </button>
      }
    />
  )
}

function rowTarget(row: RemoteWorkspaceRow): DispatchTarget {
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

export function RemoteWorkspaceDialog({ open, onClose, t, onNotify, initialNodeId }: RemoteWorkspaceDialogProps): JSX.Element {
  const nodes = useRemoteNodes()
  const workspaces = useRemoteWorkspaces()
  const [nodeId, setNodeId] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [targetPath, setTargetPath] = useState<string | null>(null)
  const [name, setName] = useState('')
  const lastPathRef = useMemo(() => ({ value: '' }), [])

  useEffect(() => {
    if (!open) return
    setError(null)
    setBusy(false)
    setTargetPath(null)
    lastPathRef.value = ''
    const preferred = nodes.find(node => node.status === 'online') ?? nodes[0]
    const preset = initialNodeId !== undefined && initialNodeId !== '' && nodes.some(node => node.nodeId === initialNodeId)
      ? initialNodeId
      : (preferred ? preferred.nodeId : '')
    setNodeId(preset)
    setName('')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialNodeId])

  const selectedNode = nodes.find(node => node.nodeId === nodeId)
  const startPath = useMemo(() => {
    const row = workspaces.find(candidate => candidate.nodeId === nodeId)
    return row === undefined ? undefined : parentOf(row.remotePath)
  }, [workspaces, nodeId])

  const calls = useMemo(() => ({
    async listDirectory(path?: string, signal?: AbortSignal): Promise<DirectoryListing> {
      if (nodeId === '') throw new Error(t('dialog.noNodes'))
      const listing = await browseRemote(nodeId, path ?? startPath ?? '')
      if (signal?.aborted === true) throw new Error('aborted')
      return {
        path: listing.path,
        home: listing.home,
        crumbs: listing.crumbs.map(crumb => ({ ...crumb })),
        entries: listing.entries.map(entry => ({ ...entry })),
        truncated: listing.truncated,
      }
    },
    async createDirectory(path: string, folderName: string): Promise<string> {
      return await mkdirRemote(nodeId, path, folderName)
    },
  }), [nodeId, t, startPath])

  const handleTargetPathChange = useCallback((path: string | null): void => {
    setTargetPath(prev => (prev === path ? prev : path))
    if (path !== null && path !== lastPathRef.value) {
      lastPathRef.value = path
      setName(baseName(path))
    }
  }, [lastPathRef])

  const switchMachine = (nextId: string): void => {
    if (nextId === nodeId) return
    lastPathRef.value = ''
    setTargetPath(null)
    setName('')
    setError(null)
    setNodeId(nextId)
  }

  const cleanTarget = targetPath === null ? '' : normalizePath(targetPath)
  const existing = targetPath === null ? undefined : workspaces.find(
    row => row.nodeId === nodeId && normalizePath(row.remotePath) === cleanTarget,
  )
  const statusText = selectedNode !== undefined ? t(statusKeyOf(selectedNode.status)) : t('status.unknown')

  const commit = (path: string): void => {
    if (nodeId === '' || busy) return
    if (existing !== undefined) {
      onClose()
      const target = rowTarget(existing)
      const first = existing.sessionRows[0]
      if (first !== undefined) openRemoteSession(target, first.sessionId)
      else openNewRemoteSession(target)
      onNotify?.(t('dialog.openedToast', { name: existing.title || baseName(path) }))
      return
    }
    const title = name.trim() !== '' ? name.trim() : baseName(path)
    setBusy(true)
    setError(null)
    createRemoteWorkspace(nodeId, path, title)
      .then(created => {
        const freshRows = remoteWorkspaceSource.getSnapshot()
        const cleanCreated = normalizePath(created.path)
        const found = freshRows.find(row =>
          row.nodeId === nodeId && (
            (created.workspaceId !== undefined && row.workspaceId === created.workspaceId)
            || normalizePath(row.remotePath) === cleanCreated
          ))
        onClose()
        if (found !== undefined) {
          openNewRemoteSession(rowTarget(found))
          onNotify?.(t('dialog.addedToast', { name: found.title || created.title }))
        } else if (created.workspaceId !== undefined) {
          openNewRemoteSession({
            nodeId,
            nodeLabel: selectedNode?.label || nodeId,
            workspaceId: created.workspaceId,
            title: created.title,
            remotePath: created.path,
            online: selectedNode?.online ?? false,
            status: selectedNode?.status ?? 'unknown',
          })
          onNotify?.(t('dialog.addedToast', { name: created.title }))
        } else {
          onNotify?.(t('dialog.addedToast', { name: created.title }))
        }
      })
      .catch((reason: unknown) => {
        setError(reason instanceof Error ? reason.message : String(reason))
      })
      .finally(() => {
        setBusy(false)
      })
  }

  if (open && nodes.length === 0) {
    return (
      <Modal open onClose={onClose} closeLabel={t('dialog.close')} title={t('dialog.title')}
        footer={<Button variant="outline" size="sm" onClick={onClose}>{t('dialog.cancel')}</Button>}>
        <div style={MUTED} role="status">{t('dialog.noNodes')}</div>
      </Modal>
    )
  }

  return (
    <DirectoryBrowser
      key={nodeId || 'none'}
      open={open && nodeId !== ''}
      busy={busy}
      listDirectory={calls.listDirectory}
      create={{
        directory: calls.createDirectory,
        labels: {
          newFolder: t('browser.newFolder'),
          folderName: t('browser.folderName'),
          untitledFolder: t('browser.untitledFolder'),
          createIn: nameParam => t('browser.createIn', { name: nameParam }),
          create: t('browser.create'),
        },
      }}
      onOpen={commit}
      onClose={onClose}
      confirmDisabled={busy || (existing === undefined && name.trim() === '')}
      onTargetPathChange={handleTargetPathChange}
      labels={{
        title: t('browser.title'),
        home: t('browser.home'),
        cancel: t('browser.cancel'),
        open: existing !== undefined ? t('dialog.openExisting') : (busy ? t('dialog.adding') : t('browser.open')),
        editPath: t('browser.editPath'),
        loading: t('browser.loading'),
        truncated: t('browser.truncated'),
        showHidden: t('browser.showHidden'),
      }}
      contextHeader={
        <>
          <div style={CONTEXT_ROW}>
            <span style={CONTEXT_LABEL}>{t('dialog.node')}</span>
            <MachineSelect value={nodeId} nodes={nodes} onChange={switchMachine} t={t} />
            <span style={STATUS_SLOT}>
              <Tag tone={selectedNode?.status === 'online' ? 'success' : selectedNode?.status === 'offline' ? 'danger' : 'neutral'}>
                {statusText}
              </Tag>
            </span>
          </div>
          <p style={HINT}>{t('dialog.hint')}</p>
          {selectedNode !== undefined && selectedNode.status !== 'online' ? (
            <div style={CAUTION} role="status">{t('dialog.statusHint', { status: statusText })}</div>
          ) : null}
        </>
      }
      contextFooter={
        <>
          <div style={TARGET_ROW}>
            <span style={CONTEXT_LABEL}>{t('dialog.targetDir')}</span>
            <code style={PATH_CODE}>{targetPath ?? t('browser.loading')}</code>
            {existing !== undefined ? <Tag tone="neutral">{t('dialog.inList')}</Tag> : null}
          </div>
          {existing === undefined ? (
            <div style={NAME_ROW}>
              <label htmlFor="dwm-remote-ws-name" style={NAME_LABEL}>{t('dialog.name')}</label>
              <input
                id="dwm-remote-ws-name"
                style={INPUT}
                value={name}
                disabled={busy}
                onChange={event => { setName(event.target.value) }}
              />
            </div>
          ) : null}
          {error !== null ? (
            <div style={ERROR_BOX} role="alert">{error}</div>
          ) : null}
        </>
      }
    />
  )
}

const MUTED: React.CSSProperties = { fontSize: 13, lineHeight: '20px', color: 'var(--dsw-alias-label-secondary)' }
const CONTEXT_ROW: React.CSSProperties = { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8 }
const CONTEXT_LABEL: React.CSSProperties = { fontSize: 13, fontWeight: 500, color: 'var(--dsw-alias-label-primary)', flex: 'none' }
const STATUS_SLOT: React.CSSProperties = { marginLeft: 'auto' }
const SELECTOR: React.CSSProperties = {
  display: 'inline-flex', alignItems: 'center', gap: 8, height: 32, padding: '0 10px 0 12px',
  border: 'none', borderRadius: 'var(--dsw-radius-md)', background: 'var(--dsw-alias-bg-module-platform)',
  color: 'var(--dsw-alias-label-primary)', font: 'inherit', fontSize: 13, cursor: 'pointer', maxWidth: 280,
}
const SELECTOR_TEXT: React.CSSProperties = { overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis' }
const HINT: React.CSSProperties = { margin: 0, fontSize: 12, lineHeight: '18px', color: 'var(--dsw-alias-label-secondary)' }
const CAUTION: React.CSSProperties = {
  padding: '8px 10px', borderRadius: 'var(--dsw-radius-sm)', fontSize: 12, lineHeight: '18px',
  border: '0.5px solid color-mix(in srgb, var(--dsw-alias-state-warn-primary) 40%, transparent)',
  background: 'var(--dsw-alias-state-warn-tertiary)', color: 'var(--dsw-alias-label-secondary)',
}
const TARGET_ROW: React.CSSProperties = { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8 }
const PATH_CODE: React.CSSProperties = {
  fontFamily: 'var(--ds-font-family-code, ui-monospace, monospace)', fontSize: 12,
  color: 'var(--dsw-alias-label-primary)', overflowWrap: 'anywhere',
}
const NAME_ROW: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 10 }
const NAME_LABEL: React.CSSProperties = { fontSize: 13, color: 'var(--dsw-alias-label-primary)', flex: 'none' }
const INPUT: React.CSSProperties = {
  flex: 1, minWidth: 0, height: 32, padding: '0 8px', boxSizing: 'border-box',
  border: '0.5px solid var(--dsw-alias-border-l4)', borderRadius: 'var(--dsw-radius-md)',
  background: 'var(--dsw-alias-bg-layer-1)', color: 'var(--dsw-alias-label-primary)', fontSize: 14, lineHeight: '22px',
}
const ERROR_BOX: React.CSSProperties = {
  padding: '8px 10px', borderRadius: 'var(--dsw-radius-sm)', fontSize: 12, lineHeight: '18px',
  background: 'color-mix(in srgb, var(--dsw-alias-state-error-primary) 10%, transparent)',
  color: 'var(--dsw-alias-state-error-primary)', overflowWrap: 'anywhere',
}
