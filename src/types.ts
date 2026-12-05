export type InheritMode = 'hybrid' | 'full' | 'summary' | 'root';
export type ThemeMode = 'dark' | 'light' | 'system';
export type NodeStatus = 'idle' | 'streaming' | 'error';

export interface Attachment {
  id: string;
  mime: string;
  width: number;
  height: number;
  bytes: number;
  /** base64 data url，压缩后 */
  dataUrl: string;
  createdAt: number;
}

export interface ChatNode {
  id: string;
  conversationId: string;
  parentId: string | null;
  childrenIds: string[];
  title: string;
  userText: string;
  userImageIds: string[];
  assistantText: string;
  reasoning: string;
  status: NodeStatus;
  error?: string;
  model: string;
  inheritMode: InheritMode;
  /** 该节点之前（祖先链）的摘要缓存 */
  summary?: string;
  /** 摘要覆盖到哪个祖先节点（含） */
  summaryUpTo?: string;
  position: { x: number; y: number };
  collapsed: boolean;
  pinned?: boolean;
  createdAt: number;
  updatedAt: number;
  usage?: { promptTokens: number; completionTokens: number };
}

export interface Viewport {
  x: number;
  y: number;
  zoom: number;
}

export interface Conversation {
  id: string;
  title: string;
  rootNodeId: string | null;
  createdAt: number;
  updatedAt: number;
  viewport: Viewport;
  defaultInheritMode: InheritMode;
  model: string;
  pinned: boolean;
}

export interface Settings {
  apiKey: string;
  model: string;
  visionModel: string;
  theme: ThemeMode;
  inheritMode: InheritMode;
  baseUrl: string;
  maxImages: number;
  imageMaxEdge: number;
  imageQuality: number;
}
