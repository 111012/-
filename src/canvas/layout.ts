import dagre from '@dagrejs/dagre';
import type { ChatNode } from '../types';

export const NODE_WIDTH = 300;
export const NODE_HEIGHT = 176;

/**
 * 用 dagre 计算树形布局（自上而下）。
 * 返回每个节点的左上角坐标，可直接写入 node.position。
 */
export function computeLayout(nodes: ChatNode[]): Record<string, { x: number; y: number }> {
  const result: Record<string, { x: number; y: number }> = {};
  if (!nodes.length) return result;

  const graph = new dagre.graphlib.Graph();
  graph.setGraph({ rankdir: 'TB', nodesep: 40, ranksep: 88, marginx: 40, marginy: 40 });
  graph.setDefaultEdgeLabel(() => ({}));

  const ids = new Set(nodes.map((n) => n.id));
  for (const node of nodes) {
    graph.setNode(node.id, { width: NODE_WIDTH, height: NODE_HEIGHT });
  }
  for (const node of nodes) {
    if (node.parentId && ids.has(node.parentId)) graph.setEdge(node.parentId, node.id);
  }

  dagre.layout(graph);

  for (const node of nodes) {
    const pos = graph.node(node.id);
    if (!pos) continue;
    result[node.id] = {
      x: Math.round(pos.x - NODE_WIDTH / 2),
      y: Math.round(pos.y - NODE_HEIGHT / 2),
    };
  }
  return result;
}

/** 判断现有位置是否互相重叠（用于首次打开时自动布局） */
export function needsLayout(nodes: ChatNode[]): boolean {
  if (nodes.length < 2) return false;
  const seen = new Set<string>();
  for (const node of nodes) {
    const key = Math.round(node.position.x) + ',' + Math.round(node.position.y);
    if (seen.has(key)) return true;
    seen.add(key);
  }
  return false;
}
