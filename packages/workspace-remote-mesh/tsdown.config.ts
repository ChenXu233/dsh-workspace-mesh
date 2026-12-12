import { resolve } from 'node:path'
import { dshCssModules } from '../../build/css-modules.ts'
import { dshPackageBuild } from '../../build/tsdown.ts'

/** Module id the loader registers this bundle under; also the CSS tag owner. */
const PACKAGE = 'dsh-proton-workspace-remote-mesh'

/**
 * Modules the host's client loader already provides to every bundle.
 *
 * This is exactly the set the official `@deepseek-ai/dsh-client-ui-workspace`
 * bundle requires. Everything the official bundle inlines is inlined here too,
 * so both bundles see the same module boundaries — a module the host also
 * loads must never be duplicated, and one the official bundle owns must not be
 * shared behind its back.
 */
const HOST_MODULES = [
  'react',
  'react/jsx-runtime',
  '@deepseek-ai/cordis',
  '@deepseek-ai/dsh-client-store',
  '@deepseek-ai/dsh-client-ui-primitives',
  // Every `<package>/client` entry is a module-table word, not a library: the
  // loader strips `/client` and hands the bundle the Host's registration, and
  // the package's `./client` artifact exports nothing a bundler can inline.
  // Values this bundle needs from those entries (the conversation assembler,
  // the primitive atoms) are therefore always the Host's own copies.
  /^@deepseek-ai\/[^/]+\/client$/,
]

/** Browser-half source root: CSS tag ids are relative to it (every vendored package lives under it). */
const CLIENT_SRC = resolve(import.meta.dirname, 'vendor')

export default dshPackageBuild(PACKAGE, 'src/client/index.tsx', {
  externals: HOST_MODULES,
  plugins: [dshCssModules({ packageName: PACKAGE, rootDir: CLIENT_SRC })],
})
