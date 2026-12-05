import { db } from '../db';
import { useApp } from '../store';
import { buildContextMessages, estimateTokens } from '../context';
import { streamChat, userMessage, type ApiMessage } from '../api/deepseek';
import type { Attachment, ChatNode } from '../types';

/** 单次请求的提示词预算（token），超出时裁剪最早的历史 */
const MAX_PROMPT_TOKENS = 48000;
/** hybrid/summary 模式下超过多少轮触发摘要 */
const SUMMARY_TRIGGER_ROUNDS = 8;

let controller: AbortController | null = null;
let activeNodeId: string | null = null;

export function isStreaming(): boolean {
  return controller !== null;
}

export function streamingNodeId(): string | null {
  return activeNodeId;
}

/** 从根到指定节点（含）的链 */
export function chainOf(nodes: Record<string, ChatNode>, id: string | null): ChatNode[] {
  const chain: ChatNode[] = [];
  let cur = id ? nodes[id] : null;
  const guard = new Set<string>();
  while (cur && !guard.has(cur.id)) {
    guard.add(cur.id);
    chain.unshift(cur);
    cur = cur.parentId ? nodes[cur.parentId] ?? null : null;
  }
  return chain;
}

function trimToBudget(msgs: ApiMessage[], budget: number): ApiMessage[] {
  let total = msgs.reduce((sum, m) => {
    const text = typeof m.content === 'string' ? m.content : m.content.map((p) => (p.type === 'text' ? p.text : p.image_url.url)).join('');
    return sum + estimateTokens(text) + 8;
  }, 0);
  if (total <= budget) return msgs;
  let start = 0;
  while (total > budget && start < msgs.length - 4) {
    const m = msgs[start];
    const text = typeof m.content === 'string' ? m.content : '';
    total -= estimateTokens(text) + 8;
    start++;
  }
  // 裁剪后若首条是 assistant，去掉它避免开场无提问
  while (start < msgs.length && msgs[start].role === 'assistant') start++;
  return msgs.slice(start);
}

async function loadImages(ids: string[]): Promise<Attachment[]> {
  if (!ids.length) return [];
  const list = await db.attachments.bulkGet(ids);
  return list.filter((x): x is Attachment => Boolean(x));
}

/** 生成祖先链摘要（每个节点只做一次，缓存在 node.summary） */
async function ensureSummary(node: ChatNode, ancestors: ChatNode[]): Promise<string | undefined> {
  if (node.summary) return node.summary;
  if (ancestors.length <= SUMMARY_TRIGGER_ROUNDS) return undefined;

  const settings = useApp.getState().settings;
  const older = ancestors.slice(1, Math.max(1, ancestors.length - 3));
  if (!older.length) return undefined;

  const transcript = older
    .map((n) => {
      const q = n.userText.trim();
      const a = (n.assistantText || '').trim();
      return '用户：' + (q.length > 400 ? q.slice(0, 400) + '…' : q) + '\n助手：' + (a.length > 700 ? a.slice(0, 700) + '…' : a);
    })
    .join('\n\n')
    .slice(0, 12000);

  const messages: ApiMessage[] = [
    {
      role: 'system',
      content:
        '你是对话压缩器。把用户与助手的历史对话压缩成不超过 300 字的中文摘要，保留：用户的核心目标、已确认的事实/结论、关键代码或数据、尚未解决的问题。不要寒暄，直接输出摘要正文。',
    },
    { role: 'user', content: transcript },
  ];

  let acc = '';
  try {
    await streamChat({
      apiKey: settings.apiKey,
      baseUrl: settings.baseUrl,
      model: settings.model,
      messages,
      temperature: 0.2,
      onDelta: (d) => {
        acc += d;
      },
    });
  } catch {
    return undefined;
  }
  const summary = acc.trim();
  if (!summary) return undefined;
  const { patchNode, persistNode } = useApp.getState();
  patchNode(node.id, { summary, summaryUpTo: ancestors[ancestors.length - 1].id });
  await persistNode(node.id);
  return summary;
}

function pickModel(images: Attachment[]): string {
  const settings = useApp.getState().settings;
  return images.length ? settings.visionModel || settings.model : settings.model;
}

interface RunOptions {
  /** 用于构建上下文的历史链（不含当前节点） */
  ancestors: ChatNode[];
  node: ChatNode;
  images: Attachment[];
  model: string;
}

