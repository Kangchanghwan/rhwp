import { describe, it, expect } from 'vitest';
import {
  isPhoneTextMode, isPhoneAllowedCommand, filterPhoneCommands, csPhoneLockRegistry,
  needsPlainTextRewrite, PHONE_ALLOWED_COMMAND_IDS, PHONE_TEXT_MODE_CSS,
} from './phone-text-mode';

class FakeRegistry {
  map = new Map<string, { id: string }>();
  register(def: { id: string }) { this.map.set(def.id, def); }
  getAllIds() { return [...this.map.keys()]; }
  unregister(id: string) { this.map.delete(id); }
}

describe('휴대폰 텍스트 모드 켜짐 판정', () => {
  it('device=phone 일 때만 켜진다 (embed 여부와 무관)', () => {
    expect(isPhoneTextMode('?device=phone')).toBe(true);
    expect(isPhoneTextMode('?embed=cs&device=phone')).toBe(true);
    expect(isPhoneTextMode('?device=phone&theme=dark')).toBe(true);
    expect(isPhoneTextMode('')).toBe(false);
    expect(isPhoneTextMode('?embed=cs')).toBe(false);
    expect(isPhoneTextMode('?device=desktop')).toBe(false);
    expect(isPhoneTextMode('?device=phones')).toBe(false);
  });
});

describe('허용 목록', () => {
  it('글자 편집 명령만 허용한다', () => {
    for (const id of ['edit:undo', 'edit:redo', 'edit:cut', 'edit:copy', 'edit:paste', 'edit:select-all', 'edit:delete']) {
      expect(isPhoneAllowedCommand(id)).toBe(true);
    }
  });
  it('서식·스타일·삽입·표·쪽·대화상자 명령은 막는다', () => {
    for (const id of [
      'format:bold', 'format:italic', 'format:underline', 'format:char-shape', 'format:para-shape', 'format:style-dialog',
      'format:align-center', 'format:font-size-increase', 'insert:table', 'insert:picture', 'insert:shape', 'insert:field',
      'insert:symbols', 'insert:bookmark', 'table:insert-row-col', 'table:delete-row-col', 'table:block-sum',
      'page:break', 'page:setup', 'file:page-setup', 'file:open', 'file:new-doc', 'file:save-as', 'file:print',
      'edit:find', 'edit:find-replace', 'edit:goto', 'edit:format-copy', 'edit:format-paste', 'edit:compare-documents',
      'field:edit', 'field:remove', 'view:zoom-in', 'tool:options',
    ]) {
      expect(isPhoneAllowedCommand(id), id).toBe(false);
    }
  });
  it('허용 목록 항목은 모두 edit: 또는 file:save 뿐이다', () => {
    for (const id of PHONE_ALLOWED_COMMAND_IDS) expect(id === 'file:save' || id.startsWith('edit:'), id).toBe(true);
  });
  it('filterPhoneCommands 는 정의 목록에서 허용 항목만 남긴다', () => {
    const out = filterPhoneCommands([{ id: 'edit:undo' }, { id: 'format:bold' }, { id: 'edit:paste' }]);
    expect(out.map((c) => c.id)).toEqual(['edit:undo', 'edit:paste']);
  });
});

describe('레지스트리 잠금', () => {
  it('허용 밖 명령을 빼고, 나중에 등록해도 받지 않는다', () => {
    const r = new FakeRegistry();
    for (const id of ['edit:undo', 'format:bold', 'insert:table', 'edit:copy', 'table:merge-cells']) r.register({ id });
    csPhoneLockRegistry(r);
    expect(r.getAllIds().sort()).toEqual(['edit:copy', 'edit:undo']);
    r.register({ id: 'format:bold' });
    r.register({ id: 'edit:redo' });
    expect(r.getAllIds().sort()).toEqual(['edit:copy', 'edit:redo', 'edit:undo']);
  });
  it('되돌리면 다시 등록을 받는다', () => {
    const r = new FakeRegistry();
    const undo = csPhoneLockRegistry(r);
    undo();
    r.register({ id: 'format:bold' });
    expect(r.getAllIds()).toEqual(['format:bold']);
  });
});

describe('붙여넣기', () => {
  it('글자 말고 다른 종류가 있으면 글자만으로 다시 만든다', () => {
    expect(needsPlainTextRewrite(['text/plain'])).toBe(false);
    expect(needsPlainTextRewrite(['text/plain', 'text/html'])).toBe(true);
    expect(needsPlainTextRewrite(['text/html', 'text/plain', 'text/rtf'])).toBe(true);
    expect(needsPlainTextRewrite(['Files'])).toBe(true);
  });
});

describe('숨김 CSS', () => {
  it('메뉴줄·도구줄·서식줄·눈금자·사이드 패널을 숨긴다', () => {
    for (const sel of ['#menu-bar', '#icon-toolbar', '#style-bar', '#h-ruler', '#v-ruler', '#side-panel-host']) {
      expect(PHONE_TEXT_MODE_CSS).toContain(sel);
    }
  });
});
