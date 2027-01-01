import assert from 'node:assert/strict'
import test from 'node:test'
import {
  boundaryErrorMessage, boundaryStateForResetKey, boundaryStateFromError, boundaryStateRetry,
  clearAcceptedDraft, createRemoteImageLoader, createScopedRenderSlot, customContentBlockTypes, dispatchTargetKey,
  formatRemoteFileTarget, initialBoundaryState, isRemoteImageSlot, isRemoteViewActive,
  mergeDraftText, peerStatusOf, remoteImagePlaceholderSvg, remoteImagePlaceholderUrl,
  shouldClearTargetForShell, shouldInterceptSubmit, wrapPlaceholderLines,
} from '../src/client/remote-rules.js'
import type { ScopedSlotRenderer } from '../src/client/remote-rules.js'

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

test('customContentBlockTypes lists only non-standard assistant message blocks', () => {
  const events = [
    { seq: 1, type: 'assistant/message', data: { message: { content: [
      { type: 'text', text: 'hello' },
      { type: 'reasoning', text: 'think' },
      { type: 'image', attachment: { id: 'a1' } },
      { type: 'tool-call', id: 't1' },
      { type: 'chart', data: { x: 1 } },
      { type: 'artifact', html: '<b>x</b>' },
      { type: 'chart', data: { x: 2 } },
    ] } } },
    { seq: 2, type: 'user/message', data: { content: [{ type: 'custom-user-thing' }] } },
    { seq: 3, type: 'tool/result', data: { message: { content: [{ type: 'tool-output-extra' }] } } },
    { seq: 4, type: 'assistant/message', data: { content: [{ type: 'audio-clip' }, { text: 'missing type' }, null] } },
    null,
  ]
  assert.deepEqual(customContentBlockTypes(events), ['chart', 'artifact', 'audio-clip', 'other'])
  assert.deepEqual(customContentBlockTypes([{ type: 'assistant/message', data: { message: { content: [{ type: 'text', text: 'ok' }] } } }]), [])
})

test('formatRemoteFileTarget appends only valid positive line numbers', () => {
  assert.equal(formatRemoteFileTarget('/srv/a.ts'), '/srv/a.ts')
  assert.equal(formatRemoteFileTarget('/srv/a.ts', 24), '/srv/a.ts:24')
  assert.equal(formatRemoteFileTarget('/srv/a.ts', 0), '/srv/a.ts')
  assert.equal(formatRemoteFileTarget('/srv/a.ts', -3), '/srv/a.ts')
  assert.equal(formatRemoteFileTarget('/srv/a.ts', 1.5), '/srv/a.ts')
  assert.equal(formatRemoteFileTarget('/srv/a.ts', Number.NaN), '/srv/a.ts')
})

test('boundary state keeps view resetKey and resets on switch or retry', () => {
  const s0 = initialBoundaryState('view-a')
  assert.deepEqual(s0, { failed: false, message: '', resetKey: 'view-a' })
  const s1 = boundaryStateFromError(s0, new Error('card boom'))
  assert.deepEqual(s1, { failed: true, message: 'card boom', resetKey: 'view-a' })
  assert.equal(boundaryStateForResetKey(s1, 'view-a'), s1)
  assert.deepEqual(boundaryStateForResetKey(s1, 'view-b'), initialBoundaryState('view-b'))
  assert.deepEqual(boundaryStateRetry(s1), { failed: false, message: '', resetKey: 'view-a' })
  assert.equal(boundaryErrorMessage('plain failure'), 'plain failure')
  assert.equal(boundaryErrorMessage(new Error('')), 'Error')
  assert.equal(typeof boundaryErrorMessage(null), 'string')
  assert.ok(boundaryErrorMessage(null).length > 0)
})

