/**
 * Remote workspace section and remote conversation page, browser half.
 *
 * Proton services are optional at runtime (`ctx.inject`): with proton installed
 * this package contributes its section through `protonWorkspace.addSection`,
 * shadows the remote page seats, and taps composer submission. When proton is
 * absent the local sidebar and composer stay 100% official.
 */
import type { Context } from '@deepseek-ai/cordis'
import type {} from 'dsh-proton-adapter-dsh/composer'
import type {} from 'dsh-proton-workspace/services'
import { en, NS, zh } from './locales'
import type { RemoteTranslate } from './locales'
import {
  attachShellSelectionStore, clearDispatchTarget, currentDispatchTarget, currentShellSessionId,
  subscribeDispatchTarget,
} from './dispatch-target'
import { clearAcceptedDraft, dispatchTargetKey, shouldClearTargetForShell, shouldInterceptSubmit } from './remote-rules'
import { composerBridge } from './composer-bridge'
import { protonOf, RemoteInputControl, RemoteSessionHeader, RemoteTranscript, ShippedConversation } from './remote-page'
import { sendRemoteMessage, setComposerNotice, shellSessionSource, syncRemoteSession } from './remote-session'
import { RemoteSection } from './remote-section'
import { DispatchTargetChip } from './target-chip'

export const MAIN_CONVERSATION_SLOT = 'main.conversation' as const
export const SESSION_HEADER_SLOT = 'conversation.session.header' as const
export const TRANSCRIPT_SLOT = 'conversation.session' as const
export const REMOTE_PAGE_REGION = 'remote.page' as const

interface SlotSeat {
  inject(name: string, callback: () => () => void): () => void
  register(options: { name: string; id: string; order?: number }, component: unknown): () => void
}

interface WorkspaceLayoutControlLike {
  requestLayout(layout: 'split' | 'stacked'): () => void
}

type ComposerProps = {
  useInput?: ((selector: (snapshot: { draft?: unknown, attachmentIds?: readonly unknown[] }) => unknown) => unknown) | undefined
  inputActions?: { setDraft(text: string): void } | undefined
}

export const inject = ['slots', 'locale', 'uiConversation'] as const

