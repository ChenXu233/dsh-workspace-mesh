import assert from 'node:assert/strict'
import test from 'node:test'
import {
  baseNameOfPath, buildMachineTreeViews, treeWorkspaceKey, workspaceDisplayTitle,
} from '../src/client/remote-tree.js'

interface S { sessionId: string, title: string, updatedAt: number, busy: boolean }
interface W {
  nodeId: string, nodeLabel: string, workspaceId: string, title: string, remotePath: string,
  sessionRows: readonly S[]
}
const s = (sessionId: string, title: string): S => ({ sessionId, title, updatedAt: 0, busy: false })
const w = (nodeId: string, workspaceId: string, title: string, sessionRows: S[], path = '/srv/' + workspaceId): W => ({
  nodeId, nodeLabel: nodeId.toUpperCase(), workspaceId, title, remotePath: path, sessionRows,
})

test('treeWorkspaceKey matches the canonical remote workspace key format', () => {
  assert.equal(treeWorkspaceKey({ nodeId: 'n1', workspaceId: 'w1' }), 'remote:n1:w1')
})

test('workspaceDisplayTitle falls back to POSIX and Windows path basenames', () => {
  assert.equal(baseNameOfPath('/srv/blog/'), 'blog')
  assert.equal(baseNameOfPath('E:\\work\\demo\\'), 'demo')
  assert.equal(workspaceDisplayTitle({ title: '', remotePath: '/srv/api-gateway/' }), 'api-gateway')
  assert.equal(workspaceDisplayTitle({ title: '博客后端', remotePath: '/srv/blog' }), '博客后端')
})

test('groups workspaces strictly under their own machine in roster order and keeps orphan workspaces visible', () => {
  const nodes = [
    { nodeId: 'm2', label: '机器二', status: 'unknown' as const },
    { nodeId: 'm1', label: '机器一', status: 'online' as const },
    { nodeId: 'm-empty', label: '空闲机', status: 'online' as const },
  ]
  const ws = [
    w('m1', 'w1', '甲项目', [s('s1', '甲会话')]),
    w('m2', 'w2', '乙项目', [s('s2', '乙会话')]),
    w('m1', 'w3', '丙项目', [s('s3', '丙会话')]),
    w('m-orphan', 'w4', '孤儿项目', [s('s4', '孤儿会话')]),
  ]
  const views = buildMachineTreeViews({ nodes, workspaces: ws, query: '' })
  assert.deepEqual(views.map(v => v.node.nodeId), ['m2', 'm1', 'm-empty', 'm-orphan'])
  assert.deepEqual(views.find(v => v.node.nodeId === 'm1')!.rows.map(r => r.row.workspaceId), ['w1', 'w3'])
  assert.deepEqual(views.find(v => v.node.nodeId === 'm-empty')!.rows, [])
  assert.equal(views.find(v => v.node.nodeId === 'm-orphan')!.rows.length, 1)
})

test('filter matches machine names, workspace names, or session titles without crossing machine boundaries', () => {
  const nodes = [
    { nodeId: 'm1', label: '构建机 A', status: 'online' as const },
    { nodeId: 'm2', label: '云主机 B', status: 'online' as const },
  ]
  const ws = [
    w('m1', 'w1', '博客后端', [s('s1', '排查网关 502'), s('s2', '支付回调测试')]),
    w('m2', 'w2', '商城前端', [s('s3', '结算页样式调整')]),
  ]
  // Machine label match keeps all its workspaces and sessions
  const byMachine = buildMachineTreeViews({ nodes, workspaces: ws, query: ' 构建机 ' })
  assert.equal(byMachine.length, 1)
  assert.equal(byMachine[0]!.rows.length, 1)
  assert.equal(byMachine[0]!.rows[0]!.sessions.length, 2)

  // Session-only match keeps the session subset and its parent chain
  const bySession = buildMachineTreeViews({ nodes, workspaces: ws, query: '结算' })
  assert.equal(bySession.length, 1)
  assert.equal(bySession[0]!.node.nodeId, 'm2')
  assert.deepEqual(bySession[0]!.rows[0]!.sessions.map(x => x.sessionId), ['s3'])

  // Workspace match keeps all sessions of that workspace
  const byWs = buildMachineTreeViews({ nodes, workspaces: ws, query: '博客' })
  assert.equal(byWs.length, 1)
  assert.equal(byWs[0]!.rows[0]!.sessions.length, 2)

  // No match yields empty view list
  assert.deepEqual(buildMachineTreeViews({ nodes, workspaces: ws, query: '不存在的关键词xyz' }), [])
})
