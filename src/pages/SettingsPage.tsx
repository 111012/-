import { useCallback, useEffect, useRef, useState } from 'react';
import { useApp } from '../store';
import { db } from '../db';
import { setTheme } from '../native';
import type { InheritMode, ThemeMode } from '../types';
import { ConfirmDialog } from '../components/Dialog';
import { INHERIT_MODES } from '../components/inheritModes';
import { errorMessage } from '../components/format';
import { toast } from '../components/Toast';
import { exportAllJSON, exportAllMarkdown } from '../export';
import {
  IconAlert,
  IconCheck,
  IconChevronLeft,
  IconDatabase,
  IconDownload,
  IconEye,
  IconEyeOff,
  IconKey,
  IconMonitor,
  IconMoon,
  IconSun,
  IconTrash,
  IconWifi,
} from '../components/icons';
import '../components/components.css';
import './pages.css';

export interface SettingsPageProps {
  onBack: () => void;
}

const APP_VERSION = '0.1.0';

interface ModelOption {
  value: string;
  label: string;
  desc: string;
}

const MODELS: ModelOption[] = [
  { value: 'deepseek-chat', label: 'deepseek-chat', desc: '通用对话模型，推理更稳，适合长对话与代码。' },
  { value: 'deepseek-flash', label: 'deepseek-flash', desc: '轻量快速模型，响应更快、成本更低。' },
];

interface ThemeOption {
  value: ThemeMode;
  label: string;
  icon: 'sun' | 'moon' | 'monitor';
}

const THEMES: ThemeOption[] = [
  { value: 'dark', label: '深色', icon: 'moon' },
  { value: 'light', label: '浅色', icon: 'sun' },
  { value: 'system', label: '跟随系统', icon: 'monitor' },
];

type TestStatus = 'idle' | 'testing' | 'success' | 'error';

interface TestState {
  status: TestStatus;
  message: string;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let index = 0;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index += 1;
  }
  return (index === 0 ? String(Math.round(value)) : value.toFixed(1)) + ' ' + units[index];
}

function parseApiError(text: string): string {
  const raw = text.trim();
  if (!raw) return '无响应内容';
  try {
    const data: unknown = JSON.parse(raw);
    if (data && typeof data === 'object') {
      const record = data as Record<string, unknown>;
      const error = record.error;
      if (error && typeof error === 'object') {
        const message = (error as Record<string, unknown>).message;
        if (typeof message === 'string' && message) return message;
      }
      if (typeof record.message === 'string' && record.message) return record.message;
    }
  } catch {
    /* 非 JSON，直接截断展示 */
  }
  return raw.length > 160 ? raw.slice(0, 160) + '…' : raw;
}

function ThemeIcon({ icon }: { icon: ThemeOption['icon'] }) {
  if (icon === 'sun') return <IconSun size={18} />;
  if (icon === 'moon') return <IconMoon size={18} />;
  return <IconMonitor size={18} />;
}

