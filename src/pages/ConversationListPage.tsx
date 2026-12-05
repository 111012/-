import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../store';
import { db } from '../db';
import type { Conversation } from '../types';
import { ConfirmDialog, PromptDialog } from '../components/Dialog';
import { errorMessage, formatRelativeTime, truncate } from '../components/format';
import { toast } from '../components/Toast';
import { exportConversationJSON, exportMarkdown } from '../export';
import { exportConversationImage } from '../exportImage';
import {
  IconBranch,
  IconDownload,
  IconImage,
  IconMessage,
  IconMore,
  IconPencil,
  IconPin,
  IconPlus,
  IconSettings,
  IconTrash,
} from '../components/icons';
import '../components/components.css';
import './pages.css';

export interface ConversationListPageProps {
  onOpenConversation: (id: string) => void;
  onOpenSettings?: () => void;
}

interface ConversationStat {
  count: number;
  preview: string;
}

const LONG_PRESS_MS = 480;

/** 会话列表页 */
export function ConversationListPage({ onOpenConversation, onOpenSettings }: ConversationListPageProps) {
  const conversations = useApp((s) => s.conversations);
  const createConversation = useApp((s) => s.createConversation);
  const renameConversation = useApp((s) => s.renameConversation);
  const deleteConversation = useApp((s) => s.deleteConversation);
  const toggleConversationPin = useApp((s) => s.toggleConversationPin);

  const [stats, setStats] = useState<Record<string, ConversationStat>>({});
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [renameTarget, setRenameTarget] = useState<Conversation | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Conversation | null>(null);
  const [creating, setCreating] = useState(false);

  const pressRef = useRef<{ timer: number | null; fired: boolean; moved: boolean }>({
    timer: null,
    fired: false,
    moved: false,
  });

  const sorted = useMemo(() => {
    return [...conversations].sort((a, b) => {
      const pinnedDiff = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
      if (pinnedDiff !== 0) return pinnedDiff;
      return b.updatedAt - a.updatedAt;
    });
  }, [conversations]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const all = await db.nodes.toArray();
        const counts: Record<string, number> = {};
        const latest: Record<string, { ts: number; text: string }> = {};
        for (const node of all) {
          counts[node.conversationId] = (counts[node.conversationId] ?? 0) + 1;
          const text = (node.userText || node.assistantText || '').replace(/\s+/g, ' ').trim();
          if (!text) continue;
          const prev = latest[node.conversationId];
          if (!prev || node.updatedAt >= prev.ts) {
            latest[node.conversationId] = { ts: node.updatedAt, text };
          }
        }
        const next: Record<string, ConversationStat> = {};
        for (const id of Object.keys(counts)) {
          const item = latest[id];
          next[id] = { count: counts[id] ?? 0, preview: item ? truncate(item.text, 64) : '' };
        }
        if (!cancelled) setStats(next);
      } catch {
        if (!cancelled) setStats({});
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [conversations]);

  const clearPress = useCallback(() => {
    if (pressRef.current.timer !== null) {
      window.clearTimeout(pressRef.current.timer);
      pressRef.current.timer = null;
    }
  }, []);

  const handlePressStart = useCallback(
    (id: string) => {
      clearPress();
      pressRef.current.fired = false;
      pressRef.current.moved = false;
      pressRef.current.timer = window.setTimeout(() => {
        pressRef.current.timer = null;
        pressRef.current.fired = true;
        setMenuFor(id);
        if ('vibrate' in navigator) navigator.vibrate?.(12);
      }, LONG_PRESS_MS);
    },
    [clearPress],
  );

  const handlePressMove = useCallback(() => {
    pressRef.current.moved = true;
    clearPress();
  }, [clearPress]);

  const handlePressEnd = useCallback(() => {
    clearPress();
    window.setTimeout(() => {
      pressRef.current.fired = false;
    }, 60);
  }, [clearPress]);

  const handleOpen = useCallback(
    (id: string) => {
      if (pressRef.current.fired) return;
      onOpenConversation(id);
    },
    [onOpenConversation],
  );

  const handleCreate = useCallback(async () => {
    if (creating) return;
    setCreating(true);
    try {
      const conv = await createConversation();
      onOpenConversation(conv.id);
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setCreating(false);
    }
  }, [createConversation, creating, onOpenConversation]);

  const menuConversation = menuFor ? conversations.find((c) => c.id === menuFor) ?? null : null;

  const handleMenuRename = () => {
    if (!menuConversation) return;
    setRenameTarget(menuConversation);
    setMenuFor(null);
  };

  const handleMenuPin = async () => {
    if (!menuConversation) return;
    setMenuFor(null);
    try {
      await toggleConversationPin(menuConversation.id, !menuConversation.pinned);
      toast(menuConversation.pinned ? '已取消置顶' : '已置顶', 'success');
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  };

  const handleMenuExport = async (kind: 'json' | 'markdown' | 'image') => {
    if (!menuConversation) return;
    const conversation = menuConversation;
    setMenuFor(null);
    try {
      if (kind === 'json') {
        await exportConversationJSON(conversation.id);
      } else if (kind === 'markdown') {
        await exportMarkdown(conversation.id);
      } else {
        toast('正在生成长图…', 'info');
        await exportConversationImage(conversation.id);
      }
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  };

  const handleMenuDelete = () => {
    if (!menuConversation) return;
    setDeleteTarget(menuConversation);
    setMenuFor(null);
  };

  return (
    <div className="page page-list">
      <header className="list-head">
        <div className="list-head-row">
          <h1 className="list-title">分支 Chat</h1>
          <div className="list-head-actions">
            {onOpenSettings ? (
              <button type="button" className="icon-btn" aria-label="设置" onClick={onOpenSettings}>
                <IconSettings />
              </button>
            ) : null}
          </div>
        </div>
        <p className="list-subtitle">
          {conversations.length ? conversations.length + ' 个会话 · 点击进入，长按管理' : '树形分支对话 · 随时回到任意节点'}
        </p>
      </header>

      <div className="list-scroll">
        {sorted.length === 0 ? (
          <div className="list-empty">
            <div className="list-empty-icon">
              <IconBranch size={34} />
            </div>
            <p className="list-empty-title">还没有会话</p>
            <p className="list-empty-desc">创建一个会话，把想法分成不同分支，随时回到任意节点继续。</p>
            <button type="button" className="btn btn-primary" onClick={() => void handleCreate()}>
              <IconPlus size={18} />
              新建会话
            </button>
          </div>
        ) : (
          <ul className="conv-list">
            {sorted.map((conv) => {
              const stat = stats[conv.id];
              return (
                <li key={conv.id}>
                  <div
                    className={'conv-item' + (conv.pinned ? ' is-pinned' : '')}
                    role="button"
                    tabIndex={0}
                    onClick={() => handleOpen(conv.id)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        handleOpen(conv.id);
                      }
                    }}
                    onPointerDown={() => handlePressStart(conv.id)}
                    onPointerMove={handlePressMove}
                    onPointerUp={handlePressEnd}
                    onPointerCancel={handlePressEnd}
                    onPointerLeave={handlePressEnd}
                    onContextMenu={(event) => event.preventDefault()}
                  >
                    <div className="conv-main">
                      <div className="conv-title-row">
                        {conv.pinned ? <IconPin size={14} className="conv-pin" /> : null}
                        <span className="conv-title">{conv.title || '新的对话'}</span>
                      </div>
                      {stat?.preview ? <p className="conv-preview">{stat.preview}</p> : null}
                      <div className="conv-meta">
                        <span>{stat ? stat.count : 0} 个节点</span>
                        <span className="dot" />
                        <span>{formatRelativeTime(conv.updatedAt)}</span>
                      </div>
                    </div>
                    <button
                      type="button"
                      className="conv-more"
                      aria-label="更多操作"
                      onClick={(event) => {
                        event.stopPropagation();
                        setMenuFor(conv.id);
                      }}
                    >
                      <IconMore />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {sorted.length > 0 ? (
        <div className="list-fab-wrap">
          <button
            type="button"
            className="fab"
            onClick={() => void handleCreate()}
            disabled={creating}
          >
            <IconPlus size={20} />
            <span>新建会话</span>
          </button>
        </div>
      ) : null}

      {menuConversation ? (
        <div className="menu-mask" onClick={() => setMenuFor(null)}>
          <div className="menu-sheet" onClick={(event) => event.stopPropagation()}>
            <div className="menu-title">{truncate(menuConversation.title || '新的对话', 20)}</div>
            <button type="button" className="menu-item" onClick={handleMenuRename}>
              <IconPencil size={18} />
              重命名
            </button>
            <button type="button" className="menu-item" onClick={() => void handleMenuPin()}>
              <IconPin size={18} />
              {menuConversation.pinned ? '取消置顶' : '置顶'}
            </button>
            <button type="button" className="menu-item" onClick={() => void handleMenuExport('json')}>
              <IconDownload size={18} />
              导出 JSON
            </button>
            <button type="button" className="menu-item" onClick={() => void handleMenuExport('markdown')}>
              <IconMessage size={18} />
              导出 Markdown
            </button>
            <button type="button" className="menu-item" onClick={() => void handleMenuExport('image')}>
              <IconImage size={18} />
              导出长图 PNG
            </button>
            <button type="button" className="menu-item is-danger" onClick={handleMenuDelete}>
              <IconTrash size={18} />
              删除会话
            </button>
            <button type="button" className="menu-cancel" onClick={() => setMenuFor(null)}>
              取消
            </button>
          </div>
        </div>
      ) : null}

      <PromptDialog
        open={renameTarget !== null}
        title="重命名会话"
        initialValue={renameTarget?.title ?? ''}
        placeholder="输入会话标题"
        onCancel={() => setRenameTarget(null)}
        onSubmit={(value) => {
          if (!renameTarget) return;
          const id = renameTarget.id;
          setRenameTarget(null);
          void renameConversation(id, value)
            .then(() => toast('已重命名', 'success'))
            .catch((err: unknown) => toast(errorMessage(err), 'error'));
        }}
      />

      <ConfirmDialog
        open={deleteTarget !== null}
        title="删除会话"
        message="会话内的所有节点会一并删除，且无法恢复。"
        confirmText="删除"
        danger
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (!deleteTarget) return;
          const id = deleteTarget.id;
          setDeleteTarget(null);
          void deleteConversation(id)
            .then(() => toast('会话已删除', 'success'))
            .catch((err: unknown) => toast(errorMessage(err), 'error'));
        }}
      />
    </div>
  );
}