export function apply(ctx: Context): void {
  ctx.effect(() => {
    let previousKey = dispatchTargetKey(currentDispatchTarget())
    syncRemoteSession(currentDispatchTarget())
    const stop = subscribeDispatchTarget(() => {
      const next = currentDispatchTarget()
      const key = dispatchTargetKey(next)
      if (key === previousKey) return
      previousKey = key
      syncRemoteSession(next)
    })
    return () => {
      stop()
      syncRemoteSession(undefined)
    }
  }, 'remote-mesh: page follows target')

  const scoped = ctx
  scoped.effect(() => scoped.locale.register(NS, { zh, en }), 'remote-mesh: dictionaries')
  const t = scoped.locale.bind(NS) as unknown as RemoteTranslate
  const rowT = scoped.locale.bind('workspace') as never

  scoped.effect(() => {
    const uiWorkspace = (scoped as unknown as { get?: (name: string) => unknown }).get?.('uiWorkspace') as { selection?: unknown } | undefined
    const detachSelection = attachShellSelectionStore(uiWorkspace?.selection)
    const guard = setInterval(() => {
      const target = currentDispatchTarget()
      if (shouldClearTargetForShell(target, currentShellSessionId())) clearDispatchTarget()
    }, 250)
    return () => {
      detachSelection()
      clearInterval(guard)
    }
  }, 'remote-mesh: shell session binding')

  const slots = (scoped as unknown as { slots?: SlotSeat }).slots
  if (slots !== undefined) {
    scoped.effect(
      () => slots.inject('conversation.input.left', () => slots.register(
        { name: 'conversation.input.left', id: 'remote-mesh.dispatch-target' },
        (props: ComposerProps) => <DispatchTargetChip t={t} useInput={props?.useInput} inputActions={props?.inputActions} />,
      )),
      'remote-mesh: dispatch target chip',
    )
  }

  // Proton seats and services activate only when all three are present; cordis
  // disposes everything inside this callback if any of them goes away.
  scoped.inject(['proton', 'protonWorkspace', 'protonComposer'], (protonCtx: Context) => {
    const layoutControl = (protonCtx as unknown as { get?: (name: string) => unknown }).get?.('protonWorkspaceLayout') as Partial<WorkspaceLayoutControlLike> | undefined
    if (layoutControl !== undefined && typeof layoutControl.requestLayout === 'function') {
      const requestLayout = layoutControl.requestLayout.bind(layoutControl)
      protonCtx.effect(() => requestLayout('stacked'), 'remote-mesh: stacked workspace list layout')
    }

    protonCtx.effect(
      () => protonCtx.protonWorkspace.addSection({
        id: 'remote',
        order: 10,
        render: () => <RemoteSection t={t} rowT={rowT} />,
      }),
      'remote-mesh: remote section',
    )

    const hideSessions = protonCtx.protonWorkspace.hideSessions
    if (hideSessions !== undefined) {
      protonCtx.effect(
        () => hideSessions.call(protonCtx.protonWorkspace, shellSessionSource),
        'remote-mesh: hidden shell session',
      )
    }

    protonCtx.effect(() => protonCtx.protonComposer.addSubmitTap(), 'remote-mesh: composer seat')
    protonCtx.effect(() => protonCtx.on('proton/composer-submit', (request) => {
      const target = currentDispatchTarget()
      const shellId = currentShellSessionId()
      if (!shouldInterceptSubmit(target, request?.sessionId, shellId)) return undefined

      const bridge = composerBridge()
      const matchesBridge = bridge !== undefined && (target?.shellSessionId === undefined || bridge.sessionId === target.shellSessionId)
      if (matchesBridge && bridge.attachmentCount > 0) {
        setComposerNotice(t('composer.attachmentsUnsupported'))
        return true
      }

      const rawDraft = typeof request?.text === 'string' ? request.text : ''
      const objective = rawDraft.trim()
      if (objective === '') return undefined
      void sendRemoteMessage(objective, {
        onAccepted: () => {
          const currentBridge = composerBridge()
          if (currentBridge !== undefined) {
            const decision = clearAcceptedDraft(currentBridge.draft, rawDraft, objective)
            if (decision.clear) request.clear()
            else if (decision.nextText !== currentBridge.draft) currentBridge.inputActions.setDraft(decision.nextText)
          } else {
            request.clear()
          }
        },
      })
      return true
    }), 'remote-mesh: composer submit')

    const proton = protonOf(protonCtx)
    if (proton === undefined) return
    protonCtx.effect(() => proton.connect([
      {
        slot: MAIN_CONVERSATION_SLOT,
        region: REMOTE_PAGE_REGION,
        alwaysShadow: true,
        render: (entry, owner) => (
          <ShippedConversation ctx={protonCtx} entry={entry} owner={owner} />
        ),
      },
      {
        slot: SESSION_HEADER_SLOT,
        region: REMOTE_PAGE_REGION,
        alwaysShadow: true,
        render: (entry, owner) => (
          <RemoteSessionHeader ctx={protonCtx} owner={owner} t={t} shipped={entry} />
        ),
      },
      {
        slot: TRANSCRIPT_SLOT,
        region: REMOTE_PAGE_REGION,
        alwaysShadow: true,
        render: (entry, owner) => (
          <RemoteTranscript ctx={protonCtx} owner={owner} t={t} shipped={entry} />
        ),
      },
      {
        slot: 'conversation.input.model',
        region: REMOTE_PAGE_REGION,
        alwaysShadow: true,
        render: (entry, owner) => (
          <RemoteInputControl ctx={protonCtx} entry={entry} owner={owner} kind="model" t={t} />
        ),
      },
      {
        slot: 'conversation.input.permission',
        region: REMOTE_PAGE_REGION,
        alwaysShadow: true,
        render: (entry, owner) => (
          <RemoteInputControl ctx={protonCtx} entry={entry} owner={owner} kind="permission" t={t} />
        ),
      },
      {
        slot: 'conversation.input.plan',
        region: REMOTE_PAGE_REGION,
        alwaysShadow: true,
        render: (entry, owner) => (
          <RemoteInputControl ctx={protonCtx} entry={entry} owner={owner} kind="plan" t={t} />
        ),
      },
    ]), 'remote-mesh: remote page seats')
  })
}
