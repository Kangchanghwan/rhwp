/**
 * 휴대폰 텍스트 모드. 주소에 `device=phone` 이 있을 때만 켜진다(`?embed=cs` 여부와 무관).
 * 없으면 이 파일의 어떤 코드도 실행되지 않는다.
 *
 * 켜지면 사람이 쓰는 화면(UI)만 글 입력·고치기 전용으로 좁힌다.
 *  - 메뉴줄·아이콘 도구줄·서식줄·눈금자·사이드 패널을 숨기고, 상태줄은 쪽 표시만 남긴다.
 *  - 명령은 허용 목록(PHONE_ALLOWED_COMMAND_IDS)에 없는 것을 레지스트리에서 뺀다. 메뉴·단축키·컨텍스트 메뉴·
 *    명령 팔레트·자동화 실행이 모두 레지스트리를 거치므로 한 곳에서 막힌다(미등록 명령 실행은 아무 일도 하지 않고 false).
 *  - 붙여넣기는 서식 없는 글자만 넣고, 파일·그림 끌어 놓기는 무시한다.
 *  - 그림·표 같은 개체가 선택되면 바로 풀어서 이동·크기 조절·삭제 길을 닫는다. 더블클릭(머리말 편집, 수식·차트 대화상자 등)은 막는다.
 * 막지 않는 것: 저장 경로(embed saveRequest, `cs.exportDocument`)와 WebMCP·hwpAgent 함수 도구. 이들은 레지스트리를 거치지 않는다.
 *
 * main.ts 에는 호출 두 줄만 둔다: `csPhoneLockRegistry(registry)`, `installCsPhoneTextMode({ eventBus })`.
 */

/** 허용 명령. 그 밖의 명령은 모두 막는다 (허용 목록 방식). */
export const PHONE_ALLOWED_COMMAND_IDS: readonly string[] = [
  'edit:undo',
  'edit:redo',
  'edit:cut',
  'edit:copy',
  'edit:paste',
  'edit:delete', // 선택 지우기(Ctrl+E). 개체 선택은 바로 풀리므로 글자만 지운다
  'edit:select-all',
  'file:save', // ?embed=cs 에서는 saveRequest 로 바뀐다(csEmbedFileCommands). 대화상자를 열지 않는다
];

const ALLOWED = new Set(PHONE_ALLOWED_COMMAND_IDS);

export function isPhoneTextMode(search: string): boolean {
  return new URLSearchParams(search).get('device') === 'phone';
}

export function isPhoneAllowedCommand(id: string): boolean {
  return ALLOWED.has(id);
}

/** 허용 목록에 없는 정의를 거른다 */
export function filterPhoneCommands<T extends { id: string }>(cmds: readonly T[]): T[] {
  return cmds.filter((c) => ALLOWED.has(c.id));
}

interface RegistryLike {
  register(def: { id: string }): void;
  getAllIds(): string[];
  unregister(id: string): void;
}

/**
 * 레지스트리에서 허용 목록 밖의 명령을 빼고, 이후 등록(플러그인 등)도 허용 목록만 받게 한다.
 * 모든 registerAll 이 끝난 뒤 한 번 부른다. 되돌리는 함수를 돌려준다(시험용).
 */
export function csPhoneLockRegistry(registry: RegistryLike): () => void {
  for (const id of registry.getAllIds()) if (!ALLOWED.has(id)) registry.unregister(id);
  const original = registry.register.bind(registry);
  registry.register = (def: { id: string }) => { if (ALLOWED.has(def.id)) original(def); };
  return () => { registry.register = original; };
}

/** 붙여넣기 데이터가 글자 말고 다른 것(html·rtf·그림 파일 등)을 담고 있어 글자만으로 다시 만들어야 하는지 */
export function needsPlainTextRewrite(types: readonly string[]): boolean {
  return types.some((t) => t !== 'text/plain');
}

/** 숨길 화면 요소. 문서 영역이 화면을 채운다. */
export const PHONE_TEXT_MODE_CSS = `
#studio-header, #menu-bar, #icon-toolbar, #style-bar,
#ruler-corner, #h-ruler, #v-ruler, #side-panel-host { display: none !important; }
#editor-area { grid-template-columns: minmax(0, 1fr) !important; grid-template-rows: minmax(0, 1fr) !important; }
#scroll-container { grid-column: 1 !important; grid-row: 1 !important; }
#status-bar > :not(#sb-page) { display: none !important; }
#status-bar { justify-content: center; }
#cs-ai-handoff { display: none !important; }
`;

interface Bus {
  on(event: string, handler: (...args: any[]) => void): () => void;
}

const INPUT_LABEL = '문서 편집 입력';

export function installCsPhoneTextMode(deps: { eventBus: Bus }): void {
  document.documentElement.classList.add('cs-phone-text');
  const style = document.createElement('style');
  style.id = 'cs-phone-text-style';
  style.textContent = PHONE_TEXT_MODE_CSS;
  document.head.appendChild(style);

  const inputEl = (): HTMLElement | null => document.querySelector(`[aria-label="${INPUT_LABEL}"]`);

  // 개체(그림·도형·표) 선택은 바로 푼다: 방향키 이동·크기 조절·Delete 삭제로 가는 길을 닫는다.
  const dropObjectSelection = () => {
    queueMicrotask(() => {
      inputEl()?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
  };
  deps.eventBus.on('picture-object-selection-changed', (sel: boolean) => { if (sel) dropObjectSelection(); });
  deps.eventBus.on('table-object-selection-changed', (sel: boolean) => { if (sel) dropObjectSelection(); });

  // 더블클릭: 머리말/꼬리말 편집 진입, 수식·차트·그림 지정 등 대화상자를 여는 길이다
  const container = document.getElementById('scroll-container');
  container?.addEventListener('dblclick', (e) => { e.preventDefault(); e.stopImmediatePropagation(); }, true);

  // 파일·그림 끌어 놓기는 무시 (브라우저가 파일을 열어 버리지 않게 기본 동작도 막는다)
  const ignoreDrop = (e: Event) => { e.preventDefault(); e.stopPropagation(); };
  container?.addEventListener('drop', ignoreDrop, true);

  // 서식 없는 붙여넣기
  let rewriting = false;
  document.addEventListener('paste', (e: ClipboardEvent) => {
    if (rewriting) return;
    const target = e.target as HTMLElement | null;
    if (!target || target.getAttribute?.('aria-label') !== INPUT_LABEL) return;
    const cd = e.clipboardData;
    if (!cd || !needsPlainTextRewrite(Array.from(cd.types ?? []))) return;
    e.stopImmediatePropagation();
    e.preventDefault();
    const text = cd.getData('text/plain');
    if (!text) return;
    const dt = new DataTransfer();
    dt.setData('text/plain', text);
    rewriting = true;
    try {
      target.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    } finally {
      rewriting = false;
    }
  }, true);

  // 컨텍스트 메뉴: 허용 항목만 남는다(미등록 명령은 그려지지 않는다). 남은 구분선만 정리한다.
  new MutationObserver(() => {
    const menu = document.querySelector('.context-menu');
    if (!menu) return;
    menu.querySelectorAll('.md-sep').forEach((sep) => {
      const prev = sep.previousElementSibling;
      if (!prev || prev.classList.contains('md-sep')) sep.remove();
    });
    const last = menu.lastElementChild;
    if (last?.classList.contains('md-sep')) last.remove();
  }).observe(document.body, { childList: true });
}
