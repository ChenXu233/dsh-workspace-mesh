import { MESH_TOKEN_TTL_MS, mintMeshToken, signHandshake } from '../api/mesh-auth.js'
import type { NodeDescriptor, WorkspaceSummary } from '../types.js'
import { TransportUnavailableError } from './types.js'
import type {
  MeshLiveFrame,
  MeshLivePage,
  MeshControlOp, MeshEventPage, MeshEventRequest, MeshSessionMessage, MeshTransport,
} from './types.js'

/**
 * Cross-machine transport over DSH's own Typert RPC surface (roadmap increment 1).
 *
 * Call line (measured on 0.2.1-rc.4, evidence/s0-typert-cross-machine.md §2):
 *   GET  /connect?token=<login token>&interactions=none  -> 302 + signed cookie
 *   POST /api/<namespace>/<method>  {type:'client-request', rpcId, method, payload:{args}}
 *        -> {type:'server-response', result:{ok:true,value} | {ok:false,error}}
 *
 * Only unary endpoints are used. `session/follow` and `workspace/follow` are
 * stream-carrier methods ("must be opened through the stream carrier"), so
 * `follow()` is implemented by polling `session/list` for the cursor and
 * `session/page` for the events behind it. That is a documented deviation: the
 * caller sees the same event stream, with poll-interval latency instead of
 * push latency (docs/reference/tools.md).
 *
 * Zero package dependencies: global fetch and the platform only.
 */

export interface TypertPeer {
  nodeId: string
  /** HTTP(S) root of the peer's web host, e.g. https://peer.example.com:3211 */
  baseUrl: string
  /** The peer's current web login token (`?token=`); rotates when the peer restarts. */
  token: string
  /**
   * Reach this peer through the hub instead of dialling it.
   *
   * A node behind NAT has no inbound port, so the only way in is the connection
   * it keeps open to the hub. Such a peer always uses relay mode: the hub
   * requires a mesh token, and the login-token cookie dance needs a direct
   * connection.
   */
  via?: 'hub'
  /**
   * Shared secret for this peer only.
   *
   * Pairing hands out a secret instead of the rotating login token, and a
   * per-peer value keeps machines on different secrets side by side.
   */
  secret?: string
}

/** One workspace this node hosts, with the directory a new session should own. */
export interface TypertWorkspaceRoute {
  workspaceId: string
  cwd: string
}

export interface TypertTransportOptions {
  peers: readonly TypertPeer[]
  /** Workspaces assignment.yml routes to a node (the transport never reads the file). */
  listAssigned?: (nodeId: string) => readonly TypertWorkspaceRoute[]
  /** Resolve one workspaceId to the node that hosts it and its remote cwd. */
  resolveWorkspace?: (workspaceId: string) => { nodeId: string; cwd: string } | undefined
  /**
   * Shared secret with the peer. When set, every call goes through the peer's
   * relay with a short-lived mesh token instead of the rotating login token.
   */
  meshSecret?: string
  /** Path the peer serves its native workspace list on (default /api/mesh/workspaces). */
  workspacesPath?: string
  /** Hub origin; required when any peer is marked `via: 'hub'`. */
  hubUrl?: string
  /**
   * This node's signing identity for hub requests.
   *
   * The hub pins the public half on join; every forwarded request carries a
   * signature over method + path + body so the hub (and its audit trail) knows
   * which node is calling instead of trusting a claim.
   */
  hubIdentity?: { nodeId: string; headers(input: { nodeId: string, method: string, path: string, body?: string }): Record<string, string> }
  /**
   * How long one peer is left alone after a failed call (default 60s).
   *
   * The page polls state every few seconds; without a cooldown a stale token
   * turns into a steady stream of 401s, which is exactly what host intrusion
   * filters (fail2ban) ban an IP for.
   */
  failureCooldownMs?: number
  /** Poll interval for follow(), milliseconds. */
  pollMs?: number
  fetchImpl?: typeof fetch
  now?: () => number
}

/** Error carrying the mesh error code the tool layer maps onto its vocabulary. */
export class TypertRpcError extends Error {
  readonly code: string
  /**
   * True when the call never produced an answer (socket reset, proxy 5xx). A
   * read may be replayed once; a create or a prompt may not.
   */
  readonly transient: boolean
  /** HTTP status when the failure came from a non-2xx HTTP answer; undefined otherwise. */
  readonly status: number | undefined
  constructor(code: string, message: string, transient = false, status?: number) {
    super(message)
    this.name = 'TypertRpcError'
    this.code = code
    this.transient = transient
    this.status = status
  }
}

/** Readable one-liner for a fetch failure, including undici's `cause` code. */
function describeError(err: unknown): string {
  if (!(err instanceof Error)) return String(err)
  const cause = (err as { cause?: { code?: unknown; message?: unknown } }).cause
  const code = typeof cause?.code === 'string' ? cause.code : ''
  return code === '' ? err.message : `${err.message} (${code})`
}

/**
 * Ops that may be replayed after a transport failure. `create` and `prompt`
 * change peer state, so they are never retried: a duplicate prompt is a
 * duplicate turn.
 */
const IDEMPOTENT_OPS: ReadonlySet<string> = new Set(['list', 'page', 'workspaces'])

interface RpcEnvelope {
  result?: {
    ok?: boolean
    value?: unknown
    error?: { code?: string; message?: string; details?: unknown }
  }
}

interface SessionListRow {
  sessionId?: string
  running?: boolean
  cwd?: string
  updatedAt?: number
  projections?: { asOfSeq?: number; values?: { title?: string | null } }
}

interface PageRecord {
  event?: { type?: string; seq?: number; data?: unknown }
  type?: string
  seq?: number
}

const MAX_PAGE_WALK = 20

/** Concatenate the text parts of a message payload, ignoring images and files. */
function partsToText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  const parts: string[] = []
  for (const block of content) {
    if (typeof block !== 'object' || block === null) continue
    const record = block as { type?: unknown; text?: unknown }
    if (record.type === 'text' && typeof record.text === 'string') parts.push(record.text)
  }
  return parts.join('').trim()
}

let requestCounter = 0

function nextRequestId(prefix: string): string {
  requestCounter += 1
  return `${prefix}-${Date.now().toString(36)}-${requestCounter}`
}

