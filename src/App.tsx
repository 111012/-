import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { App as CapacitorApp } from '@capacitor/app';
import { useApp } from './store';
import { CanvasView } from './canvas/CanvasView';
import { ConversationListPage } from './pages/ConversationListPage';
import { SettingsPage } from './pages/SettingsPage';
import { ChatDrawer } from './components/ChatDrawer';
import { keepScreenOn, setTheme } from './native';
import type { ThemeMode } from './types';

type View = 'list' | 'canvas' | 'settings';

function effectiveDark(theme: ThemeMode): boolean {
  if (theme === 'dark') return true;
  if (theme === 'light') return false;
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

export default function App() {
  const ready = useApp((s) => s.ready);
  const init = useApp((s) => s.init);
  const settings = useApp((s) => s.settings);
  const current = useApp((s) => s.current);
  const openConversation = useApp((s) => s.openConversation);
  const closeConversation = useApp((s) => s.closeConversation);

  const [view, setView] = useState<View>('list');
  const [drawer, setDrawer] = useState<{ open: boolean; nodeId: string | null }>({
    open: false,
    nodeId: null,
  });
  const [toast, setToast] = useState('');
  const toastTimer = useRef<number | null>(null);

  const viewRef = useRef(view);
  const drawerRef = useRef(drawer);
  const backArmedRef = useRef(0);
  viewRef.current = view;
  drawerRef.current = drawer;

  const showToast = useCallback((text: string) => {
    setToast(text);
    if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => {
      toastTimer.current = null;
      setToast('');
    }, 1800);
  }, []);

  useEffect(() => {
    void init();
  }, [init]);

  // 主题：文档属性 + 原生状态栏/导航栏
  useEffect(() => {
    const dark = effectiveDark(settings.theme);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    window.document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', dark ? '#0d1117' : '#f5f7fa');
    void setTheme(dark);
  }, [settings.theme]);

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    if (settings.theme !== 'system') return;
    const onChange = () => {
      const dark = media.matches;
      document.documentElement.dataset.theme = dark ? 'dark' : 'light';
      void setTheme(dark);
    };
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, [settings.theme]);

  useEffect(() => {
    void keepScreenOn(true);
    return () => {
      void keepScreenOn(false);
    };
  }, []);

  const goList = useCallback(() => {
    closeConversation();
    setView('list');
    void useApp.getState().init();
  }, [closeConversation]);

  // 安卓返回键：抽屉优先关闭；画布内需连按两次才回列表（避免边缘手势误退出画布）
  useEffect(() => {
    let remove: (() => void) | undefined;
    void CapacitorApp.addListener('backButton', () => {
      if (drawerRef.current.open) {
        setDrawer((d) => ({ ...d, open: false }));
        return;
      }
      const v = viewRef.current;
      if (v === 'settings') {
        setView('list');
        return;
      }
      if (v === 'canvas') {
        const now = Date.now();
        if (now - backArmedRef.current < 2000) {
          backArmedRef.current = 0;
          goList();
          return;
        }
        backArmedRef.current = now;
        showToast('再按一次返回对话列表');
        return;
      }
      void CapacitorApp.exitApp();
    }).then((listener) => {
      remove = () => {
        void listener.remove();
      };
    });
    return () => remove?.();
  }, [goList, showToast]);

  const content = useMemo(() => {
    if (!ready) {
      return (
        <div className="app-loading">
          <span>正在载入…</span>
        </div>
      );
    }

    if (view === 'settings') {
      return <SettingsPage onBack={() => setView('list')} />;
    }

    if (view === 'canvas' && current) {
      return (
        <CanvasView
          onOpenNode={(nodeId) => setDrawer({ open: true, nodeId })}
          onBack={goList}
        />
      );
    }

    return (
      <ConversationListPage
        onOpenConversation={async (id: string) => {
          await openConversation(id);
          setView('canvas');
        }}
        onOpenSettings={() => setView('settings')}
      />
    );
  }, [ready, view, current, openConversation, goList]);

  return (
    <div className="app">
      {content}
      {drawer.open && (
        <ChatDrawer
          nodeId={drawer.nodeId}
          onClose={() => setDrawer((d) => ({ ...d, open: false }))}
          onOpenNode={(nodeId: string | null) => setDrawer({ open: true, nodeId })}
        />
      )}
      {toast && <div className="app-toast">{toast}</div>}
    </div>
  );
}