test('createScopedRenderSlot intercepts every image slot and propagates itself down', () => {
  const baseCalls: Array<{ key: string, owner?: Record<string, unknown>, options?: Record<string, unknown> }> = []
  const base: ScopedSlotRenderer = (key, owner, options) => {
    baseCalls.push({ key, ...(owner === undefined ? {} : { owner }), ...(options === undefined ? {} : { options }) })
    return 'delegated'
  }
  const renderImage = (key: string, owner: Record<string, unknown>) => ({
    placeholderFor: key,
    count: Array.isArray(owner.images) ? owner.images.length : 0,
  })
  const wrapped = createScopedRenderSlot(base, renderImage)
  for (const slot of ['conversation.chat.message.images', 'conversation.chat.user.images', 'tool.call.images']) {
    assert.equal(isRemoteImageSlot(slot), true)
    const out = wrapped(slot, { images: [{ attachment: {} }], loadImage: () => Promise.resolve('local') }) as { count: number }
    assert.equal(out.count, 1)
  }
  assert.equal(isRemoteImageSlot('conversation.chat.node'), false)
  assert.equal(baseCalls.length, 0, 'image slots never delegate to the official gallery')

  const hookContext = { turn: 1 }
  assert.equal(wrapped('conversation.chat.node', { nodeId: 'n1' }, { entryKey: 'assistant-step', hookContext, fallback: 'FB' }), 'delegated')
  assert.equal(baseCalls.length, 1)
  assert.equal(baseCalls[0]?.key, 'conversation.chat.node')
  assert.equal(baseCalls[0]?.owner?.nodeId, 'n1')
  assert.equal(baseCalls[0]?.owner?.renderSlot, wrapped)
  assert.deepEqual(baseCalls[0]?.options, { entryKey: 'assistant-step', hookContext, fallback: 'FB' })

  // A nested child component calling the renderSlot prop it received from its parent owner still hits our dispatcher.
  const childRenderSlot = baseCalls[0]?.owner?.renderSlot as ScopedSlotRenderer
  const innerOut = childRenderSlot('conversation.chat.message.images', { images: [{}, {}] }) as { count: number }
  assert.equal(innerOut.count, 2)
  assert.equal(baseCalls.length, 1, 'nested image slot never reaches base renderSlot')

  const noBase = createScopedRenderSlot(undefined, renderImage)
  assert.equal(noBase('other.slot', {}, { fallback: 'FB' }), 'FB')
  assert.equal(noBase('other.slot'), null)
  assert.deepEqual(noBase('tool.call.images', { images: [1] }), { placeholderFor: 'tool.call.images', count: 1 })
})

test('remote image placeholder is an inline data URI with escaped path and no local file route', () => {
  const path = '/srv/a&b/<tag> "q".png'
  const url = remoteImagePlaceholderUrl(path, '远端图片 · 未在本机加载')
  const prefix = 'data:image/svg+xml;charset=utf-8,'
  assert.ok(url.startsWith(prefix))
  assert.equal(url.includes('api/file'), false)
  const svg = decodeURIComponent(url.slice(prefix.length))
  assert.ok(svg.includes('<svg '))
  assert.ok(svg.includes('a&amp;b/&lt;tag&gt;'))
  assert.equal(svg.includes('<tag>'), false)

  const longPath = '/very/long/' + 'x'.repeat(500)
  const longSvg = remoteImagePlaceholderSvg(longPath, 'title')
  assert.ok(longSvg.includes(longPath), 'full untruncated path stays in SVG title')
  const textCount = (longSvg.match(/<text /gu) ?? []).length
  assert.ok(textCount <= 7, 'path text lines stay bounded, got ' + String(textCount))
  assert.deepEqual(wrapPlaceholderLines('abcdefg', 3, 2), ['abc', 'de…'])
  assert.deepEqual(wrapPlaceholderLines('', 10, 2), [''])
})

test('createRemoteImageLoader resolves placeholder URLs synchronously and asynchronously', async () => {
  const load = createRemoteImageLoader('远端图片 · 未在本机加载', '附件位于对端')
  const named = { name: 'shot.png', attachmentId: 'remote-only-id' }
  const peeked = load.peek?.(named)
  assert.equal(typeof peeked, 'string')
  assert.ok(peeked!.startsWith('data:image/svg+xml'))
  assert.equal(peeked!.includes('api/file'), false)
  assert.equal(await load(named), peeked)
  assert.equal(decodeURIComponent(peeked!.split(',')[1] ?? '').includes('shot.png'), true)
  const fallback = load.peek?.({})
  assert.ok(decodeURIComponent(fallback!.split(',')[1] ?? '').includes('附件位于对端'))
  const remoteOnly = { attachmentId: 'c2Vz' }
  assert.equal((await load(remoteOnly)).includes(encodeURIComponent('c2Vz')), false, 'never embeds or fetches remote attachment id as URL')
})

