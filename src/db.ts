import Dexie, { type Table } from 'dexie';
import type { Attachment, ChatNode, Conversation, Settings } from './types';

export class AppDB extends Dexie {
  conversations!: Table<Conversation, string>;
  nodes!: Table<ChatNode, string>;
  attachments!: Table<Attachment, string>;
  settings!: Table<{ key: string; value: string }, string>;

  constructor() {
    super('branch-chat');
    this.version(1).stores({
      conversations: 'id, updatedAt, pinned',
      nodes: 'id, conversationId, parentId, createdAt',
      attachments: 'id',
      settings: 'key',
    });
  }
}

export const db = new AppDB();

export const DEFAULT_SETTINGS: Settings = {
  apiKey: '',
  model: 'deepseek-chat',
  visionModel: 'deepseek-flash',
  theme: 'dark',
  inheritMode: 'hybrid',
  baseUrl: 'https://api.deepseek.com',
  maxImages: 9,
  imageMaxEdge: 1280,
  imageQuality: 0.8,
};

export async function loadSettings(): Promise<Settings> {
  const row = await db.settings.get('app');
  if (!row) return { ...DEFAULT_SETTINGS };
  try {
    return { ...DEFAULT_SETTINGS, ...JSON.parse(row.value) };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export async function saveSettings(s: Settings): Promise<void> {
  await db.settings.put({ key: 'app', value: JSON.stringify(s) });
}

export function uid(prefix = ''): string {
  const rnd = crypto.getRandomValues(new Uint8Array(8));
  const hex = Array.from(rnd, (b) => b.toString(16).padStart(2, '0')).join('');
  return prefix + Date.now().toString(36) + '-' + hex;
}