async function runGeneration({ ancestors, node, images, model }: RunOptions): Promise<void> {
  const settings = useApp.getState().settings;
  const { patchNode, persistNode } = useApp.getState();

  if (!settings.apiKey) {
    patchNode(node.id, { status: 'error', error: '请先在设置中填写 DeepSeek API Key' });
    await persistNode(node.id);
    return;
  }

  const mode = node.inheritMode;
  let summary: string | undefined = node.summary;
  if ((mode === 'hybrid' || mode === 'summary') && !summary) {
    summary = await ensureSummary(node, ancestors);
  }

  const contextMsgs = buildContextMessages(node, ancestors, mode, {
    inlineSummary: () => summary,
  });
  contextMsgs.push(userMessage(node.userText, images));
  const messages = trimToBudget(contextMsgs, MAX_PROMPT_TOKENS);

  controller = new AbortController();
  activeNodeId = node.id;
  patchNode(node.id, { status: 'streaming', assistantText: '', reasoning: '', error: undefined, model });
  await persistNode(node.id);

  let acc = '';
  let reasoning = '';
  let dirty = false;
  let flushTimer: number | null = null;
  const flush = () => {
    if (!dirty) return;
    dirty = false;
    patchNode(node.id, { assistantText: acc, reasoning });
  };
  const schedule = () => {
    dirty = true;
    if (flushTimer !== null) return;
    flushTimer = window.setTimeout(() => {
      flushTimer = null;
      flush();
    }, 60);
  };

  try {
    await streamChat({
      apiKey: settings.apiKey,
      baseUrl: settings.baseUrl,
      model,
      messages,
      temperature: 0.7,
      signal: controller.signal,
      onDelta: (d) => {
        acc += d;
        schedule();
      },
      onReasoning: (d) => {
        reasoning += d;
        schedule();
      },
      onUsage: (usage) => {
        patchNode(node.id, { usage });
      },
    });
    if (flushTimer !== null) {
      window.clearTimeout(flushTimer);
      flushTimer = null;
    }
    flush();
    patchNode(node.id, {
      status: 'idle',
      assistantText: acc,
      reasoning,
      updatedAt: Date.now(),
    });
  } catch (err) {
    if (flushTimer !== null) {
      window.clearTimeout(flushTimer);
      flushTimer = null;
    }
    const aborted = err instanceof DOMException && err.name === 'AbortError';
    flush();
    patchNode(node.id, {
      status: 'error',
      assistantText: acc,
      reasoning,
      error: aborted ? undefined : err instanceof Error ? err.message : String(err),
      updatedAt: Date.now(),
    });
  } finally {
    controller = null;
    activeNodeId = null;
    await persistNode(node.id);
  }
}

/** 发送一条用户消息：新建节点并流式生成回答 */
export async function sendMessage(
  parentId: string | null,
  text: string,
  images: Attachment[] = [],
): Promise<void> {
  const state = useApp.getState();
  if (!state.current) throw new Error('没有打开的会话');
  if (!text.trim() && !images.length) return;
  if (isStreaming()) return;

  if (images.length) await db.attachments.bulkPut(images);
  const node = await state.addNode(parentId, text.trim());
  const model = pickModel(images);
  const { patchNode, persistNode } = useApp.getState();
  patchNode(node.id, {
    userImageIds: images.map((i) => i.id),
    model,
    status: 'streaming',
  });
  await persistNode(node.id);

  const fresh = useApp.getState();
  const ancestors = chainOf(fresh.nodes, node.parentId).filter((n) => n.id !== node.id);
  await runGeneration({
    ancestors,
    node: { ...fresh.nodes[node.id], userText: text.trim(), userImageIds: images.map((i) => i.id), model },
    images,
    model,
  });
}

/** 重新生成某个节点的回答（保留提问，沿用祖先链） */
export async function regenerate(nodeId: string): Promise<void> {
  const state = useApp.getState();
  const node = state.nodes[nodeId];
  if (!node || isStreaming()) return;

  const ancestors = chainOf(state.nodes, node.parentId);
  const images = await loadImages(node.userImageIds);
  const model = node.model || pickModel(images);
  await runGeneration({ ancestors, node, images, model });
}

/** 停止当前流式生成 */
export function stopStreaming(): void {
  if (controller) controller.abort();
}