/** Map a gateway error code onto the mesh vocabulary used by toMeshError(). */
function mapGatewayCode(code: string | undefined, message: string): string {
  const raw = code ?? ''
  if (/access|denied|forbidden|unauthorized/i.test(raw) || /access denied|unauthorized/i.test(message)) return 'forbidden'
  // The host answers "session/not-found" / "workspace/not-found"; older builds
  // used "unknown-session". Both mean the same thing to a caller.
  if (/unknown-session|session\/not-found/i.test(raw)) return 'unknown-session'
  if (/unknown-workspace|workspace\/not-found/i.test(raw)) return 'unknown-workspace'
  if (/timeout|aborted/i.test(raw)) return 'timeout'
  if (/arguments-invalid/i.test(raw)) return 'bad-target'
  return 'remote-failure'
}

/** RPC method → relay op. Relay mode serves exactly these. */
const METHOD_TO_OP: Record<string, string> = {
  'session/list': 'list',
  'session/create': 'create',
  'session/prompt': 'prompt',
  'session/page': 'page',
}

class TypertClient {
  private cookie: string | undefined
  private meshToken: { token: string; expiresAt: number } | undefined
  constructor(
    private readonly peer: TypertPeer,
    private readonly fetchImpl: typeof fetch,
    /** Called after any failure so the transport can stop hammering this peer. */
    private readonly onFailure: () => void = () => {},
    /** True while the peer is cooling down: no network call is attempted. */
    private readonly coolingDown: () => boolean = () => false,
    /** Shared secret; set means relay mode. */
    private readonly meshSecret: string = '',
    /** Hub origin for `via: 'hub'` peers; empty = dial the peer directly. */
    private readonly hubUrl: string,
  /** Signing identity for hub requests; absent = unsigned (legacy). */
  private readonly hubIdentity?: TypertTransportOptions['hubIdentity'],
  ) {}

  /** True when this peer can be reached through the hub. */
  private get viaHub(): boolean {
    return this.peer.via === 'hub' && this.hubUrl !== ''
  }

  /** A mesh token for the hub's own routes (same shared secret). */
  hubToken(): string {
    return mintMeshToken(this.meshSecret, { nodeId: this.peer.nodeId, expiresAt: Date.now() + MESH_TOKEN_TTL_MS })
  }

  /** Which path the last calls took, for the status surfaces. */
  currentLink(): 'direct' | 'hub' | 'unknown' {
    if (!this.viaHub) return 'direct'
    if (this.peer.baseUrl !== '' && Date.now() - this.directFailedAt > TypertClient.DIRECT_COOLDOWN_MS) return 'direct'
    return 'hub'
  }

  /** When the last direct attempt failed; a peer is not re-probed on every call. */
  private directFailedAt = 0
  /** How long a failed direct attempt is trusted: long enough to skip the double cost. */
  private static readonly DIRECT_COOLDOWN_MS = 60_000

  /**
   * One bounded direct attempt: a dialable peer answers fast or not at all.
   * @param url - peer URL.
   * @param init - normal fetch init.
   * @returns the peer's response.
   */
  private async probe(url: string, init: RequestInit): Promise<Response> {
    if (init.signal !== undefined) return await this.fetchImpl(url, init)
    return await this.fetchImpl(url, { ...init, signal: AbortSignal.timeout(5_000) })
  }

