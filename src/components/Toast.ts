let host: HTMLDivElement | null = null;
let seq = 0;

type ToastKind = 'info' | 'success' | 'error';

function ensureHost(): HTMLDivElement {
  if (host && host.isConnected) return host;
  const el = document.createElement('div');
  el.className = 'toast-host';
  document.body.appendChild(el);
  host = el;
  return el;
}

/** 轻提示：无需在 React 树中挂载，直接命令式调用 */
export function toast(message: string, kind: ToastKind = 'info'): void {
  const text = String(message ?? '').trim();
  if (!text) return;
  const parent = ensureHost();
  seq += 1;
  const item = document.createElement('div');
  item.className = 'toast toast-' + kind;
  item.setAttribute('role', 'status');
  item.dataset.toastId = String(seq);
  item.textContent = text;
  parent.appendChild(item);

  requestAnimationFrame(() => {
    item.classList.add('toast-in');
  });
  window.setTimeout(() => {
    item.classList.remove('toast-in');
    item.classList.add('toast-out');
    window.setTimeout(() => item.remove(), 220);
  }, 2100);
}

export type { ToastKind };
