import type { InheritMode } from '../types';

export interface InheritModeInfo {
  value: InheritMode;
  label: string;
  short: string;
  description: string;
}

/** 四种上下文继承模式的文案（设置页与抽屉共用） */
export const INHERIT_MODES: InheritModeInfo[] = [
  {
    value: 'hybrid',
    label: '混合继承',
    short: '混合',
    description: '根节点全文 + 最近 3 轮原文 + 更早内容自动摘要，超过 8 轮才压缩，默认推荐。',
  },
  {
    value: 'full',
    label: '全量继承',
    short: '全量',
    description: '把祖先链上的所有问答原文一起发送，上下文最完整，但更耗 token。',
  },
  {
    value: 'summary',
    label: '摘要继承',
    short: '摘要',
    description: '把祖先链压缩成一段摘要后发送，最省 token，细节可能丢失。',
  },
  {
    value: 'root',
    label: '仅根继承',
    short: '仅根',
    description: '只发送根节点的提问与回答，分支之间完全隔离。',
  },
];

const MAP: Record<InheritMode, InheritModeInfo> = {
  hybrid: INHERIT_MODES[0],
  full: INHERIT_MODES[1],
  summary: INHERIT_MODES[2],
  root: INHERIT_MODES[3],
};

export function inheritModeInfo(mode: InheritMode): InheritModeInfo {
  return MAP[mode] ?? MAP.hybrid;
}

export function inheritModeLabel(mode: InheritMode): string {
  return inheritModeInfo(mode).label;
}
