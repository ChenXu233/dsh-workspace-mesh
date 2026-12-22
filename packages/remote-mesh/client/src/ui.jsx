import * as React from 'react'
import {
  Button as OfficialButton, Input as OfficialInput, Tag as OfficialTag, Menu as OfficialMenu,
  IconChevronDownOutlineRegular, IconChevronRightOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives'
import { TOPOLOGY_CSS, ensureVendorCss } from './topology.jsx'

/* Official settings recipes: GeneralSection (18/28 h2, 13/22 group title),
 * RemoteConnectionSection (settings-card-* tokens, caution/error color-mix),
 * ModelsSection FoldSection. Only --dsw-alias-* tokens shipped by ui-theme. */
var CSS = [
  '.dwm-page{display:flex;flex-direction:column;width:100%;max-width:720px;min-width:0;box-sizing:border-box;padding:8px 0 24px;gap:28px;color:var(--dsw-alias-label-primary)}',
  '.dwm-group{display:flex;flex-direction:column;gap:10px;min-width:0}',
  '.dwm-headGroup{display:flex;flex-direction:column;gap:8px;min-width:0}',
  '.dwm-h2{margin:0;font-size:18px;line-height:28px;font-weight:500;color:var(--dsw-alias-label-primary)}',
  '.dwm-intro{margin:0;font-size:13px;line-height:20px;color:var(--dsw-alias-label-secondary)}',
  '.dwm-groupHead{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;min-height:28px}',
  '.dwm-h3{margin:0;font-size:13px;line-height:22px;font-weight:500;color:var(--dsw-alias-label-primary)}',
  '.dwm-groupMeta{display:inline-block;font-size:12px;font-weight:400;color:var(--dsw-alias-label-secondary);margin-left:8px}',
  '.dwm-methodTitle{margin:0;font-size:14px;line-height:22px;font-weight:500;color:var(--dsw-alias-label-primary)}',
  '.dwm-cardStack{display:flex;flex-direction:column;gap:12px;min-width:0}',
  '.dwm-card{min-width:0;border:.5px solid var(--dsw-alias-settings-card-stroke);border-radius:var(--dsw-radius-xl);background:var(--dsw-alias-settings-card-fill);padding:16px;display:flex;flex-direction:column;gap:12px}',
  '.dwm-cardFlat{min-width:0;padding:0 16px;border:.5px solid var(--dsw-alias-settings-card-stroke);border-radius:var(--dsw-radius-xl);background:var(--dsw-alias-settings-card-fill)}',
  '.dwm-cardHeader{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;min-width:0}',
  '.dwm-titleWrap{display:flex;align-items:center;flex-wrap:wrap;gap:8px;min-width:0}',
  '.dwm-cardActions{display:flex;justify-content:flex-end;align-items:center;flex-wrap:wrap;gap:8px;margin-left:auto}',
  '.dwm-cardMeta{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);display:flex;flex-wrap:wrap;align-items:center;gap:6px;min-width:0}',
  '.dwm-row{display:flex;align-items:center;justify-content:space-between;gap:20px;padding:14px 0;border-bottom:.5px solid var(--dsw-alias-border-l2)}',
  '.dwm-row:last-child{border-bottom:0}',
  '.dwm-rowText{flex:1;min-width:0;display:flex;flex-direction:column;gap:4px}',
  '.dwm-rowTitle{font-size:14px;font-weight:400;line-height:22px;color:var(--dsw-alias-label-primary)}',
  '.dwm-rowDesc{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}',
  '.dwm-unit{display:inline-flex;align-items:center;gap:6px;flex:none}',
  '.dwm-num.dwm-num{width:92px}',
  '.dwm-inputFull.dwm-inputFull{width:100%;box-sizing:border-box}',
  '.dwm-grow{flex:1;min-width:0}',
  '.dwm-label{font-size:13px;font-weight:500;line-height:20px;color:var(--dsw-alias-label-primary)}',
  '.dwm-field{display:flex;flex-direction:column;gap:6px;min-width:0}',
  '.dwm-hint{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}',
  '.dwm-hint[data-tone=ok]{color:var(--dsw-alias-state-success-primary)}',
  '.dwm-hint[data-tone=err]{color:var(--dsw-alias-state-error-primary)}',
  '.dwm-hint[data-tone=warn]{color:var(--dsw-alias-label-primary)}',
  '.dwm-status{margin:0;font-size:13px;line-height:20px;color:var(--dsw-alias-label-secondary)}',
  '.dwm-status[data-tone=ok]{color:var(--dsw-alias-state-success-primary)}',
  '.dwm-status[data-tone=err]{color:var(--dsw-alias-state-error-primary)}',
  '.dwm-caution{display:flex;align-items:flex-start;gap:8px;padding:12px;border:.5px solid color-mix(in srgb,var(--dsw-alias-state-warn-primary) 40%,transparent);border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-state-warn-tertiary)}',
  '.dwm-cautionIcon{display:inline-flex;flex:none;margin-top:2px;color:var(--dsw-alias-state-warn-primary)}',
  '.dwm-cautionBody{display:flex;flex-direction:column;gap:6px;min-width:0;flex:1}',
  '.dwm-cautionTitle{margin:0;font-size:13px;line-height:20px;font-weight:500;color:var(--dsw-alias-label-primary)}',
  '.dwm-cautionText{margin:0;font-size:13px;line-height:20px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}',
  '.dwm-errorBox{display:flex;flex-direction:column;gap:10px;padding:12px;border-radius:var(--dsw-radius-md);background:color-mix(in srgb,var(--dsw-alias-state-error-primary) 10%,transparent)}',
  '.dwm-errorHead{display:flex;align-items:flex-start;gap:8px;font-size:13px;line-height:20px;color:var(--dsw-alias-state-error-primary);font-weight:500}',
  '.dwm-errorDetail{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}',
  '.dwm-previewBox{display:flex;flex-direction:column;gap:10px;padding:12px;border:.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-bg-module-platform)}',
  '.dwm-permList{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}',
  '.dwm-permItem{display:flex;align-items:flex-start;gap:6px}',
  '.dwm-permIcon{display:inline-flex;flex:none;margin-top:2px;color:var(--dsw-alias-state-success-primary)}',
  '.dwm-linkRow{display:flex;align-items:center;gap:8px;min-width:0}',
  '.dwm-linkInput{flex:1;min-width:0;height:32px;box-sizing:border-box;padding:0 10px;border:.5px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-layer-1);font-family:var(--ds-font-family-code,ui-monospace,monospace);font-size:12px;color:var(--dsw-alias-label-primary)}',
  '.dwm-linkInput:focus{border-color:var(--dsw-alias-state-business-primary);outline:none}',
  '.dwm-textarea{width:100%;box-sizing:border-box;padding:8px 10px;border:.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;line-height:20px;resize:vertical;min-height:76px}',
  '.dwm-textarea:focus{border-color:var(--dsw-alias-state-business-primary);outline:none}',
  '.dwm-select{display:flex;align-items:center;gap:10px;min-height:36px;box-sizing:border-box;padding:0 12px 0 14px;border:0;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-label-primary);font:inherit;font-size:14px;line-height:22px;cursor:pointer;text-align:left;max-width:100%}',
  '.dwm-select:hover{background:var(--dsw-alias-interactive-bg-hover)}',
  '.dwm-select:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:1px}',
  '.dwm-selectText{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
  '.dwm-selectChevron{flex:none}',
  '.dwm-actions{display:flex;flex:none;align-items:center;gap:8px;flex-wrap:wrap}',
  '.dwm-stack{display:flex;flex-direction:column;gap:14px;min-width:0}',
  '.dwm-tableWrap{max-width:100%;overflow-x:auto;border:.5px solid var(--dsw-alias-settings-card-stroke);border-radius:var(--dsw-radius-lg);background:var(--dsw-alias-settings-card-fill)}',
  '.dwm-table{width:100%;border-collapse:collapse;font-size:13px;color:var(--dsw-alias-label-primary)}',
  '.dwm-table th{padding:10px;font-size:12px;font-weight:500;text-align:left;color:var(--dsw-alias-label-secondary);border-bottom:.5px solid var(--dsw-alias-border-l2);white-space:nowrap}',
  '.dwm-table td{padding:10px;vertical-align:top;border-bottom:.5px solid var(--dsw-alias-border-l2);overflow-wrap:anywhere}',
  '.dwm-table tr:last-child td{border-bottom:0}',
  '.dwm-mono{font-family:var(--ds-font-family-code,ui-monospace,monospace);font-size:12px}',
  '.dwm-monoSub{font-size:11px;color:var(--dsw-alias-label-secondary);margin-left:6px}',
  '.dwm-taskErr{font-size:12px;line-height:18px;color:var(--dsw-alias-state-error-primary);margin-top:4px;overflow-wrap:anywhere}',
  '.dwm-empty{margin:0;font-size:13px;line-height:20px;color:var(--dsw-alias-label-secondary)}',
  '.dwm-fold{display:flex;flex-direction:column;gap:12px;padding-top:12px;border-top:.5px solid var(--dsw-alias-border-l2)}',
  '.dwm-foldHead{display:flex;flex-wrap:wrap;align-items:center;gap:4px 8px;min-height:28px}',
  '.dwm-foldToggle{display:inline-flex;align-items:center;gap:4px;margin-left:-4px;padding:2px 4px;border:none;border-radius:var(--dsw-radius-sm);background:transparent;font:inherit;font-size:13px;line-height:20px;font-weight:500;color:var(--dsw-alias-label-primary);cursor:pointer}',
  '.dwm-foldToggle:hover{background:var(--dsw-alias-interactive-bg-hover)}',
  '.dwm-foldMeta{font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary)}',
  '.dwm-foldBody{display:flex;flex-direction:column;gap:12px}',
  '.dwm-foldBody[hidden]{display:none}',
  '.dwm-candRow{display:flex;flex-wrap:wrap;gap:6px}',
  '.dwm-footer{display:flex;align-items:center;gap:12px;flex-wrap:wrap;font-size:12px;line-height:18px;color:var(--dsw-alias-label-secondary);padding-top:8px;border-top:.5px solid var(--dsw-alias-border-l2)}',
  '.dwm-pairModal.dwm-pairModal{width:min(600px,calc(100vw - 32px))}',
  '.dwm-linkConfirmModal.dwm-linkConfirmModal{width:min(520px,calc(100vw - 32px))}',
].join('') + TOPOLOGY_CSS

export function ensureAppCss() {
  ensureVendorCss()
  if (typeof document === 'undefined') return
  var tag = document.querySelector("style[data-plugin-css='dsh-workspace-mesh/config']")
  if (tag === null) {
    tag = document.createElement('style')
    tag.dataset.plugin = 'dsh-workspace-mesh'
    tag.dataset.pluginCss = 'dsh-workspace-mesh/config'
    document.head.appendChild(tag)
  }
  if (tag.textContent !== CSS) tag.textContent = CSS
}

/* One shared MutationObserver for document lang changes */
var langListeners = new Set()
var langObserver = null
function getLangSnapshot() {
  if (typeof document !== 'undefined' && document.documentElement) {
    var attr = document.documentElement.getAttribute('lang')
    if (attr) return attr
  }
  if (typeof navigator !== 'undefined' && navigator.language) return navigator.language
  return 'zh-CN'
}
function subscribeLang(listener) {
  langListeners.add(listener)
  if (langObserver === null && typeof MutationObserver !== 'undefined' && typeof document !== 'undefined') {
    langObserver = new MutationObserver(function () {
      for (var fn of [...langListeners]) fn()
    })
    if (document.documentElement) langObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] })
  }
  return function () {
    langListeners.delete(listener)
    if (langListeners.size === 0 && langObserver !== null) {
      langObserver.disconnect()
      langObserver = null
    }
  }
}
function getServerLang() { return 'zh-CN' }

