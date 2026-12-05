import { db } from './db';
import { saveBlob } from './save';
import type { Attachment, ChatNode, Conversation, InheritMode, NodeStatus } from './types';

/** 导出数据格式版本 */
const EXPORT_VERSION = 1;

interface ExportedImage {
  id: string;
  mime: string;
  width: number;
  height: number;
  bytes: number;
  dataUrl: string;
}

interface ExportedNode {
  id: string;
  parentId: string | null;
  title: string;
  userText: string;
  userImages: ExportedImage[];
  assistantText: string;
  reasoning: string;
  status: NodeStatus;
  error?: string;
  model: string;
  inheritMode: InheritMode;
  summary?: string;
  position: { x: number; y: number };
  pinned?: boolean;
  usage?: { promptTokens: number; completionTokens: number };
  createdAt: number;
  updatedAt: number;
  children: ExportedNode[];
}

interface ConversationExport {
  format: 'branch-chat';
  version: number;
  exportedAt: string;
  conversation: {
    id: string;
    title: string;
    createdAt: number;
    updatedAt: number;
    defaultInheritMode: InheritMode;
    model: string;
    viewport: { x: number; y: number; zoom: number };
    pinned: boolean;
  };
  nodeCount: number;
  roots: ExportedNode[];
}

interface LoadedConversation {
  conversation: Conversation;
  nodes: ChatNode[];
}

async function loadConversation(conversationId: string): Promise<LoadedConversation> {
  const conversation = await db.conversations.get(conversationId);
  if (!conversation) throw new Error('会话不存在或已被删除');
  const nodes = await db.nodes.where('conversationId').equals(conversationId).toArray();
  return { conversation, nodes };
}

async function loadImageMap(nodes: ChatNode[]): Promise<Map<string, Attachment[]>> {
  const map = new Map<string, Attachment[]>();
  const ids = new Set<string>();
  for (const node of nodes) {
    for (const id of node.userImageIds) ids.add(id);
  }
  if (!ids.size) return map;
  const list = await db.attachments.bulkGet(Array.from(ids));
  const byId = new Map<string, Attachment>();
  for (const item of list) {
    if (item) byId.set(item.id, item);
  }
  for (const node of nodes) {
    const images: Attachment[] = [];
    for (const id of node.userImageIds) {
      const image = byId.get(id);
      if (image) images.push(image);
    }
    map.set(node.id, images);
  }
  return map;
}

function toExportedImage(image: Attachment): ExportedImage {
  return {
    id: image.id,
    mime: image.mime,
    width: image.width,
    height: image.height,
    bytes: image.bytes,
    dataUrl: image.dataUrl,
  };
}

function buildTree(nodes: ChatNode[], imageMap: Map<string, Attachment[]>): ExportedNode[] {
  const byId = new Map<string, ExportedNode>();
  for (const node of nodes) {
    byId.set(node.id, {
      id: node.id,
      parentId: node.parentId,
      title: node.title,
      userText: node.userText,
      userImages: (imageMap.get(node.id) ?? []).map(toExportedImage),
      assistantText: node.assistantText,
      reasoning: node.reasoning,
      status: node.status,
      error: node.error,
      model: node.model,
      inheritMode: node.inheritMode,
      summary: node.summary,
      position: { x: node.position.x, y: node.position.y },
      pinned: node.pinned,
      usage: node.usage,
      createdAt: node.createdAt,
      updatedAt: node.updatedAt,
      children: [],
    });
  }

  const roots: ExportedNode[] = [];
  for (const node of nodes) {
    const item = byId.get(node.id);
    if (!item) continue;
    const parent = node.parentId ? byId.get(node.parentId) : undefined;
    if (parent) parent.children.push(item);
    else roots.push(item);
  }

  const sort = (list: ExportedNode[]) => {
    list.sort((a, b) => a.createdAt - b.createdAt);
    for (const item of list) sort(item.children);
  };
  sort(roots);
  return roots;
}

async function buildConversationExport(conversationId: string): Promise<ConversationExport> {
  const { conversation, nodes } = await loadConversation(conversationId);
  const imageMap = await loadImageMap(nodes);
  return {
    format: 'branch-chat',
    version: EXPORT_VERSION,
    exportedAt: new Date().toISOString(),
    conversation: {
      id: conversation.id,
      title: conversation.title,
      createdAt: conversation.createdAt,
      updatedAt: conversation.updatedAt,
      defaultInheritMode: conversation.defaultInheritMode,
      model: conversation.model,
      viewport: conversation.viewport,
      pinned: Boolean(conversation.pinned),
    },
    nodeCount: nodes.length,
    roots: buildTree(nodes, imageMap),
  };
}

