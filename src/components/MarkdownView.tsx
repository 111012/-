import { useEffect, useMemo, useRef } from 'react';
import type { MouseEvent as ReactMouseEvent } from 'react';
import { Marked, type Tokens } from 'marked';
import DOMPurify from 'dompurify';
import { copyText } from './clipboard';
import { toast } from './Toast';
import './components.css';

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const md = new Marked();

md.use({
  gfm: true,
  breaks: true,
  renderer: {
    code({ text, lang }: Tokens.Code): string {
      const langName = (lang ?? '').trim().split(/\s+/)[0] ?? '';
      const label = langName || 'text';
      return (
        '<div class="md-pre">' +
        '<div class="md-pre-head">' +
        '<span class="md-pre-lang">' + escapeHtml(label) + '</span>' +
        '<button type="button" class="md-copy" data-md-copy="1">复制</button>' +
        '</div>' +
        '<pre><code class="language-' + escapeHtml(langName) + '">' + escapeHtml(text) + '</code></pre>' +
        '</div>'
      );
    },
  },
});

const SANITIZE_CONFIG = {
  FORBID_TAGS: ['style', 'form', 'input', 'textarea', 'iframe', 'object', 'embed', 'video', 'audio'],
  FORBID_ATTR: ['style', 'onerror', 'onload'],
  ADD_ATTR: ['target', 'rel'],
};

export interface MarkdownViewProps {
  content: string;
  streaming?: boolean;
  className?: string;
  placeholder?: string;
}

/** Markdown 渲染：代码块 + 复制按钮，表格/列表/引用样式，流式更新不闪烁 */
export function MarkdownView({ content, streaming = false, className, placeholder }: MarkdownViewProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);

  const html = useMemo(() => {
    if (!content) return '';
    try {
      const raw = md.parse(content, { async: false });
      return DOMPurify.sanitize(raw, SANITIZE_CONFIG);
    } catch {
      return '<p>' + escapeHtml(content) + '</p>';
    }
  }, [content]);

  useEffect(() => {
    const root = hostRef.current;
    if (!root) return;
    root.querySelectorAll('a[href]').forEach((a) => {
      a.setAttribute('target', '_blank');
      a.setAttribute('rel', 'noopener noreferrer');
    });
    root.querySelectorAll('img').forEach((img) => {
      img.setAttribute('loading', 'lazy');
    });
  }, [html]);

  const onClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement | null;
    const button = target ? (target.closest('[data-md-copy]') as HTMLElement | null) : null;
    if (!button) return;
    const pre = button.closest('.md-pre');
    const code = pre ? pre.querySelector('code') : null;
    const text = code?.textContent ?? '';
    void copyText(text).then((ok) => {
      toast(ok ? '代码已复制' : '复制失败', ok ? 'success' : 'error');
    });
  };

  if (!content) {
    if (!placeholder) return null;
    return <div className={'md-empty ' + (className ?? '')}>{placeholder}</div>;
  }

  return (
    <div
      ref={hostRef}
      className={'md-view' + (streaming ? ' is-streaming' : '') + (className ? ' ' + className : '')}
      onClick={onClick}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