export function translateNow(zh, en) {
  return /^zh/i.test(getLangSnapshot()) ? zh : en
}

export function useT() {
  var lang = React.useSyncExternalStore(subscribeLang, getLangSnapshot, getServerLang)
  var isZh = /^zh/i.test(lang)
  return React.useCallback(function (zh, en) { return isZh ? zh : en }, [isZh])
}

export function pad(value) { return value < 10 ? '0' + value : String(value) }
export function fmtClock(ms) {
  var date = new Date(ms)
  return pad(date.getHours()) + ':' + pad(date.getMinutes()) + ':' + pad(date.getSeconds())
}
export function fmtAgo(ms, now, t) {
  if (!ms) return '—'
  var diff = Math.max(0, now - ms)
  if (diff < 60000) return t(Math.floor(diff / 1000) + ' 秒前', Math.floor(diff / 1000) + 's ago')
  if (diff < 3600000) return t(Math.floor(diff / 60000) + ' 分钟前', Math.floor(diff / 60000) + 'm ago')
  if (diff < 86400000) return t(Math.floor(diff / 3600000) + ' 小时前', Math.floor(diff / 3600000) + 'h ago')
  return t(Math.floor(diff / 86400000) + ' 天前', Math.floor(diff / 86400000) + 'd ago')
}
export function taskTone(state) {
  if (state === 'done') return 'success'
  if (state === 'failed' || state === 'expired') return 'danger'
  if (state === 'running' || state === 'dispatched') return 'warning'
  return 'neutral'
}
export function stateText(state, t) {
  if (state === 'queued') return t('排队中', 'Queued')
  if (state === 'dispatched') return t('已派发', 'Dispatched')
  if (state === 'running') return t('运行中', 'Running')
  if (state === 'done') return t('已完成', 'Done')
  if (state === 'failed') return t('失败', 'Failed')
  if (state === 'expired') return t('已超时', 'Expired')
  return String(state || '—')
}
export function sourceText(source, t) {
  if (source === 'assignment') return t('归属配置', 'Assignment')
  if (source === 'transport') return t('传输回执', 'Transport receipt')
  return t('配置与回执', 'Config and receipt')
}
export function peerStatusOf(peer) {
  if (peer.status === 'online' || peer.status === 'offline' || peer.status === 'unknown') return peer.status
  return peer.online === true ? 'online' : 'unknown'
}
export function StatusTag({ status, t }) {
  var s = status === 'online' || status === 'offline' || status === 'unknown' ? status : 'unknown'
  var tone = s === 'online' ? 'success' : s === 'offline' ? 'danger' : 'neutral'
  var label = s === 'online' ? t('在线', 'Online') : s === 'offline' ? t('离线', 'Offline') : t('未知', 'Unknown')
  return <OfficialTag tone={tone}>{label}</OfficialTag>
}

