/**
 * Browser half of the mesh settings surface (`settings.section`) plus the
 * informed-confirmation dialog for opened `#mesh-pair=` / `#mesh-hub=` links.
 *
 * Built with the shipped primitives and official settings card recipes; every
 * color and surface uses `--dsw-alias-*` tokens defined by `ui-theme`.
 */
import * as React from 'react'
import {
  Modal as OfficialModal, Tag as OfficialTag, StateDot,
  IconPlusOutlineRegular, IconRefreshOutlineRegular, IconWarningOutlineRegular,
  IconCopyOutlineRegular, IconCheckOutlineRegular, IconCheckCircleOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives'
import { MeshTopology, TopoBoundary } from './topology.jsx'
import { PairModal, DomainPanel } from './panels.jsx'
import {
  Btn, TextInput, ensureAppCss, fmtClock, fmtAgo, stateText, taskTone, sourceText,
  peerStatusOf, StatusTag, FoldSection, translateNow, useT,
} from './ui.jsx'
import { minutesFromMs, validateConfigDraft, validateLeaseTimeout, decodeLinkPreview } from '../../src/client-rules'

var STATE_PATH = '/api/mesh/state'
var CONFIG_PATH = '/api/mesh/config'
var HUB_ADOPT_PATH = '/api/mesh/hub-adopt'
var PAIR_PATH = '/api/mesh/pair'
var PAIR_PARAM = 'mesh-pair'
var HUB_PARAM = 'mesh-hub'

var inject = ['slots', 'remote', 'remote.settings']

// --- Landing confirmation store (in-page link opened → confirm first) ---

var landingState = { item: null, version: 0 }
var landingListeners = new Set()

function publishLanding(next) {
  landingState = next
  for (var fn of [...landingListeners]) fn()
}
function subscribeLanding(listener) {
  landingListeners.add(listener)
  return function () { landingListeners.delete(listener) }
}
function getLandingSnapshot() { return landingState }

function readUrlParam(name) {
  try {
    var fromQuery = new URLSearchParams(window.location.search).get(name)
    if (fromQuery) return fromQuery
    var hash = (window.location.hash || '').replace(/^#/, '')
    if (hash === '') return ''
    return new URLSearchParams(hash).get(name) || ''
  } catch (e) {
    return ''
  }
}

/** Capture an opened link into confirmation state and strip its token from the URL. */
function captureLandingFromUrl() {
  if (typeof window === 'undefined') return
  var pairToken = readUrlParam(PAIR_PARAM)
  var hubToken = pairToken === '' ? readUrlParam(HUB_PARAM) : ''
  if (pairToken === '' && hubToken === '') return
  var originalHref = window.location.href
  var item = pairToken !== '' ? { kind: 'pair', token: pairToken, fullLink: originalHref } : { kind: 'hub', token: hubToken, fullLink: originalHref }
  try {
    var url = new URL(window.location.href)
    url.searchParams.delete(PAIR_PARAM)
    url.searchParams.delete(HUB_PARAM)
    var hash = new URLSearchParams((url.hash || '').replace(/^#/, ''))
    hash.delete(PAIR_PARAM)
    hash.delete(HUB_PARAM)
    var hashStr = hash.toString()
    url.hash = hashStr === '' ? '' : '#' + hashStr
    window.history.replaceState(null, '', url.toString())
  } catch (e) { /* history replace optional */ }
  publishLanding({ item: item, version: landingState.version })
}

function LandingOverlay() {
  var t = useT()
  var snap = React.useSyncExternalStore(subscribeLanding, getLandingSnapshot, getLandingSnapshot)
  var item = snap.item
  var attemptState = React.useState({ phase: 'idle', message: '' })
  var attempt = attemptState[0], setAttempt = attemptState[1]
  var copiedState = React.useState(false)
  var copied = copiedState[0], setCopied = copiedState[1]

  React.useEffect(function () {
    setAttempt({ phase: 'idle', message: '' })
    setCopied(false)
  }, [item])

  var selfOrigin = typeof window !== 'undefined' ? window.location.origin : ''
  var preview = React.useMemo(function () {
    return item === null ? null : decodeLinkPreview(item.token, selfOrigin, item.kind)
  }, [item, selfOrigin])
  var previewOk = preview !== null && !('error' in preview) ? preview : null

  if (item === null) return null
  var kind = item.kind
  var isSelf = previewOk !== null && previewOk.sameOrigin

  function close() {
    if (attempt.phase === 'loading') return
    publishLanding({ item: null, version: landingState.version })
  }

  function confirm() {
    if (attempt.phase === 'loading' || isSelf) return
    setAttempt({ phase: 'loading', message: '' })
    fetch(kind === 'hub' ? HUB_ADOPT_PATH : PAIR_PATH, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ link: item.token }),
    })
      .then(function (response) { return response.json().then(function (body) { return { status: response.status, body: body } }) })
      .then(function (result) {
        var data = result.body || {}
        if (data.ok === true) {
          var message = kind === 'hub'
            ? t('已加入汇点：', 'Joined hub: ') + String((data.hub && data.hub.url) || '')
            : t('已连接机器：', 'Connected machine: ') + String((data.peer && data.peer.nodeId) || '')
          setAttempt({ phase: 'ok', message: message })
          publishLanding({ item: landingState.item, version: landingState.version + 1 })
        } else {
          setAttempt({ phase: 'err', message: String(data.error || ('HTTP ' + result.status)) })
        }
      })
      .catch(function (err) {
        setAttempt({ phase: 'err', message: err instanceof Error ? err.message : String(err) })
      })
  }

  var title = kind === 'hub'
    ? t('确认加入汇点', 'Confirm joining hub')
    : (previewOk !== null && previewOk.nodeId !== '' ? t('确认连接「' + previewOk.nodeId + '」', 'Connect "' + previewOk.nodeId + '"?') : t('确认连接新机器', 'Confirm new machine'))

  var footer
  if (attempt.phase === 'ok') {
    footer = <Btn variant="primary" onClick={close}>{t('完成', 'Done')}</Btn>
  } else if (isSelf) {
    footer = (
      <div className="dwm-actions">
        <Btn onClick={close}>{t('关闭', 'Close')}</Btn>
        <Btn variant="primary" icon={copied ? <IconCheckOutlineRegular size={14} /> : <IconCopyOutlineRegular size={14} />} onClick={function () {
          copyText(item.fullLink).then(function (ok) { setCopied(ok) })
        }}>{copied ? t('已复制', 'Copied') : t('复制连接名片', 'Copy card link')}</Btn>
      </div>
    )
  } else {
    footer = (
      <div className="dwm-actions">
        <Btn onClick={close}>{t('取消', 'Cancel')}</Btn>
        <Btn variant="primary" disabled={attempt.phase === 'loading'} onClick={confirm} data-landing-confirm="">
          {attempt.phase === 'loading' ? t('连接中…', 'Connecting…') : (kind === 'hub' ? t('确认加入', 'Join hub') : t('确认连接', 'Confirm connection'))}
        </Btn>
      </div>
    )
  }

  return (
    <OfficialModal
      open
      onClose={close}
      closeLabel={t('关闭', 'Close')}
      title={title}
      description={t('核对目标信息；确认后本机才会写入连接配置并立即生效。', 'Review the target. Configuration is written and applied immediately after confirmation.')}
      className="dwm-linkConfirmModal"
      footer={footer}
    >
      <div className="dwm-stack" data-landing-modal="">
        {previewOk !== null ? (
          <div className="dwm-previewBox">
            <div className="dwm-titleWrap">
              <span className="dwm-methodTitle">{previewOk.nodeId || previewOk.url}</span>
              <OfficialTag tone={previewOk.kind === 'hub' ? 'info' : 'neutral'}>{previewOk.kind === 'hub' ? t('汇点链接', 'Hub link') : t('机器名片', 'Machine card')}</OfficialTag>
            </div>
            <code className="dwm-mono" style={{ color: 'var(--dsw-alias-label-secondary)' }}>{previewOk.url}</code>
            <ul className="dwm-permList">
              {(kind === 'hub'
                ? [t('接入汇点的机器目录与中继网络', 'Join the hub machine directory and relay network'), t('配置写入本机覆盖文件，保存后立即生效', 'Saved to local override file and applied immediately')]
                : [t('在侧栏「远程工作区」中打开该机器的项目并收发消息', 'Open workspaces on this machine under Remote workspaces and exchange messages'), t('连接配置保存到本机覆盖文件并立即生效', 'Connection saved to local override file and applied immediately')]).map(function (line, idx) {
                return <li key={idx} className="dwm-permItem"><span className="dwm-permIcon"><IconCheckCircleOutlineRegular size={12} /></span><span>{line}</span></li>
              })}
            </ul>
          </div>
        ) : (
          <p className="dwm-hint">{t('链接内容将在提交时由服务端校验。', 'The link payload is validated by the host on submission.')}</p>
        )}
        {isSelf ? (
          <div className="dwm-caution" role="status">
            <span className="dwm-cautionIcon"><IconWarningOutlineRegular size={16} /></span>
            <div className="dwm-cautionBody">
              <p className="dwm-cautionTitle">{t('该链接由当前本机生成', 'Link generated by this machine')}</p>
              <p className="dwm-cautionText">{t('跨机连接需要在另一台机器上导入。点击「复制连接名片」后将名片发给对方机器，并在对方的「跨机互联」中粘贴导入。', 'Import belongs on the other machine. Copy the card link, send it over, and paste it under Cross-machine mesh on that machine.')}</p>
            </div>
          </div>
        ) : null}
        {attempt.phase === 'err' ? (
          <div className="dwm-errorBox" role="alert"><div className="dwm-errorHead">{t('操作未完成', 'Could not complete')}</div><div className="dwm-errorDetail">{attempt.message}</div></div>
        ) : null}
        {attempt.phase === 'ok' ? (
          <p className="dwm-status" data-tone="ok" role="status">{attempt.message}</p>
        ) : null}
      </div>
    </OfficialModal>
  )
}

// --- Machine cards & settings body ---

function MachineCard({ peer, t, onProbe, onRepair }) {
  var status = peerStatusOf(peer)
  var label = peer.label || peer.nodeId
  var testState = React.useState({ busy: false, text: '' })
  var test = testState[0], setTest = testState[1]

  var wsCount = Array.isArray(peer.workspaces) && peer.workspaces.length > 0
    ? peer.workspaces.length
    : (Array.isArray(peer.assignedWorkspaceIds) ? peer.assignedWorkspaceIds.length : 0)
  var now = Date.now()

  function runTest() {
    setTest({ busy: true, text: '' })
    onProbe().then(function (data) {
      var nextStatus = status
      if (data && Array.isArray(data.peers)) {
        var found = data.peers.find(function (p) { return p.nodeId === peer.nodeId })
        if (found) nextStatus = peerStatusOf(found)
      }
      var word = nextStatus === 'online' ? t('在线', 'Online') : nextStatus === 'offline' ? t('离线', 'Offline') : t('未知', 'Unknown')
      setTest({ busy: false, text: t('测试完成：当前状态为「', 'Probe complete: status "') + word + t('」。', '".') })
    }).catch(function () {
      setTest({ busy: false, text: t('测试未完成，请检查本地服务连接后重试。', 'Probe did not finish; check local connection and retry.') })
    })
  }

  return (
    <section className="dwm-card" aria-label={label} data-machine-card={peer.nodeId}>
      <div className="dwm-cardHeader">
        <div className="dwm-titleWrap">
          <h4 className="dwm-methodTitle" style={{ margin: 0 }}>{label}</h4>
          {peer.label && peer.label !== peer.nodeId ? <span className="dwm-monoSub" style={{ marginLeft: 0 }}>{peer.nodeId}</span> : null}
          <StatusTag status={status} t={t} />
          {peer.link === 'hub' ? <OfficialTag tone="info">{t('经 Hub 中转', 'Via hub')}</OfficialTag> : (peer.link === 'direct' ? <OfficialTag tone="quiet">{t('直连', 'Direct')}</OfficialTag> : null)}
        </div>
        <div className="dwm-cardActions">
          <Btn variant="outline" disabled={test.busy} onClick={runTest} icon={<IconRefreshOutlineRegular size={13} />} data-test-peer="">
            {test.busy ? t('测试中…', 'Testing…') : t('测试连接', 'Test connection')}
          </Btn>
          <Btn variant={status === 'online' ? 'ghost' : 'primary'} onClick={() => { onRepair(peer) }}>
            {status === 'online' ? t('更新名片', 'Update card') : t('重新配对', 'Re-pair')}
          </Btn>
        </div>
      </div>
      <div className="dwm-cardMeta">
        {peer.endpoint ? <code className="dwm-mono">{peer.endpoint}</code> : null}
        {peer.endpoint ? <span>·</span> : null}
        <span>{wsCount === 1 ? t('1 个工作区', '1 workspace') : wsCount + t(' 个工作区', ' workspaces')}</span>
        {peer.lastSeenAt ? <span>· {t('最近在线 ', 'Last online ') + fmtAgo(peer.lastSeenAt, now, t)}</span> : null}
      </div>
      {status !== 'online' ? (
        <div className="dwm-caution" role="status">
          <span className="dwm-cautionIcon"><IconWarningOutlineRegular size={16} /></span>
          <div className="dwm-cautionBody">
            <p className="dwm-cautionTitle">
              {status === 'offline' ? t('当前无法连接该机器', 'Machine currently unreachable') : t('状态尚未确认', 'Status not yet confirmed')}
            </p>
            <p className="dwm-cautionText">
              {status === 'offline'
                ? t('检查网络与对端服务运行状态后点击「测试连接」；若对端重启后凭据已更新，点击「重新配对」导入对端新名片即可恢复。', 'Check the network and peer service, then click "Test connection". If the peer restarted with new credentials, click "Re-pair" and import its new card to recover.')
                : t('点击「测试连接」向该机器发起一次状态探测。', 'Click "Test connection" to probe this machine once.')}
            </p>
          </div>
        </div>
      ) : null}
      {test.text !== '' ? <p className="dwm-hint" data-tone="ok" role="status">{test.text}</p> : null}
    </section>
  )
}

function AdvancedForm({ t, data, form, setField, saveConfig }) {
  var configValues = (data && data.config) || {}
  var leaseText = form.dirty.leaseMs !== undefined ? String(form.dirty.leaseMs) : (minutesFromMs(configValues.leaseMs) || '15')
  var timeoutText = form.dirty.dispatchTimeoutMs !== undefined ? String(form.dirty.dispatchTimeoutMs) : (minutesFromMs(configValues.dispatchTimeoutMs) || '2')
  var ownerText = form.dirty.leaseOwner !== undefined ? String(form.dirty.leaseOwner) : String(configValues.leaseOwner || '')
  var fileText = form.dirty.assignmentFile !== undefined ? String(form.dirty.assignmentFile) : String(configValues.assignmentFile || '')
  var draftCheck = validateConfigDraft(form.dirty, configValues)
  var dirtyKeys = Object.keys(form.dirty)

  var errorNode = null
  if (!draftCheck.ok) {
    var title = ''
    var detail = ''
    if (draftCheck.reason === 'order') {
      title = t('租约保护时间须大于任务等待超时', 'Lease duration must exceed dispatch timeout')
      detail = t('建议将租约保护时间设为 ' + draftCheck.suggestedLeaseMin + ' 分钟（当前任务等待超时为 ' + timeoutText + ' 分钟），修改完成后即可保存。', 'Set lease duration to ' + draftCheck.suggestedLeaseMin + ' minutes (current dispatch timeout is ' + timeoutText + ' minutes), then save.')
    } else if (draftCheck.reason === 'leaseOwner') {
      title = t('请填写租约归属者名称', 'Lease owner name is required')
      detail = t('填写一个非空的本机标识名称后即可保存。', 'Enter a non-empty identifier for this machine, then save.')
    } else {
      title = t('时长需为正数（单位：分钟）', 'Durations must be positive numbers in minutes')
      detail = t('可填写整数或一位小数，例如 2 或 1.5；修改完成后即可保存。', 'Use a positive number such as 2 or 1.5, then save.')
    }
    errorNode = (
      <div className="dwm-errorBox" role="alert" data-adv-error="">
        <div className="dwm-errorHead"><IconWarningOutlineRegular size={15} /><span>{title}</span></div>
        <div className="dwm-errorDetail">{detail}</div>
      </div>
    )
  }

  return (
    <div className="dwm-stack">
      <div className="dwm-cardFlat">
        <div className="dwm-row">
          <div className="dwm-rowText">
            <div className="dwm-rowTitle">{t('任务等待超时', 'Task dispatch timeout')}</div>
            <div className="dwm-rowDesc">{t('单次任务等待最终回复的最长时间（单位：分钟，保存后立即生效）', 'Maximum wait for a task reply in minutes (applied immediately on save)')}</div>
          </div>
          <div className="dwm-unit">
            <TextInput type="number" min="0.1" className="dwm-num" ariaLabel={t('任务等待超时（分钟）', 'Task timeout (minutes)')} value={timeoutText} onChange={function (e) { setField('dispatchTimeoutMs', e.target.value) }} />
            <span className="dwm-rowDesc">{t('分钟', 'min')}</span>
          </div>
        </div>
        <div className="dwm-row">
          <div className="dwm-rowText">
            <div className="dwm-rowTitle">{t('租约保护时间', 'Lease duration')}</div>
            <div className="dwm-rowDesc">{t('任务执行期间的保护时长，应大于「任务等待超时」（单位：分钟）', 'Lease protection window in minutes, greater than task dispatch timeout')}</div>
          </div>
          <div className="dwm-unit">
            <TextInput type="number" min="0.1" className="dwm-num" ariaLabel={t('租约保护时间（分钟）', 'Lease duration (minutes)')} value={leaseText} onChange={function (e) { setField('leaseMs', e.target.value) }} />
            <span className="dwm-rowDesc">{t('分钟', 'min')}</span>
          </div>
        </div>
        <div className="dwm-row">
          <div className="dwm-rowText">
            <div className="dwm-rowTitle">{t('租约归属者', 'Lease owner')}</div>
            <div className="dwm-rowDesc">{t('本机在任务租约中的标识名称（保存后立即生效）', 'Identifier of this machine in task leases (applied immediately)')}</div>
          </div>
          <div style={{ width: 200, flex: 'none' }}>
            <TextInput ariaLabel={t('租约归属者', 'Lease owner')} value={ownerText} onChange={function (e) { setField('leaseOwner', e.target.value) }} />
          </div>
        </div>
        <div className="dwm-row">
          <div className="dwm-rowText">
            <div className="dwm-rowTitle">{t('归属配置文件（可选）', 'Assignment file (optional)')}</div>
            <div className="dwm-rowDesc">{t('assignment.yml 路径；保存后立即热加载，清空可停用静态归属表', 'Path to assignment.yml; hot-reloaded on save. Clear to disable static assignment.')}</div>
          </div>
          <div style={{ width: 220, flex: 'none' }}>
            <TextInput ariaLabel={t('归属配置文件路径', 'Assignment file path')} placeholder="assignment.yml" value={fileText} onChange={function (e) { setField('assignmentFile', e.target.value) }} />
          </div>
        </div>
      </div>
      {errorNode}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', flexWrap: 'wrap', gap: 10 }}>
        {form.message !== '' ? <p className="dwm-hint" data-tone={form.tone} role={form.tone === 'err' ? 'alert' : 'status'} style={{ marginRight: 'auto' }}>{form.message}</p> : <span className="dwm-hint" style={{ marginRight: 'auto' }}>{t('保存后立即生效，写入', 'Applied immediately on save. File:') + ' ' + String((data && data.configFile) || 'mesh-config.json')}</span>}
        <Btn variant="primary" disabled={dirtyKeys.length === 0 || form.saving || !draftCheck.ok} onClick={saveConfig} data-save-config="">
          {form.saving ? t('保存中…', 'Saving…') : t('保存配置', 'Save settings')}
        </Btn>
      </div>
    </div>
  )
}

function workspaceRows(peers) {
  var rows = []
  var byKey = {}
  for (var i = 0; i < peers.length; i += 1) {
    var peer = peers[i]
    var add = function (workspaceId, label, path, source, sessions) {
      var key = peer.nodeId + '/' + workspaceId
      var row = byKey[key]
      if (row) {
        if (row.source !== source) row.source = 'both'
        if (!row.label && label) row.label = label
        if (!row.path && path) row.path = path
        return
      }
      row = {
        workspaceId: workspaceId, nodeId: peer.nodeId, nodeLabel: peer.label || '',
        status: peerStatusOf(peer), label: label || '', path: path || '', source: source,
      }
      byKey[key] = row
      rows.push(row)
    }
    var assigned = peer.assignedWorkspaceIds || []
    for (var a = 0; a < assigned.length; a += 1) add(assigned[a], '', '', 'assignment', [])
    var known = peer.workspaces || []
    for (var w = 0; w < known.length; w += 1) add(known[w].workspaceId, known[w].name || '', known[w].path || '', 'transport', [])
  }
  return rows
}

function WorkspacesAndTasks({ t, data, peers }) {
  var tasks = (data && data.tasks) || []
  var ws = workspaceRows(peers)
  var peerLabels = {}
  peers.forEach(function (p) { peerLabels[p.nodeId] = p.label || p.nodeId })
  return (
    <div className="dwm-stack">
      <div className="dwm-group">
        <h4 className="dwm-methodTitle" style={{ margin: 0 }}>{t('工作区分布', 'Workspace placement')}</h4>
        {ws.length === 0 ? <p className="dwm-empty">{t('暂无远端工作区记录。', 'No remote workspaces listed yet.')}</p> : (
          <div className="dwm-tableWrap">
            <table className="dwm-table">
              <thead><tr><th>{t('工作区', 'Workspace')}</th><th>{t('所在机器', 'Machine')}</th><th>{t('状态', 'Status')}</th><th>{t('目录', 'Path')}</th><th>{t('来源', 'Source')}</th></tr></thead>
              <tbody>
                {ws.map(function (row) {
                  return (
                    <tr key={row.nodeId + '/' + row.workspaceId}>
                      <td><span>{row.label || row.workspaceId}</span>{row.label && row.label !== row.workspaceId ? <span className="dwm-monoSub">{row.workspaceId}</span> : null}</td>
                      <td><span>{row.nodeLabel || row.nodeId}</span>{row.nodeLabel && row.nodeLabel !== row.nodeId ? <span className="dwm-monoSub">{row.nodeId}</span> : null}</td>
                      <td><StatusTag status={row.status} t={t} /></td>
                      <td className="dwm-mono">{row.path || '—'}</td>
                      <td>{sourceText(row.source, t)}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <div className="dwm-group">
        <h4 className="dwm-methodTitle" style={{ margin: 0 }}>{t('近期任务记录', 'Recent task records')}</h4>
        <p className="dwm-hint">{t('任务记录保存在本进程内存中，进程重启后清空。模型工具 mesh_dispatch 派发后会在此列出。', 'Task records live in this process memory and clear on restart. They appear after mesh_dispatch runs.')}</p>
        {tasks.length === 0 ? <p className="dwm-empty">{t('暂无任务记录。', 'No task records yet.')}</p> : (
          <div className="dwm-tableWrap">
            <table className="dwm-table" data-task-table="">
              <thead><tr><th>{t('任务', 'Task')}</th><th>{t('状态', 'State')}</th><th>{t('目标', 'Target')}</th><th>{t('最近更新', 'Updated')}</th></tr></thead>
              <tbody>
                {tasks.map(function (task) {
                  return (
                    <tr key={task.taskId}>
                      <td>
                        <div>{task.objective || task.taskId}</div>
                        {task.objective && task.objective !== task.taskId ? <div className="dwm-monoSub" style={{ marginLeft: 0 }}>{task.taskId}</div> : null}
                        {task.error ? <div className="dwm-taskErr" data-task-error="">{task.error}</div> : null}
                      </td>
                      <td><OfficialTag tone={taskTone(task.state)}>{stateText(task.state, t)}</OfficialTag></td>
                      <td className="dwm-mono">{(peerLabels[task.nodeId] || task.nodeId) + ' / ' + task.workspaceId}</td>
                      <td>{fmtAgo(task.updatedAt, data.generatedAt || Date.now(), t)}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}

function MeshSection({ ctx }) {
  var t = useT()
  var st = React.useState({ phase: 'loading', data: null, error: '', status: 0, at: 0 })
  var state = st[0], set = st[1]
  var load = React.useCallback(function () {
    if (typeof fetch !== 'function') {
      set(function (prev) { return { phase: 'error', data: prev.data, error: 'fetch unavailable', status: 0, at: Date.now() } })
      return Promise.resolve(null)
    }
    return fetch(STATE_PATH, { method: 'GET', credentials: 'same-origin', headers: { accept: 'application/json' } })
      .then(function (response) {
        if (!response.ok) { var err = new Error('HTTP ' + response.status); err.status = response.status; throw err }
        return response.json()
      })
      .then(function (data) {
        set({ phase: 'ready', data: data, error: '', status: 200, at: Date.now() })
        return data
      })
      .catch(function (err) {
        set(function (prev) { return { phase: 'error', data: prev.data, error: String((err && err.message) || err), status: (err && err.status) || 0, at: Date.now() } })
        return null
      })
  }, [])

  React.useEffect(function () {
    load()
    if (typeof document === 'undefined') return
    var onVisible = function () { if (!document.hidden) load() }
    document.addEventListener('visibilitychange', onVisible)
    return function () { document.removeEventListener('visibilitychange', onVisible) }
  }, [load])

  var landingSnap = React.useSyncExternalStore(subscribeLanding, getLandingSnapshot, getLandingSnapshot)
  var prevLandingVersion = React.useRef(landingSnap.version)
  React.useEffect(function () {
    if (landingSnap.version !== prevLandingVersion.current) {
      prevLandingVersion.current = landingSnap.version
      load()
    }
  }, [landingSnap.version, load])

  var formState = React.useState({ dirty: {}, saving: false, message: '', tone: 'warn' })
  var form = formState[0], setForm = formState[1]
  function setField(key, value) {
    setForm(function (prev) {
      var dirty = Object.assign({}, prev.dirty)
      dirty[key] = value
      return Object.assign({}, prev, { dirty: dirty, message: '' })
    })
  }
  function saveConfig() {
    var configValues = (state.data && state.data.config) || {}
    var check = validateConfigDraft(form.dirty, configValues)
    if (!check.ok || Object.keys(check.payload).length === 0) return
    setForm(function (prev) { return Object.assign({}, prev, { saving: true, message: t('正在保存…', 'Saving…'), tone: '' }) })
    fetch(CONFIG_PATH, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(check.payload),
    })
      .then(function (response) { return response.json().then(function (body) { return { ok: response.ok, body: body } }) })
      .then(function (result) {
        if (!result.ok || !result.body || result.body.ok !== true) {
          setForm(function (prev) { return Object.assign({}, prev, { saving: false, message: (result.body && result.body.error) || t('保存失败', 'Save failed'), tone: 'err' }) })
          return
        }
        var pending = result.body.pendingRestart || []
        setForm({
          dirty: {},
          saving: false,
          message: pending.length === 0 ? t('已保存并立即生效', 'Saved and applied immediately') : t('已保存，重启后生效字段：', 'Saved. Fields applied after restart: ') + pending.join(', '),
          tone: 'ok',
        })
        if (result.body.state) set({ phase: 'ready', data: result.body.state, error: '', status: 200, at: Date.now() })
        else load()
      })
      .catch(function (err) {
        setForm(function (prev) { return Object.assign({}, prev, { saving: false, message: t('保存失败：', 'Save failed: ') + (err instanceof Error ? err.message : String(err)), tone: 'err' }) })
      })
  }

  var pairModalState = React.useState({ open: false, tab: 'import', seq: 0 })
  var pairModal = pairModalState[0], setPairModal = pairModalState[1]
  function openPair(tab) { setPairModal(function (prev) { return { open: true, tab: tab || 'import', seq: prev.seq + 1 } }) }
  function closePair() { setPairModal(function (prev) { return Object.assign({}, prev, { open: false }) }) }

  var advOpenState = React.useState(false)
  var advOpen = advOpenState[0], setAdvOpen = advOpenState[1]
  var diagOpenState = React.useState(false)
  var diagOpen = diagOpenState[0], setDiagOpen = diagOpenState[1]
  var topoOpenState = React.useState(false)
  var topoOpen = topoOpenState[0], setTopoOpen = topoOpenState[1]
  var hubOpenState = React.useState(false)
  var hubOpen = hubOpenState[0], setHubOpen = hubOpenState[1]

  var data = state.data
  var pairsElement = (
    <PairModal key={pairModal.seq} open={pairModal.open} initialTab={pairModal.tab} onClose={closePair} onChanged={load} />
  )

  if (!data && state.phase === 'loading') {
    return (
      <div className="dwm-page">
        <div className="dwm-headGroup">
          <h2 className="dwm-h2">{t('跨机互联', 'Cross-machine mesh')}</h2>
          <p className="dwm-intro" role="status"><StateDot state="ongoing" size={14} /> {t('正在读取机器连接状态…', 'Loading machine connection status…')}</p>
        </div>
        {pairsElement}
      </div>
    )
  }
  if (!data) {
    var reason = state.status === 401 || state.status === 403
      ? t('当前登录状态已失效，请重新登录后再打开本页。', 'Session expired. Sign in again and reopen this page.')
      : state.status === 404
        ? t('宿主未提供 /api/mesh/state 接口，请确认主机半区插件已启用。', 'Host does not serve /api/mesh/state. Verify the host-side plugin is enabled.')
        : state.error
    return (
      <div className="dwm-page">
        <div className="dwm-headGroup">
          <h2 className="dwm-h2">{t('跨机互联', 'Cross-machine mesh')}</h2>
        </div>
        <div className="dwm-errorBox" role="alert"><div className="dwm-errorDetail">{reason}</div></div>
        <div><Btn variant="outline" onClick={load}>{t('重试', 'Retry')}</Btn></div>
        {pairsElement}
      </div>
    )
  }

  var peers = data.peers || []
  var tasks = data.tasks || []
  var transport = data.transport || { configured: false, reason: '' }
  var notes = data.notes || []
  var onlineCount = peers.filter(function (p) { return peerStatusOf(p) === 'online' }).length
  var draftCheck = validateConfigDraft(form.dirty, data.config || {})
  var advMeta = Object.keys(form.dirty).length > 0
    ? t('有未保存的修改', 'Unsaved changes') + (!draftCheck.ok ? ' · ' + t('需调整参数后保存', 'adjust values to save') : '')
    : t('超时、租约与归属文件 · 保存后立即生效', 'Timeout, lease and assignment file · applied on save')

  return (
    <div className="dwm-page" data-mesh-page="">
      <div className="dwm-headGroup">
        <h2 className="dwm-h2">{t('跨机互联', 'Cross-machine mesh')}</h2>
        <p className="dwm-intro">{t('添加其他运行 DSH 的机器后，可在左侧「远程工作区」中直接打开对应机器上的项目并发起会话。', 'After adding machines running DSH, open their workspaces under Remote workspaces in the sidebar and start sessions directly.')}</p>
      </div>

      <section className="dwm-group" aria-label={t('已连接机器', 'Connected machines')}>
        <div className="dwm-groupHead">
          <h3 className="dwm-h3">{t('已连接机器', 'Connected machines')}<span className="dwm-groupMeta">{peers.length + t(' 台 · ', ' machines · ') + onlineCount + t(' 台在线', ' online')}</span></h3>
          <div className="dwm-actions">
            <Btn variant="primary" icon={<IconPlusOutlineRegular size={14} />} onClick={() => { openPair('import') }} data-open-pair="">{t('添加机器', 'Add machine')}</Btn>
            <Btn variant="outline" icon={<IconRefreshOutlineRegular size={13} />} onClick={load}>{t('刷新', 'Refresh')}</Btn>
          </div>
        </div>
        {peers.length === 0 ? (
          <div className="dwm-card">
            <h4 className="dwm-methodTitle" style={{ margin: 0 }}>{t('连接第一台远端机器', 'Connect your first remote machine')}</h4>
            <p className="dwm-hint">{t('步骤 1：在目标机器打开「设置 → 跨机互联 → 添加机器」，切换至「生成连接名片」并复制名片。', 'Step 1: on the target machine open Settings → Cross-machine mesh → Add machine, switch to Share my card and copy the card.')}</p>
            <p className="dwm-hint">{t('步骤 2：点击「添加第一台机器」，粘贴名片并点击「测试并连接」。连接成功后，对应工作区可添加到侧栏。', 'Step 2: click Add machine below, paste the card and click Test and connect. Its workspaces can then be added to the sidebar.')}</p>
            <div className="dwm-cardActions">
              <Btn variant="primary" icon={<IconPlusOutlineRegular size={14} />} onClick={() => { openPair('import') }}>{t('添加第一台机器', 'Add first machine')}</Btn>
            </div>
          </div>
        ) : (
          <div className="dwm-cardStack">
            {peers.map(function (peer) {
              return <MachineCard key={peer.nodeId} peer={peer} t={t} onProbe={load} onRepair={function () { openPair('import') }} />
            })}
          </div>
        )}
      </section>

      {transport.reason ? <div className="dwm-caution" role="status"><span className="dwm-cautionIcon"><IconWarningOutlineRegular size={16} /></span><div className="dwm-cautionBody"><p className="dwm-cautionText">{transport.reason}</p></div></div> : null}
      {notes.length > 0 ? <p className="dwm-hint">{notes.join(' · ')}</p> : null}

      <FoldSectionWrap open={advOpen} setOpen={setAdvOpen} title={t('高级设置', 'Advanced settings')} meta={advMeta}>
        <AdvancedForm t={t} data={data} form={form} setField={setField} saveConfig={saveConfig} />
      </FoldSectionWrap>

      <FoldSectionWrap open={diagOpen} setOpen={setDiagOpen} title={t('工作区与近期任务', 'Workspaces and recent tasks')} meta={t('目录来源、归属配置与任务记录', 'Directory origins, placement and task records')}>
        <WorkspacesAndTasks t={t} data={data} peers={peers} />
      </FoldSectionWrap>

      <FoldSectionWrap open={topoOpen} setOpen={setTopoOpen} title={t('互联拓扑', 'Topology')} meta={peers.length + t(' 台对端机器', ' peer machines')} lazy>
        <MeshTopology peers={peers} tasks={tasks} t={t} selfLabel={t('本机', 'This machine')} />
      </FoldSectionWrap>

      <FoldSectionWrap open={hubOpen} setOpen={setHubOpen} title={t('汇点与组网（Hub）', 'Hub and domain')} meta={t('公网汇点目录与中继组网', 'Public hub directory and relay network')}>
        <DomainPanel onPaired={load} />
      </FoldSectionWrap>

      <div className="dwm-footer">
        <span>{t('快照更新于 ', 'Snapshot updated ') + (state.at ? fmtClock(state.at) : '—')}</span>
        <span>·</span>
        <span>{t('机器状态在打开本页、切回页面或点击「刷新」时重新探测。', 'Machine status refreshes when opening this page, returning to the tab, or clicking Refresh.')}</span>
        {state.phase === 'error' ? <span style={{ color: 'var(--dsw-alias-state-error-primary)' }}>{t('最近刷新失败：', 'Last refresh failed: ') + state.error}</span> : null}
      </div>

      {pairsElement}
    </div>
  )
}

function FoldSectionWrap({ open, setOpen, title, meta, lazy, children }) {
  return <FoldSection open={open} onToggle={setOpen} title={title} meta={meta} lazy={lazy === true}>{children}</FoldSection>
}

function MeshSectionRoot(props) {
  var t = useT()
  return <TopoBoundary t={t}><MeshSection ctx={props.ctx} /></TopoBoundary>
}

function apply(ctx) {
  ensureAppCss()
  captureLandingFromUrl()
  if (typeof window !== 'undefined') {
    ctx.effect(function () {
      function onHash() { captureLandingFromUrl() }
      window.addEventListener('hashchange', onHash)
      window.addEventListener('popstate', onHash)
      return function () {
        window.removeEventListener('hashchange', onHash)
        window.removeEventListener('popstate', onHash)
      }
    }, 'mesh: landing link hash watch')
  }

  ctx.slots.inject('settings.section', function () {
    return ctx.slots.register({
      name: 'settings.section',
      id: 'mesh',
      order: 25,
      label: function () { return translateNow('跨机互联', 'Cross-machine mesh') },
    }, function (props) {
      return <MeshSectionRoot {...props} ctx={ctx} />
    })
  })

  // Informed confirmation for an opened link lives in the official root overlay
  // slot so a link opened on any page (chat or settings) shows a dialog instead
  // of silently posting configuration changes. (D26; D22's open-to-import superseded.)
  ctx.slots.inject('shell.overlay', function () {
    return ctx.slots.register({
      name: 'shell.overlay',
      id: 'mesh.link-confirm',
      order: 50,
    }, function () {
      return <LandingOverlay />
    })
  })
}

export { apply, inject }
