/**
 * Pure grouping and filtering for the four-level remote tree.
 *
 * Kept free of React, CSS and DOM so node:test can exercise it directly.
 */
export interface RemoteTreeSession {
  readonly sessionId: string
  readonly title: string
  readonly updatedAt: number
  readonly busy: boolean
}

export interface RemoteTreeWorkspace<S extends RemoteTreeSession = RemoteTreeSession> {
  readonly nodeId: string
  readonly nodeLabel: string
  readonly workspaceId: string
  readonly title: string
  readonly remotePath: string
  readonly sessionRows: readonly S[]
}

export interface RemoteTreeMachine {
  readonly nodeId: string
  readonly label: string
  readonly status: 'online' | 'offline' | 'unknown'
}

export function treeWorkspaceKey(row: { nodeId: string, workspaceId: string }): string {
  return 'remote:' + row.nodeId + ':' + row.workspaceId
}

export function baseNameOfPath(path: string): string {
  const trimmed = path.replace(/[\\/]+$/u, '')
  return trimmed.split(/[\\/]/u).pop() || path
}

export function workspaceDisplayTitle(row: { title: string, remotePath: string }): string {
  return row.title === '' ? baseNameOfPath(row.remotePath) : row.title
}

/**
 * Group peer workspaces under their machine group rows and apply an optional
 * text filter across machine label, workspace title and Session title.
 * - Machines from `nodes` keep roster order; orphan workspace nodeIds append.
 * - Machines without workspaces still appear so their row action is reachable.
 * - A machine-name match keeps all its workspaces; otherwise matching
 *   workspaces keep their Sessions and Session-only matches keep matching ones.
 */
export function buildMachineTreeViews<
  S extends RemoteTreeSession,
  W extends RemoteTreeWorkspace<S>,
>(options: {
  nodes: readonly RemoteTreeMachine[]
  workspaces: readonly W[]
  query: string
}): Array<{
  node: RemoteTreeMachine
  rows: Array<{ row: W, sessions: readonly S[], wsMatched: boolean }>
}> {
  const { nodes, workspaces, query } = options
  const q = query.trim().toLowerCase()
  const byNode = new Map<string, RemoteTreeMachine>()
  for (const node of nodes) byNode.set(node.nodeId, node)
  for (const row of workspaces) {
    if (!byNode.has(row.nodeId)) {
      byNode.set(row.nodeId, { nodeId: row.nodeId, label: row.nodeLabel || row.nodeId, status: 'unknown' })
    }
  }
  const views: Array<{
    node: RemoteTreeMachine
    rows: Array<{ row: W, sessions: readonly S[], wsMatched: boolean }>
  }> = []
  for (const node of byNode.values()) {
    const machineMatch = q !== '' && (node.label.toLowerCase().includes(q) || node.nodeId.toLowerCase().includes(q))
    const rows: Array<{ row: W, sessions: readonly S[], wsMatched: boolean }> = []
    for (const row of workspaces) {
      if (row.nodeId !== node.nodeId) continue
      const title = workspaceDisplayTitle(row)
      const wsMatched = q === '' || machineMatch || title.toLowerCase().includes(q) || baseNameOfPath(row.remotePath).toLowerCase().includes(q)
      const sessions: readonly S[] = q === '' || wsMatched
        ? row.sessionRows
        : row.sessionRows.filter(session => session.title.toLowerCase().includes(q) || session.sessionId.toLowerCase().includes(q))
      if (wsMatched || sessions.length > 0) rows.push({ row, sessions, wsMatched })
    }
    if (q === '' || machineMatch || rows.length > 0) views.push({ node, rows })
  }
  return views
}
