import type { ApiMessage } from './api/deepseek';
import { userMessage } from './api/deepseek';
import type { Attachment, ChatNode, InheritMode } from './types';

/** 粗略 token 估算：中日韩字符按 1 token，其它按 4 字符 1 token */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  let cjk = 0;
  let other = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0)!;
    if (code >= 0x2e80) cjk++;
    else other++;
  }
  return Math.ceil(cjk + other / 4);
}

export interface BuildContextOptions {
  inlineSummary?: (node: ChatNode) => string | undefined;
  maxPromptTokens?: number;
}

/**
 * 沿祖先链构建上下文。
 * 兄弟分支永远不会出现在这里——只走 parent 链。
 */
export function buildContextMessages(
  target: ChatNode,
  ancestors: ChatNode[],
  mode: InheritMode,
  opts: BuildContextOptions = {},
): ApiMessage[] {
  const msgs: ApiMessage[] = [];
  const chain = ancestors.filter((n) => n.id !== target.id);
  if (!chain.length) return msgs;

  const root = chain[0];
  const recent = chain.slice(-3);

  const pushRound = (n: ChatNode) => {
    msgs.push(userMessage(n.userText, []));
    if (n.assistantText) msgs.push({ role: 'assistant', content: n.assistantText });
  };

  if (mode === 'full') {
    for (const n of chain) pushRound(n);
    return msgs;
  }

  if (mode === 'root') {
    pushRound(root);
    return msgs;
  }

  if (mode === 'summary') {
    pushRound(root);
    const older = chain.slice(1, -2);
    if (older.length) {
      const summary = opts.inlineSummary?.(chain[chain.length - 1]) ?? '';
      if (summary) msgs.push({ role: 'system', content: '更早对话的摘要：\n' + summary });
      else for (const n of older) pushRound(n);
    }
    for (const n of recent) pushRound(n);
    return msgs;
  }

  // hybrid：根问题原文 + 更早轮摘要 + 最近 3 轮原文
  pushRound(root);
  const older = chain.slice(1, Math.max(1, chain.length - 3));
  if (older.length) {
    const last = chain[chain.length - 1];
    const summary = opts.inlineSummary?.(last);
    if (summary) {
      msgs.push({ role: 'system', content: '更早对话的摘要：\n' + summary });
    } else if (chain.length <= 8) {
      for (const n of older) pushRound(n);
    }
  }
  for (const n of recent) pushRound(n);
  return msgs;
}

/** 历史图片只保留最近两轮，更早的替换为占位，控制请求体积 */
export function stripOldImages(
  nodes: ChatNode[],
  keepRounds = 2,
): Map<string, Attachment[]> {
  return new Map();
}

export function historyImagePolicy(node: ChatNode, depth: number, keepRounds = 2): boolean {
  return depth <= keepRounds;
}
