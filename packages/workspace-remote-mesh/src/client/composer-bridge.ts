/**
 * Bridge to the active session-scope composer's official InputActions.
 * Populated by the target chip mounted in `conversation.input.left`, which
 * receives `useInput` and `inputActions` from the host standard kit.
 */
import { mergeDraftText } from './remote-rules'

export interface InputActionsLike {
  setDraft(text: string): void
}

export interface ComposerBridgeState {
  readonly sessionId: string | undefined
  readonly draft: string
  readonly attachmentCount: number
  readonly inputActions: InputActionsLike
}

let current: ComposerBridgeState | undefined
let ownerToken: object | undefined

export function publishComposerBridge(next: ComposerBridgeState, token: object): void {
  current = next
  ownerToken = token
}

export function releaseComposerBridge(token: object): void {
  if (ownerToken !== token) return
  current = undefined
  ownerToken = undefined
}

export function composerBridge(): ComposerBridgeState | undefined {
  return current
}

/** Restore a failed message into the input box without overwriting newer text. */
export function restoreTextToComposer(text: string): boolean {
  if (current === undefined) return false
  current.inputActions.setDraft(mergeDraftText(current.draft, text))
  return true
}
