import { useCallback, useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { useApp } from '../store';
import { db } from '../db';
import { regenerate, sendMessage, stopStreaming } from '../chat/send';
import { pickImages } from '../images';
import type { Attachment, ChatNode } from '../types';
import { MarkdownView } from './MarkdownView';
import { ImageViewer } from './ImageViewer';
import { inheritModeInfo } from './inheritModes';
import { errorMessage, formatClock, formatTokens, truncate } from './format';
import { copyText } from './clipboard';
import { toast } from './Toast';
import {
  IconAlert,
  IconBranch,
  IconChevronDown,
  IconChevronUp,
  IconClose,
  IconCopy,
  IconImage,
  IconRefresh,
  IconSend,
  IconSparkle,
  IconStop,
} from './icons';
import './components.css';

export interface ChatDrawerProps {
  /** null 表示新会话根节点提问 */
  nodeId: string | null;
  onClose: () => void;
  /** 切换抽屉展示的节点（如自动跳到新建的子节点、查看父节点） */
  onOpenNode?: (nodeId: string | null) => void;
}

const DRAG_CLOSE_DISTANCE = 96;
const MAX_TEXTAREA_HEIGHT = 132;

/** 底部抽屉：查看某个节点的问答，并在其下继续提问 */
export function ChatDrawer({ nodeId, onClose, onOpenNode }: ChatDrawerProps) {
  const nodes = useApp((s) => s.nodes);
  const conversation = useApp((s) => s.current);
  const settings = useApp((s) => s.settings);
  const streaming = useApp((s) => {
    for (const key in s.nodes) {
      if (s.nodes[key].status === 'streaming') return true;
    }
    return false;
  });

  const node: ChatNode | null = nodeId ? nodes[nodeId] ?? null : null;

  const [draft, setDraft] = useState('');
  const [images, setImages] = useState<Attachment[]>([]);
  const [userImages, setUserImages] = useState<Attachment[]>([]);
  const [reasoningOpen, setReasoningOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [sending, setSending] = useState(false);
  const [dragY, setDragY] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [viewer, setViewer] = useState<{ images: Attachment[]; index: number } | null>(null);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const dragRef = useRef<{ startY: number; active: boolean; moved: number } | null>(null);
  const pendingRef = useRef<{ parentId: string | null; since: number } | null>(null);
  const sendingRef = useRef(false);

  const inheritMode = node ? node.inheritMode : conversation?.defaultInheritMode ?? settings.inheritMode;
  const inherit = inheritModeInfo(inheritMode);
  const imageKey = node ? node.userImageIds.join('|') : '';

  // 切换节点时清空草稿
  useEffect(() => {
    setDraft('');
    setImages([]);
    setReasoningOpen(false);
  }, [nodeId]);

  // 加载节点引用的图片
  useEffect(() => {
    if (!node || !node.userImageIds.length) {
      setUserImages([]);
      return;
    }
    let cancelled = false;
    const ids = node.userImageIds;
    void db.attachments.bulkGet(ids).then((list) => {
      if (cancelled) return;
      setUserImages(list.filter((item): item is Attachment => Boolean(item)));
    });
    return () => {
      cancelled = true;
    };
  }, [imageKey]);

  // 发送成功后自动切到新建的子节点（流式内容可见）
  useEffect(() => {
    const pending = pendingRef.current;
    if (!pending || !onOpenNode) return;
    let best: ChatNode | null = null;
    for (const key in nodes) {
      const candidate = nodes[key];
      if (candidate.parentId !== pending.parentId) continue;
      if (candidate.createdAt < pending.since - 2000) continue;
      if (!best || candidate.createdAt > best.createdAt) best = candidate;
    }
    if (best && best.id !== nodeId) {
      pendingRef.current = null;
      onOpenNode(best.id);
    }
  }, [nodes, nodeId, onOpenNode]);

  // 输入框自动增高
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = Math.min(MAX_TEXTAREA_HEIGHT, el.scrollHeight) + 'px';
  }, [draft]);

  // 新建根提问时聚焦
  useEffect(() => {
    if (nodeId !== null) return;
    const timer = window.setTimeout(() => textareaRef.current?.focus(), 260);
    return () => window.clearTimeout(timer);
  }, [nodeId]);

  const canSend = !streaming && !sending && (draft.trim().length > 0 || images.length > 0);

  const handleSend = useCallback(async () => {
    if (!canSend || sendingRef.current) return;
    const text = draft.trim();
    const payloadImages = images;
    sendingRef.current = true;
    setSending(true);
    pendingRef.current = { parentId: nodeId, since: Date.now() };
    setDraft('');
    setImages([]);
    try {
      await sendMessage(nodeId, text, payloadImages);
    } catch (err) {
      pendingRef.current = null;
      setDraft(text);
      setImages(payloadImages);
      toast(errorMessage(err), 'error');
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  }, [canSend, draft, images, nodeId]);

  const handlePickImages = useCallback(async () => {
    const remaining = Math.max(0, settings.maxImages - images.length);
    if (remaining <= 0) {
      toast('最多 ' + settings.maxImages + ' 张图片', 'error');
      return;
    }
    try {
      const picked = await pickImages(remaining);
      if (!picked.length) return;
      setImages((prev) => [...prev, ...picked].slice(0, settings.maxImages));
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  }, [images.length, settings.maxImages]);

  const handleCopyAnswer = useCallback(() => {
    if (!node) return;
    if (!node.assistantText) {
      toast('还没有可复制的回答', 'error');
      return;
    }
    void copyText(node.assistantText).then((ok) => {
      toast(ok ? '回答已复制' : '复制失败', ok ? 'success' : 'error');
    });
  }, [node]);

  const handleRegenerate = useCallback(async () => {
    if (!node || streaming) return;
    try {
      await regenerate(node.id);
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  }, [node, streaming]);

  const focusComposer = useCallback(() => {
    textareaRef.current?.focus();
  }, []);

  const onGrabberDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { startY: event.clientY, active: true, moved: 0 };
    setDragging(true);
  };

  const onGrabberMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || !drag.active) return;
    const dy = Math.max(0, event.clientY - drag.startY);
    drag.moved = dy;
    setDragY(dy);
  };

  const onGrabberUp = () => {
    const drag = dragRef.current;
    dragRef.current = null;
    setDragging(false);
    setDragY(0);
    if (!drag) return;
    if (drag.moved > DRAG_CLOSE_DISTANCE) {
      if (expanded) setExpanded(false);
      else onClose();
    }
  };

  const hasReasoning = Boolean(node?.reasoning);
  const showTyping = Boolean(node && node.status === 'streaming' && !node.assistantText && !node.reasoning);
  const title = node ? truncate(node.title || node.userText || '未命名节点', 24) : '新提问';
  const dragStyle = dragging || dragY > 0 ? { transform: 'translateY(' + dragY + 'px)' } : undefined;

  return (
    <>
      <div className="drawer-mask" onClick={onClose} />
      <section
        className={'drawer-sheet' + (expanded ? ' is-expanded' : '') + (dragging ? ' is-dragging' : '')}
        style={dragStyle}
        role="dialog"
        aria-modal="true"
        aria-label="节点详情"
      >
        <div
          className="drawer-grabber"
          onPointerDown={onGrabberDown}
          onPointerMove={onGrabberMove}
          onPointerUp={onGrabberUp}
          onPointerCancel={onGrabberUp}
        >
          <span className="drawer-grabber-bar" />
        </div>

        <header className="drawer-head">
          <div className="drawer-head-main">
            <div className="drawer-title">{title}</div>
            <div className="drawer-sub">
              <span className="chip chip-accent" title={inherit.description}>
                <IconBranch size={13} />
                {inherit.short}继承
              </span>
              {node?.status === 'streaming' ? <span className="drawer-streaming">生成中…</span> : null}
            </div>
          </div>
          <div className="drawer-head-actions">
            <button
              type="button"
              className="icon-btn"
              aria-label={expanded ? '收起' : '展开'}
              onClick={() => setExpanded((prev) => !prev)}
            >
              {expanded ? <IconChevronDown /> : <IconChevronUp />}
            </button>
            <button type="button" className="icon-btn" aria-label="关闭" onClick={onClose}>
              <IconClose />
            </button>
          </div>
        </header>

        <div className="drawer-body">
          {node ? (
            <>
              <div className="bubble-user">
                <div className="bubble-role">提问</div>
                <div className="bubble-text">{node.userText || '（空提问）'}</div>
                {userImages.length ? (
                  <div className="bubble-images">
                    {userImages.map((item, index) => (
                      <button
                        key={item.id}
                        type="button"
                        className="bubble-image"
                        onClick={() => setViewer({ images: userImages, index })}
                        aria-label="查看图片"
                      >
                        <img src={item.dataUrl} alt={'提问图片 ' + (index + 1)} />
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>

              {hasReasoning ? (
                <div className="reasoning-block">
                  <button
                    type="button"
                    className="reasoning-toggle"
                    onClick={() => setReasoningOpen((prev) => !prev)}
                    aria-expanded={reasoningOpen}
                  >
                    <IconSparkle size={14} />
                    <span>思考过程</span>
                    {reasoningOpen ? <IconChevronUp size={14} /> : <IconChevronDown size={14} />}
                  </button>
                  {reasoningOpen ? <div className="reasoning-body">{node.reasoning}</div> : null}
                </div>
              ) : null}

              <div className="answer-block">
                {node.assistantText ? (
                  <MarkdownView content={node.assistantText} streaming={node.status === 'streaming'} />
                ) : showTyping ? (
                  <div className="typing" aria-label="生成中">
                    <span />
                    <span />
                    <span />
                  </div>
                ) : node.status === 'error' ? null : (
                  <div className="answer-empty">还没有回答</div>
                )}
                {node.status === 'error' ? (
                  <div className="answer-error">
                    <IconAlert size={16} />
                    <div className="answer-error-text">{node.error || '生成失败，请重试'}</div>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={handleRegenerate}>
                      重试
                    </button>
                  </div>
                ) : null}
              </div>

              <div className="drawer-actions">
                <button type="button" className="action-btn" onClick={handleCopyAnswer}>
                  <IconCopy size={16} />
                  复制
                </button>
                <button
                  type="button"
                  className="action-btn"
                  onClick={handleRegenerate}
                  disabled={streaming}
                >
                  <IconRefresh size={16} />
                  重新生成
                </button>
                <button type="button" className="action-btn" onClick={focusComposer}>
                  <IconBranch size={16} />
                  从此继续
                </button>
                {node.parentId ? (
                  <button
                    type="button"
                    className="action-btn"
                    onClick={() => onOpenNode?.(node.parentId)}
                  >
                    <IconChevronUp size={16} />
                    父节点
                  </button>
                ) : null}
              </div>

              <div className="drawer-meta">
                <span>{node.model || settings.model}</span>
                <span className="dot" />
                <span>{inherit.label}</span>
                <span className="dot" />
                <span>{formatClock(node.updatedAt)}</span>
                {node.usage ? (
                  <>
                    <span className="dot" />
                    <span>
                      ↑{formatTokens(node.usage.promptTokens)} ↓{formatTokens(node.usage.completionTokens)}
                    </span>
                  </>
                ) : null}
              </div>
            </>
          ) : (
            <div className="drawer-empty">
              <IconSparkle size={28} />
              <p className="drawer-empty-title">从这里开始一个新提问</p>
              <p className="drawer-empty-sub">将以「{inherit.label}」方式构建上下文</p>
            </div>
          )}
        </div>

        <div className="drawer-composer">
          {images.length ? (
            <div className="composer-images">
              {images.map((item, index) => (
                <div className="composer-image" key={item.id}>
                  <img src={item.dataUrl} alt={'待发送图片 ' + (index + 1)} />
                  <button
                    type="button"
                    className="composer-image-remove"
                    aria-label="移除图片"
                    onClick={() => setImages((prev) => prev.filter((p) => p.id !== item.id))}
                  >
                    <IconClose size={12} />
                  </button>
                </div>
              ))}
            </div>
          ) : null}
          <div className="composer-row">
            <textarea
              ref={textareaRef}
              className="composer-input"
              value={draft}
              rows={1}
              placeholder={node ? '基于此节点继续提问…' : '输入你的问题…'}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
                  event.preventDefault();
                  void handleSend();
                }
              }}
            />
            <div className="composer-buttons">
              <button
                type="button"
                className="icon-btn composer-image-btn"
                aria-label="添加图片"
                onClick={() => void handlePickImages()}
                disabled={streaming}
              >
                <IconImage />
              </button>
              {streaming ? (
                <button
                  type="button"
                  className="send-btn is-stop"
                  aria-label="停止生成"
                  onClick={() => stopStreaming()}
                >
                  <IconStop />
                </button>
              ) : (
                <button
                  type="button"
                  className="send-btn"
                  aria-label="发送"
                  disabled={!canSend}
                  onClick={() => void handleSend()}
                >
                  <IconSend />
                </button>
              )}
            </div>
          </div>
          <div className="composer-hint">
            <span>{inherit.label}</span>
            {images.length ? <span>· {images.length} 张图片</span> : null}
            <span className="composer-hint-tip">Ctrl+Enter 发送</span>
          </div>
        </div>
      </section>

      {viewer ? (
        <ImageViewer
          images={viewer.images}
          startIndex={viewer.index}
          onClose={() => setViewer(null)}
        />
      ) : null}
    </>
  );
}
