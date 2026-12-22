import * as React from 'react'
import {
  Modal as OfficialModal, SegmentedControl as OfficialSegmentedControl, Tag as OfficialTag,
  IconCopyOutlineRegular, IconCheckOutlineRegular, IconWarningOutlineRegular, IconCheckCircleOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives'
import { decodeLinkPreview, extractLinkToken } from '../../src/client-rules'
import { addressSourceText, Btn, TextInput, copyText, useT } from './ui.jsx'

var HUB_LINK_PATH = '/api/mesh/hub-link'
var HUB_ADOPT_PATH = '/api/mesh/hub-adopt'
var HUB_STATS_PATH = '/api/mesh/hub/stats'
var HUB_EVICT_PATH = '/api/mesh/hub/admin/evict'
var PAIR_ADDRESS_PATH = '/api/mesh/pair-address'
var PAIR_LINK_PATH = '/api/mesh/pair-link'
var PAIR_PATH = '/api/mesh/pair'

function errorMessage(err, fallback) {
  return err instanceof Error ? err.message : (err !== undefined ? String(err) : fallback)
}

export function PairModal({ open, initialTab, onClose, onChanged }) {
  var t = useT()
  var tabState = React.useState('import')
  var tab = tabState[0], setTab = tabState[1]
  var selfOrigin = typeof window !== 'undefined' ? window.location.origin : ''

  // Import tab state
  var inState = React.useState('')
  var incoming = inState[0], setIncoming = inState[1]
  var impBusyState = React.useState(false)
  var impBusy = impBusyState[0], setImpBusy = impBusyState[1]
  var impResultState = React.useState(null)
  var impResult = impResultState[0], setImpResult = impResultState[1]
  var copiedInState = React.useState(false)
  var copiedIn = copiedInState[0], setCopiedIn = copiedInState[1]

  // Share tab state
  var nameState = React.useState('')
  var name = nameState[0], setName = nameState[1]
  var addrState = React.useState({ url: '', source: '', candidates: [] })
  var address = addrState[0], setAddress = addrState[1]
  var outState = React.useState({ phase: 'idle', link: '', message: '', tone: '' })
  var out = outState[0], setOut = outState[1]
  var copiedState = React.useState(false)
  var copied = copiedState[0], setCopied = copiedState[1]

  React.useEffect(function () {
    if (!open) return
    setTab(initialTab || 'import')
    setCopiedIn(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialTab])

  React.useEffect(function () {
    var cancelled = false
    fetch(PAIR_ADDRESS_PATH, { credentials: 'same-origin', headers: { accept: 'application/json' } })
      .then(function (response) { return response.json() })
      .then(function (data) {
        if (cancelled || !data || data.ok !== true) return
        setAddress(function (prev) {
          return prev.url !== '' ? prev : { url: data.url || '', source: data.source || '', candidates: data.candidates || [] }
        })
      })
      .catch(function () { /* server default address still applies */ })
    return function () { cancelled = true }
  }, [])

  var preview = React.useMemo(function () {
    if (incoming.trim() === '') return null
    return decodeLinkPreview(incoming, selfOrigin)
  }, [incoming, selfOrigin])
  var previewOk = preview !== null && !('error' in preview) ? preview : null
  var isSelfLink = previewOk !== null && previewOk.sameOrigin
  var postPath = previewOk !== null && previewOk.kind === 'hub' ? HUB_ADOPT_PATH : (previewOk === null && extractLinkToken(incoming).kind === 'hub' ? HUB_ADOPT_PATH : PAIR_PATH)

  function doImport() {
    var token = incoming.trim()
    if (token === '' || impBusy || isSelfLink) return
    setImpBusy(true)
    setImpResult(null)
    fetch(postPath, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ link: token }),
    })
      .then(function (response) { return response.json().then(function (body) { return { status: response.status, body: body } }) })
      .then(function (result) {
        var data = result.body || {}
        if (data.ok === true) {
          var msg = postPath === HUB_ADOPT_PATH
            ? t('已加入汇点：', 'Joined hub: ') + String((data.hub && data.hub.url) || '')
            : t('已连接机器：', 'Connected machine: ') + String((data.peer && data.peer.nodeId) || '')
          setImpResult({ ok: true, message: msg })
          if (typeof onChanged === 'function') onChanged()
        } else {
          setImpResult({ ok: false, message: String(data.error || ('HTTP ' + result.status)) })
        }
      })
      .catch(function (err) { setImpResult({ ok: false, message: errorMessage(err, 'network error') }) })
      .finally(function () { setImpBusy(false) })
  }

  function makeLink() {
    setOut({ phase: 'loading', link: '', message: t('正在生成连接名片…', 'Generating card…'), tone: '' })
    setCopied(false)
    var params = []
    if (name.trim() !== '') params.push('nodeId=' + encodeURIComponent(name.trim()))
    if (address.url.trim() !== '') params.push('url=' + encodeURIComponent(address.url.trim()))
    var query = params.length === 0 ? '' : '?' + params.join('&')
    fetch(PAIR_LINK_PATH + query, { credentials: 'same-origin', headers: { accept: 'application/json' } })
      .then(function (response) { return response.json() })
      .then(function (data) {
        if (!data || data.ok !== true) throw new Error(String((data && data.error) || t('生成失败', 'Generation failed')))
        setOut({ phase: 'ready', link: data.link, message: t('连接名片已生成，点击「复制链接」发给对方机器。', 'Card generated. Click "Copy link" to send it to the other machine.'), tone: 'ok' })
      })
      .catch(function (err) {
        setOut({ phase: 'error', link: '', message: errorMessage(err, t('生成失败', 'Generation failed')), tone: 'err' })
      })
  }

  function doCopyLink() {
    copyText(out.link).then(function (ok) {
      if (ok) {
        setCopied(true)
        setOut(function (prev) { return Object.assign({}, prev, { message: t('已复制到剪贴板。', 'Copied to clipboard.'), tone: 'ok' }) })
      } else {
        setCopied(false)
        setOut(function (prev) { return Object.assign({}, prev, { message: t('自动复制未完成，请选中链接文本后手动复制。', 'Automatic copy did not complete; select the link text and copy it manually.'), tone: 'warn' }) })
      }
    })
  }

  var footer
  if (tab === 'import') {
    footer = (
      <div className="dwm-actions">
        <Btn onClick={onClose}>{t('取消', 'Cancel')}</Btn>
        {impResult !== null && impResult.ok ? (
          <>
            <Btn onClick={() => { setIncoming(''); setImpResult(null) }}>{t('继续添加', 'Add another')}</Btn>
            <Btn variant="primary" onClick={onClose}>{t('完成', 'Done')}</Btn>
          </>
        ) : (
          <Btn variant="primary" disabled={impBusy || incoming.trim() === '' || isSelfLink} onClick={doImport}>
            {impBusy ? t('连接中…', 'Connecting…') : t('测试并连接', 'Test and connect')}
          </Btn>
        )}
      </div>
    )
  } else {
    footer = <Btn onClick={onClose}>{t('关闭', 'Close')}</Btn>
  }

  return (
    <OfficialModal
      open={open}
      onClose={onClose}
      closeLabel={t('关闭', 'Close')}
      title={t('添加机器', 'Add machine')}
      description={t('连接其他运行 DSH 的机器，将对应工作区添加至侧栏。', 'Connect another machine running DSH and add its workspaces to the sidebar.')}
      className="dwm-pairModal"
      footer={footer}
    >
      <div className="dwm-stack">
        <OfficialSegmentedControl
          id="mesh-pair-mode"
          value={tab}
          options={[
            { value: 'import', label: t('导入连接名片', 'Import card') },
            { value: 'share', label: t('生成连接名片', 'Share my card') },
          ]}
          onChange={setTab}
          label={t('配对方式', 'Pairing mode')}
        />
        {tab === 'import' ? (
          <div className="dwm-stack">
            <div className="dwm-field">
              <label className="dwm-label" htmlFor="mesh-pair-token">{t('连接名片', 'Connection card')}</label>
              <textarea
                id="mesh-pair-token"
                className="dwm-textarea"
                rows={3}
                value={incoming}
                placeholder={t('粘贴对方发来的连接名片', 'Paste the card link sent by the other machine')}
                onChange={function (e) { setIncoming(e.target.value); setImpResult(null); setCopiedIn(false) }}
              />
              <p className="dwm-hint">{t('使用对方在「添加机器 → 生成连接名片」中复制的名片。', 'Use the card copied from Add machine → Share my card on the other machine.')}</p>
            </div>
            {previewOk !== null ? (
              <div className="dwm-previewBox" data-pair-preview="">
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                  <span className="dwm-methodTitle">{previewOk.kind === 'hub' ? t('汇点加入目标', 'Hub to join') : t('连接目标', 'Connection target')}</span>
                  <OfficialTag tone="neutral">{t('预览', 'Preview')}</OfficialTag>
                </div>
                <div>
                  <div style={{ fontSize: 14, fontWeight: 500, marginBottom: 2 }}>{previewOk.nodeId || previewOk.url}</div>
                  <code className="dwm-mono" style={{ color: 'var(--dsw-alias-label-secondary)' }}>{previewOk.url}</code>
                </div>
                <ul className="dwm-permList">
                  {(previewOk.kind === 'hub'
                    ? [t('通过汇点发现其他在线机器并自动登记地址', 'Discover online machines through the hub directory'), t('在没有公网入站端口时经汇点中继请求', 'Relay requests through the hub when inbound ports are unavailable')]
                    : [t('在侧栏「远程工作区」中直接打开对应工作区并发起会话', 'Open its workspaces under Remote workspaces and start sessions'), t('机器状态与连接配置保存到本机 mesh 覆盖文件并立即生效', 'Connection settings are saved to the local mesh override file and applied immediately')]).map(function (text, i) {
                    return (
                      <li key={i} className="dwm-permItem">
                        <span className="dwm-permIcon"><IconCheckCircleOutlineRegular size={12} /></span>
                        <span>{text}</span>
                      </li>
                    )
                  })}
                </ul>
              </div>
            ) : null}
            {previewOk !== null && previewOk.isHttp && !isSelfLink ? (
              <div className="dwm-caution" role="status">
                <span className="dwm-cautionIcon"><IconWarningOutlineRegular size={16} /></span>
                <div className="dwm-cautionBody">
                  <p className="dwm-cautionTitle">{t('HTTP 地址适用范围', 'HTTP address scope')}</p>
                  <p className="dwm-cautionText">{t('当前地址使用 HTTP 协议，适用于同一局域网内的机器互联。跨公网连接时，建议使用对方机器的 HTTPS 域名地址。', 'This address uses HTTP, suited to machines on the same LAN. For connections across public networks, prefer the peer machine\'s HTTPS domain.')}</p>
                </div>
              </div>
            ) : null}
            {isSelfLink ? (
              <div className="dwm-caution" role="status">
                <span className="dwm-cautionIcon"><IconWarningOutlineRegular size={16} /></span>
                <div className="dwm-cautionBody">
                  <p className="dwm-cautionTitle">{t('名片指向当前本机地址', 'Card points to this machine')}</p>
                  <p className="dwm-cautionText">{t('本机名片的接收方是另一台机器。复制后发送给对方机器，在对方的「跨机互联 → 添加机器」中粘贴导入。', 'A card from this machine is meant for another machine. Copy and send it over, then import it under Add machine on that machine.')}</p>
                  <div>
                    <Btn variant="outline" icon={copiedIn ? <IconCheckOutlineRegular size={14} /> : <IconCopyOutlineRegular size={14} />} onClick={function () {
                      copyText(incoming.trim()).then(function (ok) { setCopiedIn(ok) })
                    }}>{copiedIn ? t('已复制', 'Copied') : t('复制名片', 'Copy card')}</Btn>
                  </div>
                </div>
              </div>
            ) : null}
            {impResult !== null ? (
              impResult.ok ? (
                <p className="dwm-status" data-tone="ok" role="status">{impResult.message}</p>
              ) : (
                <div className="dwm-errorBox" role="alert"><div className="dwm-errorHead">{t('连接未完成', 'Connection failed')}</div><div className="dwm-errorDetail">{impResult.message}</div></div>
              )
            ) : null}
          </div>
        ) : (
          <div className="dwm-stack">
            <div className="dwm-field">
              <label className="dwm-label" htmlFor="mesh-share-url">{t('对端访问地址', 'Address others use')}</label>
              <TextInput id="mesh-share-url" value={address.url} placeholder="https://…" onChange={function (e) { setAddress(Object.assign({}, address, { url: e.target.value, source: 'custom' })) }} />
              {address.source !== '' ? <p className="dwm-hint">{t('地址来源：', 'Address source: ') + addressSourceText(address.source, t)}</p> : null}
              {address.candidates.length > 0 ? (
                <div className="dwm-field">
                  <span className="dwm-hint">{t('可选地址（点击填入）：', 'Available addresses (click to use):')}</span>
                  <div className="dwm-candRow">
                    {address.candidates.map(function (item, idx) {
                      return (
                        <Btn key={String(item.url) + idx} variant={address.url === item.url ? 'primary' : 'outline'} onClick={function () { setAddress(Object.assign({}, address, { url: item.url, source: item.source || 'candidate' })) }}>
                          {item.url}
                        </Btn>
                      )
                    })}
                  </div>
                </div>
              ) : null}
            </div>
            <div className="dwm-field">
              <label className="dwm-label" htmlFor="mesh-share-name">{t('本机显示名称', 'Name shown to peers')}</label>
              <TextInput value={name} placeholder={t('默认使用主机名', 'Defaults to hostname')} onChange={function (e) { setName(e.target.value) }} />
            </div>
            <div><Btn variant="primary" disabled={out.phase === 'loading'} onClick={makeLink}>{out.phase === 'loading' ? t('生成中…', 'Generating…') : t('生成连接名片', 'Generate card')}</Btn></div>
            {out.link !== '' ? (
              <div className="dwm-field">
                <span className="dwm-label">{t('本机连接名片', 'This machine\'s card')}</span>
                <div className="dwm-linkRow">
                  <input className="dwm-linkInput" readOnly value={out.link} aria-label={t('本机连接名片', 'Card link')} onFocus={function (e) { e.target.select() }} />
                  <Btn variant="outline" icon={copied ? <IconCheckOutlineRegular size={14} /> : <IconCopyOutlineRegular size={14} />} onClick={doCopyLink} data-copy-link="">
                    {copied ? t('已复制', 'Copied') : t('复制链接', 'Copy link')}
                  </Btn>
                </div>
              </div>
            ) : null}
            {out.message !== '' ? <p className="dwm-hint" data-tone={out.tone} role={out.tone === 'err' ? 'alert' : 'status'}>{out.message}</p> : null}
            <p className="dwm-hint">{t('接收方操作路径：「设置 → 跨机互联 → 添加机器 → 导入连接名片」，粘贴后点击「测试并连接」。双向互调时，两边各导入一次对方的名片即可，导入后立即生效。', 'On the receiving machine: Settings → Cross-machine mesh → Add machine → Import card, then click "Test and connect". For calls in both directions, exchange cards once; imports apply immediately.')}</p>
          </div>
        )}
      </div>
    </OfficialModal>
  )
}