export function stamp(): string {
  const now = new Date();
  const pad = (value: number) => (value < 10 ? '0' + value : String(value));
  return (
    now.getFullYear() +
    pad(now.getMonth() + 1) +
    pad(now.getDate()) +
    '-' +
    pad(now.getHours()) +
    pad(now.getMinutes())
  );
}

export function safeName(text: string): string {
  const cleaned = text.replace(/[\\/:*?"<>|\s]+/g, '-').replace(/^-+|-+$/g, '');
  return cleaned || '会话';
}

async function download(filename: string, content: string, mime: string): Promise<void> {
  const blob = new Blob([content], { type: mime + ';charset=utf-8' });
  // 原生环境写入系统下载目录，浏览器环境走 <a download>
  await saveBlob(blob, filename);
}

function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function nodeMarkdown(node: ExportedNode, depth: number, lines: string[]): void {
  const indent = '  '.repeat(depth);
  const question = oneLine(node.userText) || '（空提问）';
  lines.push(indent + '- **用户**：' + question);
  if (node.userImages.length) {
    lines.push(indent + '  - 附图片 ' + node.userImages.length + ' 张');
  }
  const answer = node.assistantText.trim();
  if (answer) {
    for (const line of answer.split('\n')) {
      lines.push(indent + '  > ' + line);
    }
  } else if (node.status === 'error') {
    lines.push(indent + '  > ⚠️ 生成失败：' + (node.error || '未知错误'));
  } else if (node.status === 'streaming') {
    lines.push(indent + '  > （生成中）');
  } else {
    lines.push(indent + '  > （暂无回答）');
  }
  for (const child of node.children) {
    nodeMarkdown(child, depth + 1, lines);
  }
}

function conversationMarkdown(payload: ConversationExport): string {
  const lines: string[] = [];
  lines.push('# ' + (payload.conversation.title || '新的对话'));
  lines.push('');
  lines.push(
    '> 导出时间：' +
      new Date(payload.exportedAt).toLocaleString('zh-CN') +
      ' ｜ 节点数：' +
      payload.nodeCount +
      ' ｜ 默认继承：' +
      payload.conversation.defaultInheritMode,
  );
  lines.push('');
  if (!payload.roots.length) {
    lines.push('_（暂无节点）_');
    return lines.join('\n');
  }
  for (const root of payload.roots) {
    nodeMarkdown(root, 0, lines);
    lines.push('');
  }
  return lines.join('\n');
}

/** 导出单个会话为 JSON（含节点树与画布位置） */
export async function exportConversationJSON(conversationId: string): Promise<void> {
  const payload = await buildConversationExport(conversationId);
  await download(
    'branch-chat-' + safeName(payload.conversation.title) + '-' + stamp() + '.json',
    JSON.stringify(payload, null, 2),
    'application/json',
  );
}

/** 导出单个会话为 Markdown（按分支树缩进） */
export async function exportMarkdown(conversationId: string): Promise<void> {
  const payload = await buildConversationExport(conversationId);
  await download(
    'branch-chat-' + safeName(payload.conversation.title) + '-' + stamp() + '.md',
    conversationMarkdown(payload),
    'text/markdown',
  );
}

/** 导出全部会话为 JSON */
export async function exportAllJSON(): Promise<void> {
  const conversations = await db.conversations.orderBy('updatedAt').reverse().toArray();
  const items: ConversationExport[] = [];
  for (const conversation of conversations) {
    items.push(await buildConversationExport(conversation.id));
  }
  const payload = {
    format: 'branch-chat-backup',
    version: EXPORT_VERSION,
    exportedAt: new Date().toISOString(),
    conversationCount: items.length,
    conversations: items,
  };
  await download('branch-chat-backup-' + stamp() + '.json', JSON.stringify(payload, null, 2), 'application/json');
}

/** 导出全部会话为 Markdown */
export async function exportAllMarkdown(): Promise<void> {
  const conversations = await db.conversations.orderBy('updatedAt').reverse().toArray();
  const blocks: string[] = ['# 分支 Chat 全量导出', '', '> 导出时间：' + new Date().toLocaleString('zh-CN')];
  for (const conversation of conversations) {
    const payload = await buildConversationExport(conversation.id);
    blocks.push('', '---', '', conversationMarkdown(payload));
  }
  if (!conversations.length) blocks.push('', '_（暂无会话）_');
  await download('branch-chat-export-' + stamp() + '.md', blocks.join('\n'), 'text/markdown');
}
