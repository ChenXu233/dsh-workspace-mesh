import assert from 'node:assert/strict'
import test from 'node:test'
import {
  decodeLinkPreview, extractLinkToken, minutesFromMs, minutesToMs, validateConfigDraft, validateLeaseTimeout,
} from '../src/client-rules.js'

function encodeUrlToken(payload: Record<string, unknown>): string {
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')
}

test('minutes and milliseconds convert cleanly including half-minutes', () => {
  assert.equal(minutesFromMs(900_000), '15')
  assert.equal(minutesFromMs(120_000), '2')
  assert.equal(minutesFromMs(90_000), '1.5')
  assert.equal(minutesToMs('15'), 900_000)
  assert.equal(minutesToMs('1.5'), 90_000)
  for (const bad of ['', '0', '-1', 'abc', 'Infinity', 'NaN']) assert.equal(minutesToMs(bad), undefined, bad)
})

test('lease validation enforces positive numbers and lease > timeout invariant', () => {
  const ok = validateLeaseTimeout('15', '2')
  assert.deepEqual(ok, { ok: true, leaseMs: 900_000, timeoutMs: 120_000, suggestedLeaseMin: 3 })
  const inverted = validateLeaseTimeout('15', '20')
  assert.ok(!inverted.ok)
  if (!inverted.ok) assert.equal(inverted.reason, 'order')
  assert.equal(inverted.suggestedLeaseMin, 30)
  const equal = validateLeaseTimeout('2', '2')
  assert.ok(!equal.ok)
  if (!equal.ok) assert.equal(equal.reason, 'order')
  assert.equal(validateLeaseTimeout('0', '2').ok, false)
  const emptyT = validateLeaseTimeout('15', '')
  assert.ok(!emptyT.ok)
  if (!emptyT.ok) assert.equal(emptyT.reason, 'positive')
})

test('config draft converts dirty minute fields to ms and never posts transport', () => {
  const served = { leaseMs: 900_000, dispatchTimeoutMs: 120_000 }
  const partial = validateConfigDraft({ assignmentFile: '/tmp/a.yml', transport: 'auto' }, served)
  assert.deepEqual(partial, { ok: true, payload: { assignmentFile: '/tmp/a.yml' } })
  const both = validateConfigDraft({ leaseMs: '30', dispatchTimeoutMs: '5' }, served)
  assert.deepEqual(both, { ok: true, payload: { leaseMs: 1_800_000, dispatchTimeoutMs: 300_000 } })
  const bad = validateConfigDraft({ leaseMs: '2' }, served)
  assert.equal(bad.ok, false)
  assert.equal(bad.reason, 'order')
  const emptyOwner = validateConfigDraft({ leaseOwner: '   ' }, served)
  assert.equal(emptyOwner.ok, false)
  assert.equal(emptyOwner.reason, 'leaseOwner')
})

test('link preview extracts pair and hub params and strips any secret from output', () => {
  const secret = 'mesh-super-secret-token-123456'
  const pairToken = encodeUrlToken({ v: 1, nodeId: 'peer-a', url: 'http://192.168.1.42:3211', secret })
  const link = `http://192.168.1.42:3211/#mesh-pair=${pairToken}`
  assert.equal(extractLinkToken(link).kind, 'pair')
  const preview = decodeLinkPreview(link, 'http://127.0.0.1:50206')
  assert.deepEqual(preview, {
    kind: 'pair', nodeId: 'peer-a', url: 'http://192.168.1.42:3211', sameOrigin: false, isHttp: true,
  })
  assert.ok(!JSON.stringify(preview).includes(secret), 'preview must never carry the secret')
  assert.ok(!('secret' in preview))

  const selfPreview = decodeLinkPreview(pairToken, 'http://192.168.1.42:3211')
  assert.deepEqual(selfPreview, {
    kind: 'pair', nodeId: 'peer-a', url: 'http://192.168.1.42:3211', sameOrigin: true, isHttp: true,
  })

  const hubToken = encodeUrlToken({ v: 1, nodeId: 'hub-a', url: 'https://hub.example.com', secret })
  const hubLink = `https://hub.example.com/#mesh-hub=${hubToken}`
  const hubPreview = decodeLinkPreview(hubLink, 'https://local.example.com')
  assert.deepEqual(hubPreview, {
    kind: 'hub', nodeId: 'hub-a', url: 'https://hub.example.com', sameOrigin: false, isHttp: false,
  })
  assert.ok(!JSON.stringify(hubPreview).includes(secret))
  assert.deepEqual(decodeLinkPreview(hubToken, 'https://local.example.com', 'hub'), hubPreview)

  assert.deepEqual(extractLinkToken('not a link').token, 'not a link')
  assert.equal('error' in decodeLinkPreview('not a link', 'http://x'), true)
})
