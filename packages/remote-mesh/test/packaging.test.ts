import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

/**
 * The package ships its own mount row. `dsh plugin add` only registers a bundle
 * layer: a bundle whose patch is an empty list installs silently and mounts
 * nothing, which looks like a working install and behaves like a missing
 * plugin. These cases pin the row that makes install == enabled.
 */

const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as {
  name: string
  files?: string[]
  engines?: { dsh?: string; node?: string }
  dsh?: { bundle?: { patch?: string }; engines?: unknown }
}
const patch = readFileSync(new URL('../../cordis.patch.yml', import.meta.url), 'utf8')

test('the published bundle patch mounts the plugin', () => {
  assert.equal(pkg.dsh?.bundle?.patch, './cordis.patch.yml')
  assert.equal(pkg.files?.includes('cordis.patch.yml'), true, 'cordis.patch.yml must ship in the package')
  assert.match(patch, /^-\s*insert:\s*$/mu)
  assert.match(patch, /^\s*-\s*id:\s*mesh\s*$/mu)
  const name = pkg.name.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
  assert.match(patch, new RegExp('^\\s*name:\\s*' + name + '\\s*$', 'mu'))
})

test('the mount row carries no per-machine config', () => {
  // peers / assignmentFile / meshSecret / hub are per-deployment facts: they
  // belong in $DSH_HOME/mesh-config.json or the deployer's override row, not in
  // the package every install mounts.
  for (const key of ['peers', 'assignmentFile', 'meshSecret', 'hub']) {
    assert.doesNotMatch(patch, new RegExp('^\\s*' + key + ':', 'mu'))
  }
})

/**
 * DSH reads `package.json.engines.dsh` and nothing else (app-boot
 * plugin-compatibility). A range nested under `dsh` is ignored, and without a
 * peerDependency on `@deepseek-ai/dsh*` the plugin then loads on every future
 * release: the refusal that should protect the next breaking change never fires.
 */
test('the DSH requirement lives in the top-level engines field', () => {
  assert.equal(pkg.dsh?.engines, undefined, 'a dsh.engines block is not read by DSH')
  assert.equal(pkg.engines?.dsh, '>=0.3.0-rc.1 <0.4.0')
  assert.equal(pkg.engines?.node, '>=24.22.3')
})
