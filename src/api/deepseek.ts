import type { Attachment, ChatNode } from '../types';

export type ContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } };

export interface ApiMessage {
  role: 'system' | 'user' | 'assistant';
  content: string | ContentPart[];
}

export interface StreamOptions {
  apiKey: string;
  baseUrl: string;
  model: string;
  messages: ApiMessage[];
  temperature?: number;
  signal?: AbortSignal;
  onDelta: (text: string) => void;
  onReasoning?: (text: string) => void;
  onUsage?: (usage: { promptTokens: number; completionTokens: number }) => void;
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status = 0) {
    super(message);
    this.status = status;
  }
}

/** 组装带图片的 user 消息 */
export function userMessage(text: string, images: Attachment[]): ApiMessage {
  const trimmed = text.trim();
  if (!images.length) return { role: 'user', content: trimmed };
  const parts: ContentPart[] = [];
  if (trimmed) parts.push({ type: 'text', text: trimmed });
  for (const img of images) {
    parts.push({ type: 'image_url', image_url: { url: img.dataUrl } });
  }
  return { role: 'user', content: parts };
}

export function textOf(msg: ApiMessage): string {
  return typeof msg.content === 'string'
    ? msg.content
    : msg.content.map((p) => (p.type === 'text' ? p.text : '[图片]')).join('\n');
}

function parseSseChunk(buffer: string): { events: string[]; rest: string } {
  const events: string[] = [];
  let idx = buffer.indexOf('\n\n');
  let rest = buffer;
  while (idx >= 0) {
    events.push(rest.slice(0, idx));
    rest = rest.slice(idx + 2);
    idx = rest.indexOf('\n\n');
  }
  return { events, rest };
}

export async function streamChat(opts: StreamOptions): Promise<void> {
  const url = opts.baseUrl.replace(/\/$/, '') + '/chat/completions';
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + opts.apiKey,
    },
    body: JSON.stringify({
      model: opts.model,
      messages: opts.messages,
      stream: true,
      temperature: opts.temperature ?? 0.7,
      stream_options: { include_usage: true },
    }),
    signal: opts.signal,
  });

  if (!res.ok) {
    let detail = '';
    try {
      const body = await res.json();
      detail = body?.error?.message || JSON.stringify(body).slice(0, 300);
    } catch {
      detail = await res.text().catch(() => '');
    }
    throw new ApiError('API 请求失败（' + res.status + '）：' + (detail || res.statusText), res.status);
  }
  if (!res.body) throw new ApiError('响应无数据流');

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const parsed = parseSseChunk(buffer);
    buffer = parsed.rest;
    for (const evt of parsed.events) {
      for (const line of evt.split('\n')) {
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (!data || data === '[DONE]') continue;
        try {
          const json = JSON.parse(data);
          const delta = json?.choices?.[0]?.delta;
          if (delta?.reasoning_content && opts.onReasoning) opts.onReasoning(delta.reasoning_content);
          if (delta?.content) opts.onDelta(delta.content);
          if (json?.usage && opts.onUsage) {
            opts.onUsage({
              promptTokens: json.usage.prompt_tokens ?? 0,
              completionTokens: json.usage.completion_tokens ?? 0,
            });
          }
        } catch {
          /* 忽略半包 */
        }
      }
    }
  }
}

export function nodeToApi(node: ChatNode, images: Attachment[]): ApiMessage[] {
  const out: ApiMessage[] = [];
  out.push(userMessage(node.userText, images));
  if (node.assistantText) out.push({ role: 'assistant', content: node.assistantText });
  return out;
}