/** 设置页 */
export function SettingsPage({ onBack }: SettingsPageProps) {
  const settings = useApp((s) => s.settings);
  const updateSettings = useApp((s) => s.updateSettings);

  const [apiKeyDraft, setApiKeyDraft] = useState(settings.apiKey);
  const [apiKeyVisible, setApiKeyVisible] = useState(false);
  const [baseUrlDraft, setBaseUrlDraft] = useState(settings.baseUrl);
  const [test, setTest] = useState<TestState>({ status: 'idle', message: '' });
  const [storageText, setStorageText] = useState('');
  const [exporting, setExporting] = useState(false);
  const [clearOpen, setClearOpen] = useState(false);

  const saveTimer = useRef<number | null>(null);

  // API Key 输入防抖保存
  useEffect(() => {
    if (apiKeyDraft === settings.apiKey) return;
    if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      saveTimer.current = null;
      void updateSettings({ apiKey: apiKeyDraft.trim() });
    }, 400);
    return () => {
      if (saveTimer.current !== null) {
        window.clearTimeout(saveTimer.current);
        saveTimer.current = null;
      }
    };
  }, [apiKeyDraft, settings.apiKey, updateSettings]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        if (!navigator.storage || typeof navigator.storage.estimate !== 'function') return;
        const estimate = await navigator.storage.estimate();
        if (!cancelled && typeof estimate.usage === 'number') {
          setStorageText(formatBytes(estimate.usage));
        }
      } catch {
        /* 忽略 */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const commitApiKey = useCallback(() => {
    if (saveTimer.current !== null) {
      window.clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    if (apiKeyDraft.trim() !== settings.apiKey) {
      void updateSettings({ apiKey: apiKeyDraft.trim() });
    }
  }, [apiKeyDraft, settings.apiKey, updateSettings]);

  const handleTheme = useCallback(
    (mode: ThemeMode) => {
      void updateSettings({ theme: mode });
      const dark =
        mode === 'dark' ? true : mode === 'light' ? false : window.matchMedia('(prefers-color-scheme: dark)').matches;
      void setTheme(dark);
    },
    [updateSettings],
  );

  const handleTest = useCallback(async () => {
    const key = (apiKeyDraft || settings.apiKey).trim();
    if (!key) {
      setTest({ status: 'error', message: '请先填写 API Key' });
      return;
    }
    setTest({ status: 'testing', message: '正在连接 DeepSeek…' });
    const base = (baseUrlDraft || settings.baseUrl || 'https://api.deepseek.com').trim().replace(/\/+$/, '');
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 12000);
    try {
      const response = await fetch(base + '/models', {
        method: 'GET',
        headers: { Authorization: 'Bearer ' + key },
        signal: controller.signal,
      });
      const text = await response.text();
      if (response.ok) {
        setTest({ status: 'success', message: '连接成功，API Key 可用' });
      } else {
        setTest({ status: 'error', message: 'HTTP ' + response.status + '：' + parseApiError(text) });
      }
    } catch (err: unknown) {
      const aborted = err instanceof DOMException && err.name === 'AbortError';
      setTest({ status: 'error', message: aborted ? '请求超时，请检查网络或 API 地址' : errorMessage(err) });
    } finally {
      window.clearTimeout(timer);
    }
  }, [apiKeyDraft, baseUrlDraft, settings.apiKey, settings.baseUrl]);

  const handleExportJSON = useCallback(async () => {
    if (exporting) return;
    setExporting(true);
    try {
      // saveBlob 内部会给出「已保存/已开始下载」提示，这里不再重复
      await exportAllJSON();
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setExporting(false);
    }
  }, [exporting]);

  const handleExportMarkdown = useCallback(async () => {
    if (exporting) return;
    setExporting(true);
    try {
      // saveBlob 内部会给出「已保存/已开始下载」提示，这里不再重复
      await exportAllMarkdown();
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setExporting(false);
    }
  }, [exporting]);

  const handleClearAll = useCallback(async () => {
    setClearOpen(false);
    try {
      await db.transaction('rw', db.conversations, db.nodes, db.attachments, async () => {
        await db.nodes.clear();
        await db.conversations.clear();
        await db.attachments.clear();
      });
      useApp.getState().closeConversation();
      await useApp.getState().init();
      toast('数据已清空', 'success');
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  }, []);

  return (
    <div className="page page-settings">
      <header className="settings-head">
        <button type="button" className="icon-btn" aria-label="返回" onClick={onBack}>
          <IconChevronLeft />
        </button>
        <h1 className="settings-title">设置</h1>
        <span className="settings-head-spacer" />
      </header>

      <div className="settings-scroll">
        <section className="settings-group">
          <h2 className="settings-group-title">API 与模型</h2>
          <div className="settings-card">
            <div className="settings-row is-column">
              <div className="settings-row-head">
                <span className="settings-label">
                  <IconKey size={16} />
                  API Key
                </span>
                {settings.apiKey ? (
                  <span className="chip chip-ok">
                    <IconCheck size={12} />
                    已保存
                  </span>
                ) : (
                  <span className="chip chip-warn">未配置</span>
                )}
              </div>
              <div className="settings-input-wrap">
                <input
                  className="settings-input"
                  type={apiKeyVisible ? 'text' : 'password'}
                  value={apiKeyDraft}
                  placeholder="sk-…"
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  onChange={(event) => setApiKeyDraft(event.target.value)}
                  onBlur={commitApiKey}
                />
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={apiKeyVisible ? '隐藏密钥' : '显示密钥'}
                  onClick={() => setApiKeyVisible((prev) => !prev)}
                >
                  {apiKeyVisible ? <IconEyeOff size={18} /> : <IconEye size={18} />}
                </button>
              </div>
              <p className="settings-hint">密钥只保存在本机，不会上传到任何服务器。</p>
            </div>

            <div className="settings-row is-column">
              <span className="settings-label">API 地址</span>
              <input
                className="settings-input"
                value={baseUrlDraft}
                placeholder="https://api.deepseek.com"
                autoComplete="off"
                spellCheck={false}
                onChange={(event) => setBaseUrlDraft(event.target.value)}
                onBlur={() => {
                  const next = baseUrlDraft.trim() || 'https://api.deepseek.com';
                  setBaseUrlDraft(next);
                  if (next !== settings.baseUrl) void updateSettings({ baseUrl: next });
                }}
              />
            </div>

            <div className="settings-row is-column">
              <span className="settings-label">模型</span>
              <div className="settings-options">
                {MODELS.map((model) => {
                  const selected = settings.model === model.value;
                  return (
                    <button
                      key={model.value}
                      type="button"
                      className={'settings-option' + (selected ? ' is-selected' : '')}
                      onClick={() => void updateSettings({ model: model.value })}
                    >
                      <span className="settings-option-text">
                        <span className="settings-option-label">{model.label}</span>
                        <span className="settings-option-desc">{model.desc}</span>
                      </span>
                      {selected ? <IconCheck size={18} /> : null}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="settings-row">
              <div className="settings-row-head">
                <span className="settings-label">
                  <IconWifi size={16} />
                  连通性测试
                </span>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => void handleTest()}
                  disabled={test.status === 'testing'}
                >
                  {test.status === 'testing' ? '测试中…' : '开始测试'}
                </button>
              </div>
              {test.message ? (
                <p
                  className={
                    'settings-test-result' +
                    (test.status === 'success' ? ' is-ok' : test.status === 'error' ? ' is-err' : '')
                  }
                >
                  {test.status === 'success' ? <IconCheck size={14} /> : null}
                  {test.status === 'error' ? <IconAlert size={14} /> : null}
                  {test.message}
                </p>
              ) : (
                <p className="settings-hint">通过 /models 接口验证密钥与网络是否可用，不消耗 token。</p>
              )}
            </div>
          </div>
        </section>

        <section className="settings-group">
          <h2 className="settings-group-title">外观</h2>
          <div className="settings-card">
            <div className="settings-row is-column">
              <span className="settings-label">主题</span>
              <div className="segmented">
                {THEMES.map((theme) => {
                  const selected = settings.theme === theme.value;
                  return (
                    <button
                      key={theme.value}
                      type="button"
                      className={'segmented-item' + (selected ? ' is-selected' : '')}
                      onClick={() => handleTheme(theme.value)}
                    >
                      <ThemeIcon icon={theme.icon} />
                      <span>{theme.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </section>

        <section className="settings-group">
          <h2 className="settings-group-title">对话</h2>
          <div className="settings-card">
            <div className="settings-row is-column">
              <span className="settings-label">默认继承模式</span>
              <p className="settings-hint">新会话与新建分支时采用的上下文继承方式。</p>
              <div className="settings-options">
                {INHERIT_MODES.map((mode) => {
                  const selected = settings.inheritMode === mode.value;
                  return (
                    <button
                      key={mode.value}
                      type="button"
                      className={'settings-option' + (selected ? ' is-selected' : '')}
                      onClick={() => void updateSettings({ inheritMode: mode.value as InheritMode })}
                    >
                      <span className="settings-option-text">
                        <span className="settings-option-label">{mode.label}</span>
                        <span className="settings-option-desc">{mode.description}</span>
                      </span>
                      {selected ? <IconCheck size={18} /> : null}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </section>

        <section className="settings-group">
          <h2 className="settings-group-title">数据管理</h2>
          <div className="settings-card">
            <button
              type="button"
              className="settings-action"
              onClick={() => void handleExportJSON()}
              disabled={exporting}
            >
              <IconDownload size={18} />
              <span className="settings-action-main">
                <span>导出全部数据（JSON）</span>
                <span className="settings-action-desc">包含会话、节点树与画布位置，可用于备份。</span>
              </span>
            </button>
            <button
              type="button"
              className="settings-action"
              onClick={() => void handleExportMarkdown()}
              disabled={exporting}
            >
              <IconDownload size={18} />
              <span className="settings-action-main">
                <span>导出对话（Markdown）</span>
                <span className="settings-action-desc">按分支树缩进输出问答内容，便于分享。</span>
              </span>
            </button>
            <div className="settings-row settings-storage">
              <span className="settings-label">
                <IconDatabase size={16} />
                本地存储
              </span>
              <span className="settings-value">{storageText || '未知'}</span>
            </div>
            <button
              type="button"
              className="settings-action is-danger"
              onClick={() => setClearOpen(true)}
            >
              <IconTrash size={18} />
              <span className="settings-action-main">
                <span>清空全部数据</span>
                <span className="settings-action-desc">删除所有会话、节点与图片，不可恢复。</span>
              </span>
            </button>
          </div>
        </section>

        <section className="settings-group">
          <h2 className="settings-group-title">关于</h2>
          <div className="settings-card">
            <div className="settings-row">
              <span className="settings-label">版本</span>
              <span className="settings-value">v{APP_VERSION}</span>
            </div>
            <div className="settings-row">
              <span className="settings-label">应用</span>
              <span className="settings-value">分支 Chat</span>
            </div>
          </div>
        </section>

        <p className="settings-foot">数据保存在本机浏览器存储中，清除应用数据会一并删除。</p>
      </div>

      <ConfirmDialog
        open={clearOpen}
        title="清空全部数据？"
        message="所有会话、节点与图片都会被删除，此操作不可恢复。"
        confirmText="清空"
        danger
        onCancel={() => setClearOpen(false)}
        onConfirm={() => void handleClearAll()}
      />
    </div>
  );
}