export function DomainPanel({ onPaired }) {
  var t = useT()
  var outState = React.useState({ phase: 'idle', link: '', message: '', tone: '' })
  var out = outState[0], setOut = outState[1]
  var copiedState = React.useState(false)
  var copied = copiedState[0], setCopied = copiedState[1]
  var inState = React.useState('')
  var incoming = inState[0], setIncoming = inState[1]
  var joinState = React.useState({ phase: 'idle', message: '', tone: '' })
  var joined = joinState[0], setJoined = joinState[1]
  var dirState = React.useState([])
  var directory = dirState[0], setDirectory = dirState[1]
  var confirmIdState = React.useState('')
  var confirmId = confirmIdState[0], setConfirmId = confirmIdState[1]

  var loadStats = React.useCallback(function () {
    fetch(HUB_STATS_PATH, { credentials: 'same-origin', headers: { accept: 'application/json' } })
      .then(function (response) { return response.status === 200 ? response.json() : null })
      .then(function (data) {
        if (data && data.ok === true && Array.isArray(data.nodes)) setDirectory(data.nodes)
      })
      .catch(function () { /* this node is not a hub */ })
  }, [])

  React.useEffect(function () {
    loadStats()
    var timer = setInterval(loadStats, 15000)
    return function () { clearInterval(timer) }
  }, [loadStats])

  function evict(nodeId) {
    fetch(HUB_EVICT_PATH, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ nodeId: nodeId }),
    })
      .then(function (response) { return response.json() })
      .then(function (data) {
        if (!data || data.ok !== true) throw new Error(String((data && data.error) || t('移除失败', 'Remove failed')))
        setConfirmId('')
        setJoined({ phase: 'ready', message: t('已移除节点：', 'Removed node: ') + nodeId, tone: 'ok' })
        loadStats()
      })
      .catch(function (error) { setJoined({ phase: 'error', message: errorMessage(error, t('移除失败', 'Remove failed')), tone: 'err' }) })
  }

  function makeLink() {
    setOut({ phase: 'loading', link: '', message: t('生成中…', 'Generating…'), tone: '' })
    fetch(HUB_LINK_PATH, { credentials: 'same-origin', headers: { accept: 'application/json' } })
      .then(function (response) { return response.json() })
      .then(function (data) {
        if (!data || data.ok !== true) throw new Error(String((data && data.error) || 'hub link failed'))
        setOut({ phase: 'ready', link: data.link, message: t('汇点加入链接已生成，点击「复制链接」发给要从机加入的机器。', 'Hub join link generated. Click "Copy link" to send it to the joining machine.'), tone: 'ok' })
        setCopied(false)
      })
      .catch(function (err) { setOut({ phase: 'error', link: '', message: errorMessage(err, 'hub link failed'), tone: 'err' }) })
  }

  function adoptLink() {
    var token = incoming.trim()
    if (token === '') return
    setJoined({ phase: 'loading', message: t('正在加入汇点…', 'Joining hub…'), tone: '' })
    fetch(HUB_ADOPT_PATH, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ link: token }),
    })
      .then(function (response) { return response.json() })
      .then(function (data) {
        if (!data || data.ok !== true) throw new Error(String((data && data.error) || 'hub join failed'))
        setJoined({ phase: 'ready', message: t('已加入汇点：', 'Joined hub: ') + String((data.hub && data.hub.url) || ''), tone: 'ok' })
        setIncoming('')
        if (typeof onPaired === 'function') onPaired()
      })
      .catch(function (err) { setJoined({ phase: 'error', message: errorMessage(err, 'hub join failed'), tone: 'err' }) })
  }

  return (
    <div className="dwm-stack">
      <p className="dwm-hint">{t('汇点用于登记在线机器目录并中转请求。适合有公网地址的机器开启汇点，其他机器通过加入链接接入。', 'A hub keeps a directory of online machines and relays requests. Enable a hub on a public machine and join from other machines with a link.')}</p>
      <div><Btn variant="primary" disabled={out.phase === 'loading'} onClick={makeLink}>{out.phase === 'loading' ? t('生成中…', 'Generating…') : t('本机作为汇点：生成加入链接', 'Use this machine as hub and create link')}</Btn></div>
      {out.link !== '' ? (
        <div className="dwm-linkRow">
          <input className="dwm-linkInput" readOnly value={out.link} aria-label={t('汇点加入链接', 'Hub join link')} onFocus={function (e) { e.target.select() }} />
          <Btn variant="outline" icon={copied ? <IconCheckOutlineRegular size={14} /> : <IconCopyOutlineRegular size={14} />} onClick={function () {
            copyText(out.link).then(function (ok) {
              setCopied(ok)
              setOut(function (prev) {
                var msg = ok ? t('已复制到剪贴板。', 'Copied to clipboard.') : t('自动复制未完成，请手动选中复制。', 'Automatic copy did not complete; copy manually.')
                return Object.assign({}, prev, { message: msg, tone: ok ? 'ok' : 'warn' })
              })
            })
          }}>{copied ? t('已复制', 'Copied') : t('复制链接', 'Copy link')}</Btn>
        </div>
      ) : null}
      {out.message !== '' ? <p className="dwm-hint" data-tone={out.tone} role="status">{out.message}</p> : null}
      <div className="dwm-field">
        <label className="dwm-label" htmlFor="mesh-hub-join">{t('汇点加入链接', 'Hub join link')}</label>
        <div className="dwm-linkRow">
          <TextInput value={incoming} placeholder={t('粘贴汇点提供的加入链接', 'Paste the join link from a hub')} onChange={function (event) { setIncoming(event.target.value) }} />
          <Btn variant="primary" disabled={joined.phase === 'loading' || incoming.trim() === ''} onClick={adoptLink}>{joined.phase === 'loading' ? t('加入中…', 'Joining…') : t('加入汇点', 'Join hub')}</Btn>
        </div>
      </div>
      {joined.message !== '' ? (
        joined.tone === 'err'
          ? <div className="dwm-errorBox" role="alert"><div className="dwm-errorDetail">{joined.message}</div></div>
          : <p className="dwm-hint" data-tone={joined.tone} role="status">{joined.message}</p>
      ) : null}
      {directory.length === 0 ? null : (
        <div className="dwm-group">
          <h4 className="dwm-methodTitle" style={{ margin: 0 }}>{t('本汇点登记的机器', 'Machines on this hub')}</h4>
          <div className="dwm-tableWrap">
            <table className="dwm-table">
              <thead><tr><th>{t('机器', 'Machine')}</th><th>{t('地址', 'Address')}</th><th>{t('排队请求', 'Queued')}</th><th>{t('最近心跳', 'Last poll')}</th><th /></tr></thead>
              <tbody>
                {directory.map(function (node) {
                  return (
                    <tr key={node.nodeId}>
                      <td className="dwm-mono">{node.nodeId}</td>
                      <td className="dwm-mono">{node.url === '' ? t('经汇点中继', 'Hub relay') : node.url}</td>
                      <td>{String(node.pending)}</td>
                      <td>{node.ageMs < 60000 ? Math.round(node.ageMs / 1000) + 's' : Math.round(node.ageMs / 60000) + 'm'}</td>
                      <td>
                        {confirmId === node.nodeId ? (
                          <div className="dwm-actions">
                            <Btn variant="outline" onClick={() => { evict(node.nodeId) }}><span style={{ color: 'var(--dsw-alias-state-error-primary)' }}>{t('确认移除', 'Confirm remove')}</span></Btn>
                            <Btn variant="ghost" onClick={() => { setConfirmId('') }}>{t('取消', 'Cancel')}</Btn>
                          </div>
                        ) : (
                          <Btn variant="outline" onClick={() => { setConfirmId(node.nodeId) }}>{t('移除', 'Remove')}</Btn>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  )
}
