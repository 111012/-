import { create } from 'zustand';
import { db, DEFAULT_SETTINGS, loadSettings, saveSettings, uid } from './db';
import type { ChatNode, Conversation, Settings, Viewport } from './types';

interface AppState {
  ready: boolean;
  settings: Settings;
  conversations: Conversation[];
  current: Conversation | null;
  nodes: Record<string, ChatNode>;

  init: () => Promise<void>;
  updateSettings: (patch: Partial<Settings>) => Promise<void>;
  createConversation: () => Promise<Conversation>;
  openConversation: (id: string) => Promise<void>;
  closeConversation: () => void;
  renameConversation: (id: string, title: string) => Promise<void>;
  deleteConversation: (id: string) => Promise<void>;
  toggleConversationPin: (id: string, pinned?: boolean) => Promise<void>;
  saveViewport: (v: Viewport) => void;
  addNode: (parentId: string | null, userText: string) => Promise<ChatNode>;
  patchNode: (id: string, patch: Partial<ChatNode>) => void;
  persistNode: (id: string) => Promise<void>;
}

export const useApp = create<AppState>((set, get) => ({
  ready: false,
  settings: { ...DEFAULT_SETTINGS },
  conversations: [],
  current: null,
  nodes: {},

  async init() {
    const settings = await loadSettings();
    const conversations = await db.conversations.orderBy('updatedAt').reverse().toArray();
    set({ settings, conversations, ready: true });
  },

  async updateSettings(patch) {
    const next = { ...get().settings, ...patch };
    set({ settings: next });
    await saveSettings(next);
  },

  async createConversation() {
    const now = Date.now();
    const conv: Conversation = {
      id: uid('c-'),
      title: '新的对话',
      rootNodeId: null,
      createdAt: now,
      updatedAt: now,
      viewport: { x: 0, y: 0, zoom: 1 },
      defaultInheritMode: get().settings.inheritMode,
      model: get().settings.model,
      pinned: false,
    };
    await db.conversations.put(conv);
    set((s) => ({ conversations: [conv, ...s.conversations], current: conv, nodes: {} }));
    return conv;
  },

  async openConversation(id) {
    const conv = await db.conversations.get(id);
    if (!conv) return;
    const list = await db.nodes.where('conversationId').equals(id).toArray();
    const nodes: Record<string, ChatNode> = {};
    for (const n of list) nodes[n.id] = n;
    set({ current: conv, nodes });
  },

  closeConversation() {
    set({ current: null, nodes: {} });
  },

  async renameConversation(id, title) {
    const conv = get().conversations.find((c) => c.id === id);
    if (!conv) return;
    const next = { ...conv, title, updatedAt: Date.now() };
    await db.conversations.put(next);
    set((s) => ({
      conversations: s.conversations.map((c) => (c.id === id ? next : c)),
      current: s.current?.id === id ? next : s.current,
    }));
  },

  async deleteConversation(id) {
    await db.nodes.where('conversationId').equals(id).delete();
    await db.conversations.delete(id);
    set((s) => ({
      conversations: s.conversations.filter((c) => c.id !== id),
      current: s.current?.id === id ? null : s.current,
      nodes: s.current?.id === id ? {} : s.nodes,
    }));
  },

  async toggleConversationPin(id, pinned) {
    const conv = get().conversations.find((c) => c.id === id);
    if (!conv) return;
    const next = { ...conv, pinned: pinned ?? !conv.pinned };
    await db.conversations.put(next);
    set((s) => ({
      conversations: s.conversations.map((c) => (c.id === id ? next : c)),
      current: s.current?.id === id ? next : s.current,
    }));
  },

  saveViewport(v) {
    const cur = get().current;
    if (!cur) return;
    const next = { ...cur, viewport: v };
    set({ current: next });
    void db.conversations.put(next);
  },

  async addNode(parentId, userText) {
    const cur = get().current!;
    const now = Date.now();
    const parent = parentId ? get().nodes[parentId] : null;
    const node: ChatNode = {
      id: uid('n-'),
      conversationId: cur.id,
      parentId,
      childrenIds: [],
      title: userText.slice(0, 30),
      userText,
      userImageIds: [],
      assistantText: '',
      reasoning: '',
      status: 'idle',
      model: get().settings.model,
      inheritMode: parent?.inheritMode ?? cur.defaultInheritMode,
      position: parent
        ? { x: parent.position.x + (parent.childrenIds.length * 320), y: parent.position.y + 300 }
        : { x: 0, y: 0 },
      collapsed: false,
      createdAt: now,
      updatedAt: now,
    };
    if (parent) {
      const updatedParent: ChatNode = { ...parent, childrenIds: [...parent.childrenIds, node.id], updatedAt: now };
      await db.nodes.put(updatedParent);
      set((s) => ({ nodes: { ...s.nodes, [updatedParent.id]: updatedParent } }));
    }
    await db.nodes.put(node);
    const nextConv = { ...cur, rootNodeId: cur.rootNodeId ?? node.id, updatedAt: now };
    await db.conversations.put(nextConv);
    set((s) => ({
      nodes: { ...s.nodes, [node.id]: node },
      current: nextConv,
      conversations: s.conversations.map((c) => (c.id === nextConv.id ? nextConv : c)),
    }));
    return node;
  },

  patchNode(id, patch) {
    set((s) => {
      const node = s.nodes[id];
      if (!node) return s;
      return { nodes: { ...s.nodes, [id]: { ...node, ...patch } } };
    });
  },

  async persistNode(id) {
    const node = get().nodes[id];
    if (node) await db.nodes.put(node);
  },
}));