/**
 * The dispatch target chip in the composer tool row.
 *
 * Rendered only while the remote page owns this conversation. It also hosts
 * the bridge to `inputActions` so failed messages can be restored to the
 * input box and attachment counts can guard remote text sends.
 */
import { useEffect, useRef } from 'react'
import type { JSX } from 'react'
import { IconCloseOutlineRegular, IconGlobeOutlineRegular, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives'
import { clearDispatchTarget, useActiveRemoteTarget } from './dispatch-target'
import { publishComposerBridge, releaseComposerBridge } from './composer-bridge'
import type { InputActionsLike } from './composer-bridge'
import type { RemoteTranslate } from './locales'

type UseInputSelector = (selector: (snapshot: { draft?: unknown, attachmentIds?: readonly unknown[] }) => unknown) => unknown

function BridgeTracker(props: {
  useInput: UseInputSelector
  inputActions: InputActionsLike
  sessionId: string | undefined
  token: object
}): JSX.Element | null {
  const { useInput, inputActions, sessionId, token } = props
  const rawDraft = useInput(snapshot => (typeof snapshot.draft === 'string' ? snapshot.draft : ''))
  const rawCount = useInput(snapshot => (Array.isArray(snapshot.attachmentIds) ? snapshot.attachmentIds.length : 0))
  const draft = typeof rawDraft === 'string' ? rawDraft : ''
  const attachmentCount = typeof rawCount === 'number' ? rawCount : 0
  useEffect(() => {
    publishComposerBridge({ sessionId, draft, attachmentCount, inputActions }, token)
  }, [sessionId, draft, attachmentCount, inputActions, token])
  return null
}

export function DispatchTargetChip(props: {
  t: RemoteTranslate
  sessionId?: string | undefined
  useInput?: UseInputSelector | undefined
  inputActions?: InputActionsLike | undefined
}): JSX.Element | null {
  const { t, useInput, inputActions } = props
  const target = useActiveRemoteTarget(props.sessionId)
  const tokenRef = useRef<object>({})
  useEffect(() => () => { releaseComposerBridge(tokenRef.current) }, [])
  if (target === undefined) return null

  const chip = (
    <span style={CHIP} title={t('target.hint', { node: target.nodeLabel, name: target.title })} data-dispatch-target={target.nodeId}>
      <span style={{ display: 'inline-flex', flex: 'none' }}><IconGlobeOutlineRegular size={13} /></span>
      <span style={LABEL}>{target.nodeLabel} · {target.title}</span>
      <Tooltip label={t('target.clear')} side="top" delayMs={300}>
        <button
          type="button"
          style={CLOSE}
          aria-label={t('target.clearAria')}
          onClick={() => { clearDispatchTarget() }}
          data-dispatch-target-clear=""
        >
          <IconCloseOutlineRegular size={12} />
        </button>
      </Tooltip>
    </span>
  )

  if (typeof useInput === 'function' && inputActions !== undefined) {
    return (
      <>
        <BridgeTracker useInput={useInput} inputActions={inputActions} sessionId={target.shellSessionId} token={tokenRef.current} />
        {chip}
      </>
    )
  }
  return chip
}

const CHIP: React.CSSProperties = {
  display: 'inline-flex', alignItems: 'center', gap: 5, maxWidth: 240, height: 26, padding: '0 4px 0 8px',
  boxSizing: 'border-box', borderRadius: 'var(--dsw-radius-md)', background: 'var(--dsw-alias-bg-module-platform)',
  color: 'var(--dsw-alias-label-primary)', fontSize: 12, lineHeight: '18px',
}
const LABEL: React.CSSProperties = { overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis', minWidth: 0 }
const CLOSE: React.CSSProperties = {
  display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 20, height: 20, flex: 'none',
  padding: 0, border: 'none', borderRadius: 'var(--dsw-radius-xs)', background: 'transparent',
  color: 'var(--dsw-alias-label-tertiary)', cursor: 'pointer',
}
