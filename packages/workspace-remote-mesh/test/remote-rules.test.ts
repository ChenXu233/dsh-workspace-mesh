import assert from 'node:assert/strict'
import test from 'node:test'
import {
  clearAcceptedDraft, dispatchTargetKey, isRemoteViewActive, mergeDraftText,
  peerStatusOf, shouldClearTargetForShell, shouldInterceptSubmit,
} from '../src/client/remote-rules.js'

const target = { nodeId: 'n1', workspaceId: 'w1', shellSessionId: 'shell-1', sessionId: 's1', viewNonce: 1 }

test('peerStatusOf keeps unknown distinct from offline', () => {
  assert.equal(peerStatusOf('online', true), 'online')
  assert.equal(peerStatusOf('offline', false), 'offline')
  assert.equal(peerStatusOf('unknown', false), 'unknown')
  assert.equal(peerStatusOf(undefined, false), 'unknown')
  assert.equal(peerStatusOf(undefined, true), 'online')
})

test('isRemoteViewActive binds remote page to its owning shell session', () => {
  assert.equal(isRemoteViewActive(target, undefined, 'shell-1'), true)
  assert.equal(isRemoteViewActive(target, 'shell-1', 'shell-1'), true)
  assert.equal(isRemoteViewActive(target, 'other-local', 'shell-1'), false)
  assert.equal(isRemoteViewActive(target, undefined, 'other-local'), false)
  assert.equal(isRemoteViewActive(undefined, undefined, 'shell-1'), false)
})

test('composer submit interception never hijacks local session submits', () => {
  assert.equal(shouldInterceptSubmit(target, 'shell-1', 'shell-1'), true)
  assert.equal(shouldInterceptSubmit(target, undefined, 'shell-1'), true)
  assert.equal(shouldInterceptSubmit(target, 'local-888', 'shell-1'), false)
  assert.equal(shouldInterceptSubmit(target, 'local-888', 'local-888'), false)
  assert.equal(shouldInterceptSubmit(target, 'shell-1', 'local-888'), false)
  assert.equal(shouldInterceptSubmit(undefined, undefined, 'shell-1'), false)
  // Unbound hero target only intercepts on a session-less hero view
  const hero = { nodeId: 'n1', workspaceId: 'w1' }
  assert.equal(shouldInterceptSubmit(hero, undefined, undefined), true)
  assert.equal(shouldInterceptSubmit(hero, undefined, 'shell-1'), false)
})

test('shell navigation away from bound session clears target', () => {
  assert.equal(shouldClearTargetForShell(target, 'local-777'), true)
  assert.equal(shouldClearTargetForShell(target, 'shell-1'), false)
  assert.equal(shouldClearTargetForShell(target, undefined), false)
  assert.equal(shouldClearTargetForShell(undefined, 'local-777'), false)
})

test('draft restoration and admission clearing preserve newer input', () => {
  assert.equal(mergeDraftText('', '失败的消息'), '失败的消息')
  assert.equal(mergeDraftText('用户新写的', '失败的消息'), '用户新写的\n失败的消息')
  assert.deepEqual(clearAcceptedDraft('hello', 'hello', 'hello'), { clear: true, nextText: '' })
  assert.deepEqual(clearAcceptedDraft('hello\n追加的字', 'hello', 'hello'), { clear: false, nextText: '追加的字' })
  assert.deepEqual(clearAcceptedDraft('完全改写了', 'hello', 'hello'), { clear: false, nextText: '完全改写了' })
})

test('dispatchTargetKey changes across peer sessions and view nonces', () => {
  assert.notEqual(dispatchTargetKey(target), dispatchTargetKey({ ...target, sessionId: 's2' }))
  assert.notEqual(dispatchTargetKey(target), dispatchTargetKey({ ...target, sessionId: undefined }))
  assert.notEqual(dispatchTargetKey(target), dispatchTargetKey({ ...target, viewNonce: 2 }))
  assert.equal(dispatchTargetKey(undefined), '')
})
