// ============================================================================
// UI Utility Functions
// ============================================================================

/**
 * ショートカット querySelector
 */
export function qs<T extends HTMLElement>(selector: string, parent: Document | HTMLElement = document): T {
  const el = parent.querySelector(selector);
  if (!el) throw new Error(`Element not found: ${selector}`);
  return el as T;
}

/**
 * テキスト設定
 */
export function setText(el: HTMLElement | null, text: string) {
  if (el) el.textContent = text;
}

/**
 * 属性設定
 */
export function setAttrs(el: HTMLElement | null, attrs: Record<string, string | number | boolean | null>) {
  if (!el) return;
  Object.entries(attrs).forEach(([k, v]) => {
    if (v === null || v === false) {
      el.removeAttribute(k);
    } else {
      el.setAttribute(k, String(v));
    }
  });
}

/**
 * 要素表示/非表示
 */
export function showEl(el: HTMLElement | null, show: boolean) {
  if (!el) return;
  el.style.display = show ? '' : 'none';
}

/**
 * 画面切替（4固定: title / lobby / game / result）
 */
export function showScreen(screen: 'title' | 'lobby' | 'game' | 'result') {
  document.querySelectorAll<HTMLElement>('.screen').forEach(el => {
    el.style.display = el.id === screen ? '' : 'none';
  });
}

/**
 * メンバーリストを描画
 */
export function renderMemberList(container: HTMLElement, members: { id: string; name: string; seat: number; isHost?: boolean }[], myId: string, hostId: string) {
  container.innerHTML = '';
  members
    .sort((a, b) => a.seat - b.seat)
    .forEach(m => {
      const li = document.createElement('div');
      const star = m.id === hostId ? '★' : '';
      const me = m.id === myId ? '(あなた)' : '';
      li.textContent = `${m.seat}. ${m.name}${star}${me}`;
      container.appendChild(li);
    });
}

/**
 * 通知を表示（10秒、自動フェード、ログには残さない）
 * aria-live="polite"
 */
let noticeTimer: number | null = null;
export function pushTransientNotice(message: string) {
  const el = qs<HTMLElement>('#notice');
  el.textContent = message;
  el.setAttribute('aria-live', 'polite');
  el.style.opacity = '1';
  if (noticeTimer) window.clearTimeout(noticeTimer);
  noticeTimer = window.setTimeout(() => {
    el.style.opacity = '0';
  }, 10000);
}

/**
 * エラーを表示（対象UI直下に1行固定、赤字）
 * aria-live="assertive"
 */
export function setInlineError(target: HTMLElement | null, message: string | null) {
  if (!target) return;
  let errEl = target.nextElementSibling as HTMLElement | null;
  if (!errEl || !errEl.classList.contains('inline-error')) {
    errEl = document.createElement('div');
    errEl.className = 'inline-error';
    errEl.setAttribute('aria-live', 'assertive');
    target.insertAdjacentElement('afterend', errEl);
  }
  if (message) {
    errEl.textContent = message;
    errEl.style.color = 'red';
  } else {
    errEl.textContent = '';
  }
}