  /**
   * One request to the peer, direct or wrapped for the hub.
   *
   * The hub speaks `{ method, path, headers, body }` envelopes and answers with
   * the peer's mirrored response, so everything above this line keeps seeing a
   * normal `Response`.
   * @param url - peer URL (its origin is ignored on the hub path).
   * @param init - normal fetch init.
   * @returns the peer's response.
   */
  private async dispatch(url: string, init: RequestInit = {}): Promise<Response> {
    if (!this.viaHub) return await this.fetchImpl(url, init)
    // Direct first when the peer advertised an address: a dialable peer is
    // faster and keeps streaming possible. A failed probe parks the peer on the
    // hub for a while instead of paying the probe on every call.
    if (this.peer.baseUrl !== '' && Date.now() - this.directFailedAt > TypertClient.DIRECT_COOLDOWN_MS) {
      try {
        return await this.probe(url, init)
      } catch (err) {
        this.directFailedAt = Date.now()
        this.onFailure()
      }
    }
    if (this.meshSecret === '') {
      throw new TypertRpcError('forbidden', `peer ${this.peer.nodeId}: a hub peer needs a shared secret`)
    }
    // A hub-only peer has no baseUrl, so its call sites hand us a bare path.
    const target = new URL(url, this.hubUrl)
    const method = (init.method ?? 'GET').toUpperCase()
    const headers: Record<string, string> = {}
    if (init.headers !== undefined) {
      for (const [key, value] of Object.entries(init.headers as Record<string, string>)) headers[key] = String(value)
    }
    const rawBody = typeof init.body === 'string' ? init.body : undefined
    const envelope = {
      // The hub checks the token against its own secret, which is the same
      // string every node shares — no round trip to the peer for a handshake.
      token: mintMeshToken(this.meshSecret, { nodeId: this.peer.nodeId, expiresAt: Date.now() + MESH_TOKEN_TTL_MS }),
      method,
      path: target.pathname + target.search,
      headers,
      ...(rawBody === undefined ? {} : { body: Buffer.from(rawBody, 'utf8').toString('base64') }),
    }
    const forwardPath = '/api/mesh/hub/forward'
    const envelopeText = JSON.stringify(envelope)
    // Prove which node is calling: the hub verifies this against the key pinned
    // at join, so a member cannot act as another node.
    const identityHeaders = this.hubIdentity?.headers({
      nodeId: this.hubIdentity.nodeId,
      method: 'POST',
      path: forwardPath,
      body: envelopeText,
    }) ?? {}
    const response = await this.fetchImpl(
      new URL(forwardPath + '?nodeId=' + encodeURIComponent(this.peer.nodeId), this.hubUrl).toString(),
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json', ...identityHeaders },
        body: envelopeText,
      },
    )
    const payload = (await response.json()) as {
      ok?: boolean
      error?: string
      result?: { status?: number; headers?: Record<string, string>; body?: string }
    }
    if (payload.ok !== true || payload.result === undefined) {
      throw new TypertRpcError('remote-failure', `peer ${this.peer.nodeId} via hub: ${payload.error ?? 'no result'}`)
    }
    const body = payload.result.body === undefined
      ? null
      : Buffer.from(payload.result.body, 'base64')
    return new Response(body, {
      status: typeof payload.result.status === 'number' ? payload.result.status : 502,
      headers: payload.result.headers ?? {},
    })
  }

  get relayMode(): boolean {
    return this.meshSecret !== ''
  }

  /** Ask the peer for a mesh token, reusing it until shortly before expiry. */
  private async ensureMeshToken(): Promise<string> {
    const current = this.meshToken
    if (current !== undefined && current.expiresAt - 30_000 > Date.now()) return current.token
    // Through the hub there is nobody to ask: the secret is shared, so the token
    // is minted here and the peer verifies it with the same key.
    if (this.viaHub) {
      const minted = { token: mintMeshToken(this.meshSecret, { nodeId: this.peer.nodeId, expiresAt: Date.now() + MESH_TOKEN_TTL_MS }), expiresAt: Date.now() + MESH_TOKEN_TTL_MS }
      this.meshToken = minted
      return minted.token
    }
    const ts = Date.now()
    const nonce = `${ts}-${Math.random().toString(36).slice(2, 10)}`
    const hmac = signHandshake(this.meshSecret, { nodeId: this.peer.nodeId, ts, nonce })
    const res = await this.send(this.url('/api/mesh/handshake'), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ nodeId: this.peer.nodeId, ts, nonce, hmac }),
    })
    if (!res.ok) {
      throw new TypertRpcError('forbidden', `peer ${this.peer.nodeId}: handshake refused (HTTP ${res.status}); check meshSecret`)
    }
    const body = (await res.json()) as { token?: unknown; expiresAt?: unknown }
    if (typeof body.token !== 'string' || body.token === '') {
      throw new TypertRpcError('remote-failure', `peer ${this.peer.nodeId}: handshake returned no token`)
    }
    this.meshToken = {
      token: body.token,
      expiresAt: typeof body.expiresAt === 'number' ? body.expiresAt : Date.now() + 600_000,
    }
    return body.token
  }

  /** Fetch that reports a socket-level failure as a transient peer error. */
  private async send(url: string, init: RequestInit): Promise<Response> {
    try {
      return await this.dispatch(url, init)
    } catch (err) {
      throw new TypertRpcError('remote-failure', `peer ${this.peer.nodeId}: transport error (${describeError(err)})`, true)
    }
  }

  /**
   * Open one absolute URL as a stream.
   *
   * Used for the hub's live re-emitter, which is not on the peer's origin: the
   * hub turns a buffered queue into a stream so the caller keeps one open
   * response instead of polling itself.
   * @param url - absolute URL.
   * @param signal - caller's abort signal.
   * @returns the response body.
   */
  async streamUrl(url: string, signal: AbortSignal): Promise<ReadableStream<Uint8Array>> {
    const res = await this.fetchImpl(url, { headers: { accept: 'text/event-stream' }, signal })
    if (!res.ok || res.body === null) {
      throw new TypertRpcError('remote-failure', `peer ${this.peer.nodeId}: live stream refused (HTTP ${res.status})`)
    }
    return res.body
  }

  /** Read a JSON body; a connection reset mid-body is a transient failure, not an answer. */
  private async readJson<T>(res: Response, what: string): Promise<T> {
    try {
      return (await res.json()) as T
    } catch (err) {
      throw new TypertRpcError('remote-failure', `peer ${this.peer.nodeId}: ${what} response was cut off (${describeError(err)})`, true)
    }
  }

  /**
   * One relay round trip.
   *
   * Three recoveries, in order of what they cost the peer:
   * - a 401 renews the mesh token once (it expires every ten minutes);
   * - a read whose connection died is replayed once — a busy peer takes seconds
   *   to answer `session/list`, and a keep-alive socket that closes under a slow
   *   request surfaces as ECONNRESET, not as a peer answer;
   * - anything else is reported as it happened.
   */
  async relayOp<T = unknown>(op: string, args: unknown): Promise<T> {
    this.assertNotCoolingDown(op)
    const attempt = async (): Promise<T> => {
      const send = async (): Promise<Response> => {
        const token = await this.ensureMeshToken()
        return this.send(this.url('/api/mesh/relay'), {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ token, op, args }),
        })
      }
      let res = await send()
      if (res.status === 401) {
        this.meshToken = undefined
        res = await send()
      }
      if (res.status === 401) {
        throw new TypertRpcError('forbidden', `peer ${this.peer.nodeId}: relay rejected the mesh token`)
      }
      if (!res.ok) {
        // The peer's own refusal is the useful part: "op must be one of ..." says
        // the peer predates the operation, which a bare status code hides.
        const detail = (await res.json().catch(() => undefined)) as { error?: unknown } | undefined
        const reason = typeof detail?.error === 'string' && detail.error !== ''
          ? detail.error
          : `relay ${op} returned HTTP ${res.status}`
        throw new TypertRpcError(
          'remote-failure',
          `peer ${this.peer.nodeId}: ${reason}`,
          res.status >= 500,
        )
      }
      const envelope = await this.readJson<{ ok?: boolean; value?: unknown; error?: string; code?: string }>(res, `relay ${op}`)
      if (envelope.ok !== true) {
        throw new TypertRpcError(mapGatewayCode(envelope.code, envelope.error ?? 'relay failed'), `peer ${this.peer.nodeId}: ${envelope.error ?? 'relay failed'}`)
      }
      return envelope.value as T
    }
    try {
      return await attempt()
    } catch (err) {
      if (err instanceof TypertRpcError && err.transient && IDEMPOTENT_OPS.has(op)) {
        return attempt()
      }
      throw err
    }
  }

  private assertNotCoolingDown(path: string): void {
    if (this.coolingDown()) {
      throw new TypertRpcError('node-offline', `peer ${this.peer.nodeId}: cooling down after a failure, ${path} skipped`)
    }
  }

  private url(path: string): string {
    const base = this.peer.baseUrl.replace(/\/+$/, '')
    return `${base}${path}`
  }

  /** Exchange the login token for a signed API cookie (cached per client). */
  private async connect(): Promise<string> {
    if (this.cookie !== undefined) return this.cookie
    this.assertNotCoolingDown('/connect')
    const target = `${this.url('/connect')}?token=${encodeURIComponent(this.peer.token)}&interactions=none`
    const res = await this.send(target, { redirect: 'manual' })
    const cookies = typeof res.headers.getSetCookie === 'function'
      ? res.headers.getSetCookie()
      : [res.headers.get('set-cookie')].filter((value): value is string => typeof value === 'string' && value !== '')
    const cookie = cookies.map((value) => value.split(';')[0]).join('; ')
    if (cookie === '') {
      throw new TypertRpcError('forbidden', `peer ${this.peer.nodeId}: /connect returned no credential (token stale?)`)
    }
    this.cookie = cookie
    return cookie
  }

  /** Authenticated GET against the peer's own routes (not the Typert RPC surface). */
  async get<T = unknown>(path: string): Promise<T> {
    this.assertNotCoolingDown(path)
    try {
      return await this.getOnce<T>(path)
    } catch (err) {
      // 404/405 on an optional plugin route means the peer does not mount that route,
      // not that the peer is unreachable. Counting it towards failure cooldown would
      // park a healthy peer's native session/* RPC after two roster refreshes.
      if (!(err instanceof TypertRpcError && (err.status === 404 || err.status === 405))) {
        this.onFailure()
      }
      throw err
    }
  }

  private async getOnce<T = unknown>(path: string): Promise<T> {
    const cookie = await this.connect()
    const res = await this.send(this.url(path), { headers: { cookie, accept: 'application/json' } })
    if (res.status === 401 || res.status === 403) {
      this.cookie = undefined
      throw new TypertRpcError('forbidden', `peer ${this.peer.nodeId}: ${path} was rejected (HTTP ${res.status}); refresh the peer token`)
    }
    if (!res.ok) {
      throw new TypertRpcError('remote-failure', `peer ${this.peer.nodeId}: ${path} returned HTTP ${res.status}`, false, res.status)
    }
    return (await res.json()) as T
  }

  /** Open a streaming GET against the peer's own routes (fence-authenticated). */
  async streamGet(path: string, signal: AbortSignal): Promise<ReadableStream<Uint8Array>> {
    this.assertNotCoolingDown(path)
    const cookie = await this.connect()
    const res = await this.send(this.url(path), {
      headers: { cookie, accept: 'text/event-stream' },
      signal,
    })
    if (res.status === 401 || res.status === 403) {
      this.cookie = undefined
      this.onFailure()
      throw new TypertRpcError('forbidden', `peer ${this.peer.nodeId}: ${path} was rejected (HTTP ${res.status}); refresh the peer token`)
    }
    if (!res.ok || res.body === null) {
      throw new TypertRpcError('remote-failure', `peer ${this.peer.nodeId}: ${path} returned HTTP ${res.status}`, res.status >= 500)
    }
    return res.body
  }

  /** Open a streaming relay operation (mesh-token authenticated, survives restarts). */
  async streamRelay(op: string, args: unknown, signal: AbortSignal): Promise<ReadableStream<Uint8Array>> {
    this.assertNotCoolingDown(op)
    const attempt = async (): Promise<Response> => {
      const token = await this.ensureMeshToken()
      return this.send(this.url('/api/mesh/relay/stream'), {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
        body: JSON.stringify({ token, op, args }),
        signal,
      })
    }
    let res = await attempt()
    if (res.status === 401) {
      this.meshToken = undefined
      res = await attempt()
    }
    if (res.status === 401) {
      throw new TypertRpcError('forbidden', `peer ${this.peer.nodeId}: relay stream rejected the mesh token`)
    }
    if (!res.ok || res.body === null) {
      throw new TypertRpcError('remote-failure', `peer ${this.peer.nodeId}: relay stream returned HTTP ${res.status}`, res.status >= 500)
    }
    return res.body
  }

  async call<T = unknown>(method: string, args: unknown): Promise<T> {
    if (this.relayMode) {
      const op = METHOD_TO_OP[method]
      if (op === undefined) {
        throw new TypertRpcError('remote-failure', `relay mode cannot serve "${method}"`)
      }
      return this.relayOp<T>(op, args)
    }
    this.assertNotCoolingDown(method)
    const isRead = IDEMPOTENT_OPS.has(METHOD_TO_OP[method] ?? '')
    const attempt = async (): Promise<T> => {
      const cookie = await this.connect()
      const res = await this.send(this.url(`/api/${method}`), {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({ type: 'client-request', rpcId: nextRequestId(method), method, payload: { args } }),
      })
      if (res.status === 401 || res.status === 403) {
        this.cookie = undefined
        this.onFailure()
        throw new TypertRpcError('forbidden', `peer ${this.peer.nodeId}: ${method} was rejected (HTTP ${res.status}); refresh the peer token`)
      }
      if (!res.ok) {
        throw new TypertRpcError('remote-failure', `peer ${this.peer.nodeId}: ${method} returned HTTP ${res.status}`, res.status >= 500)
      }
      const envelope = await this.readJson<RpcEnvelope>(res, method)
      const result = envelope.result
      if (result === undefined) {
        throw new TypertRpcError('remote-failure', `peer ${this.peer.nodeId}: ${method} returned no result envelope`)
      }
      if (result.ok !== true) {
        const code = result.error?.code
        const message = result.error?.message ?? 'peer rejected the call'
        throw new TypertRpcError(mapGatewayCode(code, message), `peer ${this.peer.nodeId}: ${message}`)
      }
      return result.value as T
    }
    try {
      return await attempt()
    } catch (err) {
      // A stale cookie is recoverable: reconnect once with the same token. A read
      // whose socket died is recoverable too. Either way the retry is one call,
      // not two failures — counting both doubled the 401 rate.
      const recoverable = err instanceof TypertRpcError &&
        (err.code === 'forbidden' ? this.cookie === undefined : err.transient && isRead)
      if (!recoverable) {
        this.onFailure()
        throw err
      }
      try {
        return await attempt()
      } catch (retried) {
        this.onFailure()
        throw retried
      }
    }
  }
}

