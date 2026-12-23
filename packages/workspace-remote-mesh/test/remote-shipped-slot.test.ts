import assert from 'node:assert/strict'
import test from 'node:test'
import { drawShippedEntry } from '../src/client/remote-rules.js'

test('drawShippedEntry prefers entryFace for entries carrying children and locale', () => {
  const entry = { component: () => null, children: 'conversation.child', locale: 'workspace' }
  const owner = { sessionId: 's1' }
  const sources = { standard: { useSessions: () => [] }, owner }
  const calls: unknown[][] = []
  const proton = {
    entryFace: (e: unknown, s?: Record<string, unknown>) => {
      calls.push(['entryFace', e, s])
      return 'faceted'
    },
    renderEntry: (e: unknown) => {
      calls.push(['renderEntry', e])
      return 'minimal'
    },
  }
  assert.equal(drawShippedEntry(proton, entry, owner, sources), 'faceted')
  assert.deepEqual(calls, [['entryFace', entry, sources]])
})

test('drawShippedEntry falls back to renderEntry only when entryFace is absent', () => {
  const entry = { component: () => null }
  const proton = {
    renderEntry: (e: unknown, o: Record<string, unknown>) => ({ via: 'renderEntry', e, o }),
  }
  assert.deepEqual(drawShippedEntry(proton, entry, { label: 1 }, {}), {
    via: 'renderEntry',
    e: entry,
    o: { label: 1 },
  })
})

test('drawShippedEntry returns null when proton or entry is missing', () => {
  assert.equal(drawShippedEntry(undefined, { component: () => null }, {}, {}), null)
  assert.equal(drawShippedEntry({ entryFace: () => 'x' }, undefined, {}, {}), null)
})
