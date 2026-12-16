/**
 * studio 페이지(index.html)에 함께 실리는 에이전트 진입점. iframe 으로 임베드됐을 때만 켠다.
 *  - createHwpAgent(() => window): 같은 출처라 facade·hwpctrl·대화상자 DOM 을 직접 쓴다
 *  - installBridge: 부모의 postMessage 요청을 받아 위 함수를 부른다
 *  - ?embed=cs 이면 cbEdit 창구(editBridge.js)도 켠다
 *  - "문서 복구" 대화상자 감시를 켠다 (부팅 때 떠도 바로 "나중에")
 *  - WebMCP 도구 등록(webmcp.js)은 iframe 여부와 무관하게 최상위 페이지에서도 한다 (기능 감지, 없으면 아무 일도 안 함)
 */
import { createHwpAgent } from './hwpAgent.js'
import { installBridge } from './bridge.js'
import { installEditBridge } from './editBridge.js'
import { createStudioHost } from './editHost.js'
import { installWebMcp } from './webmcp.js'

let requestSave = null // ?embed=cs 일 때만 생긴다 -> WebMCP 의 save_to_clipboard_share

if (window.parent && window.parent !== window) {
  const agent = createHwpAgent(() => window)
  installBridge({ win: window, agent })
  // cbEdit v1: ?embed=cs 로 열렸을 때만 (규약 cs/docs/cbEdit-protocol.md)
  if (new URLSearchParams(window.location.search).get('embed') === 'cs') requestSave = installEditBridge({ win: window, doc: document, host: createStudioHost() }).requestSave
  const watch = () => { agent.dismissDialogs().catch(() => {}) }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', watch, { once: true })
  else watch()
}

installWebMcp({ doc: document, win: window, requestSave }).catch(() => {})