export interface TypertTransport extends MeshTransport {
  readonly kind: 'typert'
  /**
   * Which path this peer is reached on right now.
   *
   * A hub peer with a working address is dialled directly; one whose probe
   * failed during the cooldown goes through the hub. The status page shows this
   * so "why is it slow" has an answer without reading logs.
   * @param nodeId - peer id.
   * @returns 'direct', 'hub', or 'unknown' for a node this transport does not know.
   */
  linkMode(nodeId: string): 'direct' | 'hub' | 'unknown'
}

export function createTypertTransport(input: TypertTransportOptions): TypertTransport {
  // A config without `peers` is legitimate (a hub-only node has none yet).
  const options: TypertTransportOptions = { ...input, peers: input.peers ?? [] }
  const fetchImpl = options.fetchImpl ?? fetch
  const pollMs = options.pollMs ?? 1000
  const now = options.now ?? Date.now
  const cooldownMs = options.failureCooldownMs ?? 60_000
  /** Consecutive failures before a peer is left alone; one 401 may just be a stale cookie. */
  const FAILURES_BEFORE_COOLDOWN = 2
  const blockedUntil = new Map<string, number>()
  const failureCount = new Map<string, number>()
  const coolingDown = (nodeId: string): boolean => (blockedUntil.get(nodeId) ?? 0) > now()
  const noteFailure = (nodeId: string): void => {
    const next = (failureCount.get(nodeId) ?? 0) + 1
    failureCount.set(nodeId, next)
    if (next < FAILURES_BEFORE_COOLDOWN) return
    // Exponential backoff: 60s, 120s, 240s … capped at 16x. A flat 60s window
    // still leaks two 401s a minute, which is exactly the rate an intrusion
    // filter bans an IP for; the backoff drops it to a handful per hour.
    const factor = Math.min(2 ** (next - FAILURES_BEFORE_COOLDOWN), 16)
    blockedUntil.set(nodeId, now() + cooldownMs * factor)
  }
  const noteSuccess = (nodeId: string): void => {
    failureCount.delete(nodeId)
    blockedUntil.delete(nodeId)
  }

  const clients = new Map<string, TypertClient>()
  for (const peer of options.peers) {
    clients.set(
      peer.nodeId,
      new TypertClient(
        peer,
        fetchImpl,
        () => noteFailure(peer.nodeId),
        () => coolingDown(peer.nodeId),
        // A paired peer brought its own secret; the composition-wide one is the
        // fallback for configs that predate per-peer secrets.
        peer.secret ?? options.meshSecret ?? '',
        options.hubUrl ?? '',
        options.hubIdentity,
      ),
    )
  }

  const requireClient = (nodeId: string): TypertClient => {
    const client = clients.get(nodeId)
    if (client === undefined) throw new TypertRpcError('unknown-node', `no peer configured for node "${nodeId}"`)
    return client
  }

  /** assignment.yml routes, used when the peer cannot report its own registry. */
  const workspacesOf = (nodeId: string): WorkspaceSummary[] =>
    (options.listAssigned?.(nodeId) ?? []).map((route) => ({
      workspaceId: route.workspaceId,
      name: route.workspaceId,
      path: route.cwd,
      sessions: [],
    }))

  const workspacesPath = options.workspacesPath ?? '/api/mesh/workspaces'
  /** Native workspace ids the peer's session/create accepts (never assignment aliases or cwd: groups). */
  const nativeIds = new Map<string, Set<string>>()
  /** Peers whose workspaces registry surface is unsupported; transport rebuild clears this. */
  const unsupportedWorkspaces = new Set<string>()

  interface RegistryItem {
    workspaceId: string
    title?: string
    path?: string
    sessionIds?: string[]
  }

  type RegistryRead =
    | { kind: 'listed', workspaces: WorkspaceSummary[] }
    | { kind: 'unsupported' }
    | { kind: 'unreachable' }

  /** Shared grouping: base items first, ungrouped sessions attached by cwd or under a cwd: pseudo group. */
  const summarizeWorkspaces = (items: readonly RegistryItem[], rows: readonly SessionListRow[]): WorkspaceSummary[] => {
    const byId = new Map<string, SessionListRow>()
    for (const row of rows) if (typeof row.sessionId === 'string') byId.set(row.sessionId, row)
    const accounted = new Set<string>()
    const toSession = (sessionId: string) => {
      const row = byId.get(sessionId)
      return {
        sessionId,
        title: row?.projections?.values?.title ?? '',
        updatedAt: typeof row?.updatedAt === 'number' ? row.updatedAt : 0,
        busy: row?.running === true,
      }
    }
    const workspaces: WorkspaceSummary[] = items
      .filter((item) => typeof item.workspaceId === 'string' && item.workspaceId !== '')
      .map((item) => {
        const workspaceId = String(item.workspaceId)
        const sessionIds = Array.isArray(item.sessionIds) ? item.sessionIds.map(String) : []
        for (const sessionId of sessionIds) accounted.add(sessionId)
        return {
          workspaceId,
          name: item.title !== undefined && item.title !== '' ? item.title : workspaceId,
          path: item.path ?? '',
          sessions: sessionIds.map(toSession),
        }
      })

    // A DSH registry only accounts Sessions created *into* a Workspace; anything
    // created by path (or before the Workspace existed) stays ungrouped. Those
    // conversations are grouped by cwd and join a base item with the same directory.
    const byCwd = new Map<string, string[]>()
    for (const row of rows) {
      const sessionId = row.sessionId
      if (typeof sessionId !== 'string' || accounted.has(sessionId)) continue
      const cwd = typeof row.cwd === 'string' && row.cwd !== '' ? row.cwd : ''
      const list = byCwd.get(cwd)
      if (list === undefined) byCwd.set(cwd, [sessionId])
      else list.push(sessionId)
    }
    for (const [cwd, sessionIds] of byCwd) {
      const owner = workspaces.find((workspace) => cwd !== '' && workspace.path === cwd)
      if (owner !== undefined) {
        const seen = new Set(owner.sessions.map((session) => session.sessionId))
        for (const sessionId of sessionIds) if (!seen.has(sessionId)) owner.sessions.push(toSession(sessionId))
        continue
      }
      const pseudoId = cwd === '' ? 'cwd:' : `cwd:${cwd}`
      workspaces.push({
        workspaceId: pseudoId,
        name: cwd === '' ? '(no workspace)' : cwd.split('/').filter(Boolean).pop() ?? cwd,
        path: cwd,
        sessions: sessionIds.map(toSession),
      })
    }
    for (const workspace of workspaces) {
      workspace.sessions.sort((a, b) => b.updatedAt - a.updatedAt)
    }
    return workspaces
  }

  const readNativeRegistry = async (client: TypertClient, nodeId: string): Promise<RegistryRead> => {
    if (unsupportedWorkspaces.has(nodeId)) return { kind: 'unsupported' }
    let payload: { workspaces?: unknown } | undefined
    try {
      payload = client.relayMode
        ? await client.relayOp<{ workspaces?: unknown }>('workspaces', {})
        : await client.get<{ workspaces?: unknown }>(workspacesPath)
    } catch (err) {
      const unsupported = client.relayMode
        ? err instanceof TypertRpcError && /op must be one of|unsupported op|unknown op|not supported/i.test(err.message)
        : err instanceof TypertRpcError && (err.status === 404 || err.status === 405)
      if (unsupported) {
        unsupportedWorkspaces.add(nodeId)
        nativeIds.set(nodeId, new Set())
        return { kind: 'unsupported' }
      }
      return { kind: 'unreachable' }
    }
    const items = payload !== null && typeof payload === 'object' ? payload.workspaces : undefined
    if (!Array.isArray(items)) {
      unsupportedWorkspaces.add(nodeId)
      nativeIds.set(nodeId, new Set())
      return { kind: 'unsupported' }
    }
    // Titles and busy flags live on the session log, not on the registry entry.
    let rows: SessionListRow[] = []
    try {
      rows = await listSessions(client)
    } catch {
      rows = []
    }
    const base: RegistryItem[] = items
      .filter((item): item is Record<string, unknown> => item !== null && typeof item === 'object')
      .filter(item => typeof item.workspaceId === 'string' && item.workspaceId !== '')
      .map(item => ({
        workspaceId: String(item.workspaceId),
        ...(typeof item.title === 'string' ? { title: item.title } : {}),
        ...(typeof item.path === 'string' ? { path: item.path } : {}),
        ...(Array.isArray(item.sessionIds) ? { sessionIds: item.sessionIds.map(String) } : {}),
      }))
    const ids = new Set(base.map(item => item.workspaceId))
    const workspaces = summarizeWorkspaces(base, rows)
    nativeIds.set(nodeId, ids)
    noteSuccess(nodeId)
    return { kind: 'listed', workspaces }
  }

  /**
   * When a peer does not serve the workspaces registry surface, prove liveness
   * with native session/list and group by assignment routes + cwd directories.
   * nativeIds stays an empty set: assignment aliases are not peer workspace ids.
   */
  const listFallbackWorkspaces = async (client: TypertClient, nodeId: string): Promise<WorkspaceSummary[] | undefined> => {
    try {
      const rows = await listSessions(client)
      const base: RegistryItem[] = (options.listAssigned?.(nodeId) ?? []).map(route => ({
        workspaceId: route.workspaceId,
        title: route.workspaceId,
        path: route.cwd,
      }))
      const workspaces = summarizeWorkspaces(base, rows)
      nativeIds.set(nodeId, new Set())
      noteSuccess(nodeId)
      return workspaces
    } catch {
      return undefined
    }
  }

  const resolveWorkspaces = async (nodeId: string): Promise<WorkspaceSummary[]> => {
    const client = requireClient(nodeId)
    const read = await readNativeRegistry(client, nodeId)
    if (read.kind === 'listed') return read.workspaces
    if (read.kind === 'unsupported') return (await listFallbackWorkspaces(client, nodeId)) ?? workspacesOf(nodeId)
    return workspacesOf(nodeId)
  }

  /** session/list tolerates the "_request" carrier; retry once if a peer rejects it. */
  const listSessions = async (client: TypertClient): Promise<SessionListRow[]> => {
    try {
      const value = await client.call<{ items?: SessionListRow[] }>('session/list', { _request: {} })
      return value.items ?? []
    } catch (err) {
      if (err instanceof TypertRpcError && err.code === 'bad-target') {
        const value = await client.call<{ items?: SessionListRow[] }>('session/list', {})
        return value.items ?? []
      }
      throw err
    }
  }

  const findRow = (rows: SessionListRow[], sessionId: string): SessionListRow | undefined =>
    rows.find((row) => row.sessionId === sessionId)

  /** Events up to `throughSeq`, keeping only those after `sinceSeq`, oldest first. */
  const readEvents = async (
    client: TypertClient,
    sessionId: string,
    throughSeq: number,
    sinceSeq: number,
  ): Promise<Array<{ type?: string; seq: number; data?: unknown }>> => {
    const collected: Array<{ type?: string; seq: number; data?: unknown }> = []
    let through = throughSeq
    let beforeSeq: number | undefined
    for (let walk = 0; walk < MAX_PAGE_WALK; walk += 1) {
      const request: Record<string, unknown> = {
        address: { kind: 'session', sessionId },
        throughSeq: through,
        maxMessages: 200,
      }
      if (beforeSeq !== undefined) request.beforeSeq = beforeSeq
      const value = await client.call<{ records?: PageRecord[]; hasMore?: boolean }>('session/page', { request })
      const events = (value.records ?? [])
        .map((record) => record.event ?? record)
        .filter((event): event is { type?: string; seq: number; data?: unknown } => typeof event.seq === 'number')
      collected.push(...events)
      if (value.hasMore !== true || events.length === 0) break
      const oldest = Math.min(...events.map((event) => event.seq))
      if (oldest <= sinceSeq + 1) break
      beforeSeq = oldest
      through = oldest
    }
    return collected.filter((event) => event.seq > sinceSeq).sort((a, b) => a.seq - b.seq)
  }

  return {
    kind: 'typert',

    async listNodes(): Promise<NodeDescriptor[]> {
      const nodes: NodeDescriptor[] = []
      for (const peer of options.peers) {
        const client = requireClient(peer.nodeId)
        // One fan-out per peer. The registry read already lists the session log,
        // so probing with a separate listSessions() first made every refresh cost
        // three round trips (two of them the full session list) instead of two.
        // Genuine network/auth failure stays offline; missing registry capability falls back to session/list.
        const read = await readNativeRegistry(client, peer.nodeId)
        // Unsupported registry route is a capability difference, not offline: native
        // session/list still proves liveness and supplies cwd-grouped conversations.
        const fallback = read.kind === 'unsupported' ? await listFallbackWorkspaces(client, peer.nodeId) : undefined
        nodes.push({
          nodeId: peer.nodeId,
          label: peer.nodeId,
          endpoint: peer.baseUrl,
          online: read.kind === 'listed' || fallback !== undefined,
          lastSeenAt: now(),
          workspaces: read.kind === 'listed' ? read.workspaces : (fallback ?? workspacesOf(peer.nodeId)),
        })
      }
      return nodes
    },

    async listWorkspaces(nodeId: string): Promise<WorkspaceSummary[]> {
      return resolveWorkspaces(nodeId)
    },

    async createSession(nodeId: string, workspaceId: string): Promise<string> {
      const client = requireClient(nodeId)
      // A native workspace id is the peer's own identity for the directory: use it
      // directly so the session lands in the workspace the user picked.
      let native = nativeIds.get(nodeId)?.has(workspaceId) ?? false
      if (!native && nativeIds.get(nodeId) === undefined) {
        const listed = await readNativeRegistry(client, nodeId)
        native = listed.kind === 'listed' && listed.workspaces.some((item) => item.workspaceId === workspaceId)
      }
      if (workspaceId.startsWith('cwd:')) {
        // Grouped by directory rather than by a registered Workspace: create the
        // session in that directory, which is what DSH itself does for ungrouped
        // conversations.
        const cwd = workspaceId.slice('cwd:'.length)
        const created = await client.call<{ sessionId?: string }>('session/create', { request: cwd === '' ? {} : { cwd } })
        if (typeof created.sessionId !== 'string' || created.sessionId === '') {
          throw new TypertRpcError('remote-failure', `peer ${nodeId}: session/create returned no sessionId`)
        }
        return created.sessionId
      }
      if (native) {
        const created = await client.call<{ sessionId?: string }>('session/create', { request: { workspaceId } })
        if (typeof created.sessionId !== 'string' || created.sessionId === '') {
          throw new TypertRpcError('remote-failure', `peer ${nodeId}: session/create returned no sessionId`)
        }
        return created.sessionId
      }
      const target = options.resolveWorkspace?.(workspaceId)
      if (target === undefined) {
        throw new TypertRpcError('unknown-workspace', `workspace "${workspaceId}" is not a native workspace on "${nodeId}" and has no remote cwd; add it to assignment.yml`)
      }
      if (target.nodeId !== nodeId) {
        throw new TypertRpcError('unknown-workspace', `workspace "${workspaceId}" is assigned to "${target.nodeId}", not "${nodeId}"`)
      }
      const value = await client.call<{ sessionId?: string }>('session/create', { request: { cwd: target.cwd } })
      if (typeof value.sessionId !== 'string' || value.sessionId === '') {
        throw new TypertRpcError('remote-failure', `peer ${nodeId}: session/create returned no sessionId`)
      }
      return value.sessionId
    },

    async prompt(nodeId: string, sessionId: string, text: string): Promise<void> {
      const client = requireClient(nodeId)
      await client.call('session/prompt', {
        request: {
          requestId: nextRequestId('mesh-prompt'),
          sessionId,
          mode: 'queue',
          content: [{ type: 'text', text }],
        },
      })
    },

    async readSession(nodeId: string, sessionId: string, limit = 50): Promise<MeshSessionMessage[]> {
      const client = requireClient(nodeId)
      const rows = await listSessions(client)
      const row = findRow(rows, sessionId)
      if (row === undefined) {
        throw new TypertRpcError('unknown-session', `peer ${nodeId}: session "${sessionId}" is not on this node`)
      }
      const cursor = row.projections?.asOfSeq ?? 0
      if (cursor === 0) return []
      const value = await client.call<{ records?: PageRecord[] }>('session/page', {
        request: { address: { kind: 'session', sessionId }, throughSeq: cursor, maxMessages: Math.max(1, Math.min(limit, 200)) },
      })
      const messages: MeshSessionMessage[] = []
      for (const record of value.records ?? []) {
        const event = record.event ?? record
        const type = typeof event.type === 'string' ? event.type : ''
        const seq = typeof event.seq === 'number' ? event.seq : -1
        if (seq < 0) continue
        const data = (event as { data?: unknown }).data as Record<string, unknown> | undefined
        const time = typeof (event as { time?: unknown }).time === 'number' ? (event as { time: number }).time : undefined
        if (type === 'user/message') {
          const text = partsToText(data?.content)
          if (text !== '') messages.push({ seq, role: 'user', text, ...(time === undefined ? {} : { time }) })
        } else if (type === 'assistant/message') {
          const message = data?.message as Record<string, unknown> | undefined
          const text = partsToText(message?.content)
          if (text !== '') messages.push({ seq, role: 'assistant', text, ...(time === undefined ? {} : { time }) })
        }
      }
      return messages.sort((a, b) => a.seq - b.seq)
    },

    async readEvents(nodeId: string, sessionId: string, request: MeshEventRequest = {}): Promise<MeshEventPage> {
      const client = requireClient(nodeId)
      const rows = await listSessions(client)
      const row = findRow(rows, sessionId)
      if (row === undefined) {
        throw new TypertRpcError('unknown-session', `peer ${nodeId}: session "${sessionId}" is not on this node`)
      }
      // The durable cursor is the peer's own watermark: asking past it returns
      // nothing, and a smaller cursor walks the window backwards.
      const end = typeof row.projections?.asOfSeq === 'number' ? row.projections.asOfSeq : 0
      const through = typeof request.throughSeq === 'number' ? Math.min(request.throughSeq, end) : end
      if (through <= 0) return { events: [], hasMore: false, endSeq: end, running: row.running === true }
      const maxMessages = Math.max(1, Math.min(request.maxMessages ?? 200, 400))
      const page: Record<string, unknown> = {
        address: { kind: 'session', sessionId },
        throughSeq: through,
        maxMessages,
      }
      if (typeof request.beforeSeq === 'number') page.beforeSeq = request.beforeSeq
      const value = await client.call<{ records?: PageRecord[]; hasMore?: boolean }>('session/page', { request: page })
      const events = (value.records ?? [])
        .map((record) => record.event ?? record)
        .filter((event): event is { type?: string; seq: number; data?: unknown } => typeof event.seq === 'number')
        .sort((a, b) => a.seq - b.seq)
      return { events, hasMore: value.hasMore === true, endSeq: end, running: row.running === true }
    },

    async readAssistantLive(nodeId: string, sessionId: string, since: number): Promise<MeshLivePage> {
      const client = requireClient(nodeId)
      const at = Math.max(0, Math.floor(since))
      // Relay mode needs no login token: the mesh token is the credential, and
      // it survives the peer's restart. Cookie mode is the fallback for a peer
      // configured with a login token only.
      if (client.relayMode) {
        const value = await client.relayOp<{ revision?: number, frames?: unknown[] }>('assistant-live', { sessionId, since: at })
        return {
          revision: typeof value.revision === 'number' ? value.revision : 0,
          frames: Array.isArray(value.frames) ? value.frames as MeshLiveFrame[] : [],
        }
      }
      const query = '?sessionId=' + encodeURIComponent(sessionId) + '&since=' + String(at)
      const body = await client.get<{ ok?: boolean, revision?: number, frames?: unknown[], error?: unknown }>(
        '/api/mesh/session/live' + query,
      )
      if (body.ok !== true) {
        const message = typeof body.error === 'string' ? body.error : 'live frames unavailable'
        throw new TypertRpcError('unavailable', 'peer ' + nodeId + ': ' + message)
      }
      return {
        revision: typeof body.revision === 'number' ? body.revision : 0,
        frames: Array.isArray(body.frames) ? body.frames as MeshLiveFrame[] : [],
      }
    },

    async openAssistantLiveStream(
      nodeId: string,
      sessionId: string,
      since: number,
      onPage: (page: MeshLivePage) => void,
      signal: AbortSignal,
    ): Promise<void> {
      const client = requireClient(nodeId)
      const at = Math.max(0, Math.floor(since))
      const direct = options.peers.find(peer => peer.nodeId === nodeId)
      const hubUrl = options.hubUrl ?? ''
      // A hub peer's frames come back as many short reads; the hub re-emits them
      // as one stream, so this call site keeps seeing the same wire shape.
      const body = direct?.via === 'hub' && hubUrl !== ''
        ? await client.streamUrl(
          hubUrl + '/api/mesh/hub/live?nodeId=' + encodeURIComponent(nodeId) +
            '&sessionId=' + encodeURIComponent(sessionId) +
            '&since=' + String(at) +
            '&token=' + encodeURIComponent(client.hubToken()),
          signal,
        )
        : client.relayMode
          ? await client.streamRelay('assistant-live', { sessionId, since: at }, signal)
          : await client.streamGet(
            '/api/mesh/session/live/stream?sessionId=' + encodeURIComponent(sessionId) + '&since=' + String(at),
            signal,
          )
      const reader = body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      try {
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          buffer += decoder.decode(value, { stream: true })
          let cut = buffer.indexOf('\n\n')
          while (cut >= 0) {
            const block = buffer.slice(0, cut)
            buffer = buffer.slice(cut + 2)
            for (const line of block.split('\n')) {
              if (!line.startsWith('data:')) continue
              const raw = line.slice(5).trim()
              if (raw === '') continue
              let payload: Record<string, unknown>
              try {
                payload = JSON.parse(raw) as Record<string, unknown>
              } catch {
                continue
              }
              if (payload.type === 'error') {
                throw new TypertRpcError('remote-failure', String(payload.error ?? 'live stream failed'))
              }
              if (payload.type !== 'frames') continue
              onPage({
                revision: typeof payload.revision === 'number' ? payload.revision : 0,
                frames: Array.isArray(payload.frames) ? payload.frames as MeshLiveFrame[] : [],
              })
            }
            cut = buffer.indexOf('\n\n')
          }
        }
      } finally {
        try {
          reader.releaseLock()
        } catch {
          // A cancelled reader releases itself.
        }
      }
    },

    /**
     * How this peer is reached right now, for the status surfaces.
     * @param nodeId - peer id.
     * @returns direct, hub (fallback active), or unknown.
     */
    linkMode(nodeId: string): 'direct' | 'hub' | 'unknown' {
      const client = clients.get(nodeId)
      if (client === undefined) return 'unknown'
      return client.currentLink()
    },

    async control(nodeId: string, op: MeshControlOp, args: Record<string, unknown>): Promise<unknown> {
      const client = requireClient(nodeId)
      if (!client.relayMode) {
        // The peer's control surface authenticates with the mesh secret; without
        // one there is no credential to present, and inventing a result would be
        // worse than refusing.
        throw new TransportUnavailableError(
          `peer ${nodeId}: control operations require meshSecret (relay mode)`,
        )
      }
      try {
        return await client.relayOp(op, args)
      } catch (err) {
        noteFailure(nodeId)
        throw err
      }
    },

    async follow(nodeId: string, sessionId: string, onEvent: (event: unknown) => void): Promise<() => void> {
      const client = requireClient(nodeId)
      const rows = await listSessions(client)
      const row = findRow(rows, sessionId)
      if (row === undefined) {
        throw new TypertRpcError('unknown-session', `peer ${nodeId}: session "${sessionId}" is not on this node`)
      }
      // Everything already on the log is a replacement baseline (SPEC §7.2): the
      // collector discards it and only accepts events after the boundary.
      const baselineCursor = row.projections?.asOfSeq ?? 0
      for (const event of await readEvents(client, sessionId, baselineCursor, -1)) onEvent(event)
      onEvent({ type: 'mesh/baseline/end', seq: baselineCursor })

      let lastSeq = baselineCursor
      let stopped = false
      let inflight = false
      const tick = async (): Promise<void> => {
        if (stopped || inflight) return
        inflight = true
        try {
          const nextRows = await listSessions(client)
          const nextRow = findRow(nextRows, sessionId)
          const cursor = nextRow?.projections?.asOfSeq
          if (typeof cursor === 'number' && cursor > lastSeq) {
            for (const event of await readEvents(client, sessionId, cursor, lastSeq)) {
              lastSeq = Math.max(lastSeq, event.seq)
              onEvent(event)
            }
          }
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err)
          onEvent({ type: 'session/error', error: { message } })
        } finally {
          inflight = false
        }
      }
      const timer = setInterval(() => { void tick() }, pollMs)
      return () => {
        stopped = true
        clearInterval(timer)
      }
    },
  }
}