/**
 * studio 페이지(index.html)에 함께 실리는 에이전트 진입점.
 *  - iframe 으로 임베드됐을 때: createHwpAgent + installBridge(cbHwpAgent 창구), "문서 복구" 대화상자 감시
 *  - ?embed=cs 이고 iframe 안이거나, Clipboard Share 가 새 탭으로 열어 window.opener 가 있으면 cbEdit 창구(editBridge.js)를 켠다
 *    (2026-12-16: Chrome 은 다른 출처 iframe 에 WebMCP 를 열지 않아 "수정"을 새 탭으로 연다)
 *    새 탭일 때는 원래 탭이 닫히거나 새로고침되어 저장할 수 없으면 알림 띠(notice.js)에 내려받기를 띄운다
 *  - WebMCP 도구 등록(webmcp.js)은 iframe 여부와 무관하게 최상위 페이지에서도 한다 (기능 감지, 없으면 아무 일도 안 함)
 */
import { createHwpAgent } from './hwpAgent.js'
import { installBridge } from './bridge.js'
import { installEditBridge, isFramed, hasEmbedHost } from './editBridge.js'
import { createStudioHost } from './editHost.js'
import { installWebMcp } from './webmcp.js'
import { showNotice, lostText, noticeText, uiLang } from './notice.js'

let requestSave = null // ?embed=cs 이고 부모(iframe 의 parent 또는 opener)가 있을 때만 생긴다 -> WebMCP 의 save_to_clipboard_share

const framed = isFramed(window)
const embedCs = new URLSearchParams(window.location.search).get('embed') === 'cs'

function downloadCurrent(host) {
  return Promise.resolve().then(async () => {
    const st = host.state()
    const r = await host.export(undefined)
    const base = String(st.name || 'document').replace(/\.[^./\\]+$/, '') || 'document'
    const url = URL.createObjectURL(new Blob([r.bytes], { type: 'application/octet-stream' }))
    const a = document.createElement('a')
    a.href = url
    a.download = `${base}.${r.ext}`
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 10000)
  })
}

if (framed || (embedCs && hasEmbedHost(window))) {
  const agent = createHwpAgent(() => window)
  if (framed) installBridge({ win: window, agent })
  // cbEdit v1: ?embed=cs 로 열렸을 때만 (규약 cs/docs/cbEdit-protocol.md)
  if (embedCs) {
    const host = createStudioHost()
    const lang = uiLang(window.location.search, navigator)
    const t = noticeText(lang)
    requestSave = installEditBridge({
      win: window,
      doc: document,
      host,
      onLost: (reason) => showNotice(document, {
        text: lostText(lang, reason), level: 'error', sticky: true, closeLabel: t.close,
        action: t.download, onAction: () => { downloadCurrent(host).catch(() => {}) },
      }),
      onNotice: (text, level) => showNotice(document, { text, level, closeLabel: t.close }),
    }).requestSave
  }
  const watch = () => { agent.dismissDialogs().catch(() => {}) }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', watch, { once: true })
  else watch()
}

installWebMcp({ doc: document, win: window, requestSave }).catch(() => {})