export function Btn(props) {
  var { variant, size, icon, disabled, onClick, children, ...rest } = props
  return (
    <OfficialButton
      variant={variant || 'outline'}
      size={size || 'sm'}
      icon={icon}
      disabled={disabled === true}
      onClick={onClick}
      {...rest}
    >
      {children}
    </OfficialButton>
  )
}

export function TextInput(props) {
  return (
    <OfficialInput
      id={props.id}
      className={props.className || (props.full === false ? undefined : 'dwm-inputFull')}
      type={props.type || 'text'}
      min={props.min}
      step={props.step}
      value={props.value}
      placeholder={props.placeholder}
      readOnly={props.readOnly === true}
      disabled={props.disabled === true}
      aria-label={props.ariaLabel}
      onChange={props.onChange}
      onFocus={props.onFocus}
    />
  )
}

export function SelectField(props) {
  var [open, setOpen] = React.useState(false)
  var shown = props.label
  for (var i = 0; i < props.options.length; i += 1) {
    if (props.options[i].value === props.value && props.options[i].label) shown = props.options[i].label
  }
  return (
    <OfficialMenu
      open={open}
      onClose={() => { setOpen(false) }}
      items={props.options.map(function (option) { return { id: option.value, label: option.label } })}
      selectedId={props.value}
      onSelect={function (id) { props.onChange(id); setOpen(false) }}
      align="start"
      portal
      anchor={
        <button type="button" className="dwm-select" aria-haspopup="menu" aria-expanded={open} aria-label={props.ariaLabel} onClick={() => { setOpen(!open) }}>
          <span className="dwm-selectText">{shown}</span>
          <IconChevronDownOutlineRegular size={14} className="dwm-selectChevron" />
        </button>
      }
    />
  )
}

export function FoldSection(props) {
  var open = props.open === true
  return (
    <section className="dwm-fold" aria-label={props.title}>
      <div className="dwm-foldHead">
        <button type="button" className="dwm-foldToggle" aria-expanded={open} onClick={() => { props.onToggle(!open) }}>
          <span>{props.title}</span>
          {open ? <IconChevronDownOutlineRegular size={14} /> : <IconChevronRightOutlineRegular size={14} />}
        </button>
        {props.meta ? <span className="dwm-foldMeta">{props.meta}</span> : null}
        {props.actions ? <span style={{ marginLeft: 'auto' }}>{props.actions}</span> : null}
      </div>
      <div className="dwm-foldBody" hidden={!open}>
        {props.lazy && !open ? null : props.children}
      </div>
    </section>
  )
}

export function addressSourceText(source, t) {
  if (source === 'config') return t('配置中的 publicUrl', 'publicUrl from config')
  if (source === 'env') return t('环境变量 DSH_PUBLIC_URL', 'DSH_PUBLIC_URL environment variable')
  if (source === 'request') return t('当前页面访问地址', 'Current page origin')
  if (source === 'lan') return t('本机网卡地址', 'LAN interface address')
  if (source === 'custom') return t('手动填写的地址', 'Custom address')
  return t('推荐地址', 'Suggested address')
}

export async function copyText(text) {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch (e) { /* fall through to textarea copy */ }
  try {
    if (typeof document === 'undefined') return false
    var ta = document.createElement('textarea')
    ta.value = text
    ta.setAttribute('readonly', '')
    ta.style.position = 'fixed'
    ta.style.left = '-9999px'
    document.body.appendChild(ta)
    ta.select()
    var ok = document.execCommand('copy')
    document.body.removeChild(ta)
    return ok === true
  } catch (e2) {
    return false
  }
}
