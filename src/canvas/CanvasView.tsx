import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Background,
  BackgroundVariant,
  MarkerType,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  useNodesState,
  useReactFlow,
  type Edge,
  type Viewport,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import './canvas.css';

import type { Conversation } from '../types';
import { useApp } from '../store';
import { exportConversationJSON, exportMarkdown } from '../export';
import { exportConversationImage } from '../exportImage';
import { errorMessage } from '../components/format';
import { toast } from '../components/Toast';
import { IconDownload, IconImage, IconMessage } from '../components/icons';
import { ChatNodeCard, type CanvasNodeData, type ChatFlowNode } from './ChatNodeCard';
import { computeLayout, needsLayout } from './layout';
import { CanvasActionsContext, type CanvasActions } from './actions';

const nodeTypes = { chat: ChatNodeCard };

const DEFAULT_VIEWPORT: Viewport = { x: 0, y: 0, zoom: 1 };

export interface CanvasViewProps {
  onOpenNode: (nodeId: string | null) => void;
  onBack: () => void;
}

function CanvasInner({ onOpenNode, onBack }: CanvasViewProps) {
  const current = useApp((s) => s.current);
  const storeNodes = useApp((s) => s.nodes);
  const nodesList = useMemo(() => Object.values(storeNodes), [storeNodes]);

  const [rfNodes, setRfNodes, onNodesChange] = useNodesState<ChatFlowNode>([]);
  const { setViewport, fitView } = useReactFlow();
  const wrapRef = useRef<HTMLDivElement>(null);
  const lodRef = useRef('');
  const rafRef = useRef<number | null>(null);
  const pendingZoom = useRef(1);
  const restoredRef = useRef<string | null>(null);

  const actions = useMemo<CanvasActions>(
    () => ({ openNode: onOpenNode, addBranch: onOpenNode }),
    [onOpenNode],
  );

  // 把 store 里的节点同步到 ReactFlow；拖拽中的位置以 ReactFlow 为准
  useEffect(() => {
    setRfNodes((prev) => {
      const prevMap = new Map(prev.map((n) => [n.id, n]));
      return nodesList.map((node) => {
        const old = prevMap.get(node.id);
        const data: CanvasNodeData = {
          node,
          isRoot: node.parentId === null,
          childCount: node.childrenIds.length,
          hasChildren: node.childrenIds.length > 0,
        };
        return {
          id: node.id,
          type: 'chat' as const,
          position: old ? old.position : node.position,
          dragHandle: '.card-handle',
          data,
          selected: old?.selected ?? false,
        };
      });
    });
  }, [nodesList, setRfNodes]);

  const edges = useMemo<Edge[]>(
    () =>
      nodesList
        .filter((n) => n.parentId)
        .map((n) => ({
          id: 'e-' + n.id,
          source: n.parentId as string,
          target: n.id,
          type: 'smoothstep' as const,
          style: { stroke: '#39434f', strokeWidth: 1.5 },
          markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14, color: '#39434f' },
        })),
    [nodesList],
  );

  const applyPositions = useCallback(
    (positions: Record<string, { x: number; y: number }>) => {
      setRfNodes((prev) =>
        prev.map((n) => (positions[n.id] ? { ...n, position: positions[n.id] } : n)),
      );
      const state = useApp.getState();
      for (const [id, pos] of Object.entries(positions)) {
        state.patchNode(id, { position: pos });
        void state.persistNode(id);
      }
    },
    [setRfNodes],
  );

  const relayout = useCallback(() => {
    const list = Object.values(useApp.getState().nodes);
    if (!list.length) return;
    applyPositions(computeLayout(list));
    window.setTimeout(() => {
      void fitView({ padding: 0.22, duration: 320 });
    }, 30);
  }, [applyPositions, fitView]);

  // 打开会话时恢复视口；首次打开自动布局并适配
  useEffect(() => {
    if (!current) return;
    if (restoredRef.current === current.id) return;
    restoredRef.current = current.id;
    const vp = current.viewport ?? DEFAULT_VIEWPORT;
    const isDefault = vp.x === 0 && vp.y === 0 && vp.zoom === 1;
    void setViewport(vp, { duration: 0 });
    if (isDefault) {
      window.setTimeout(() => {
        const list = Object.values(useApp.getState().nodes);
        if (needsLayout(list)) {
          applyPositions(computeLayout(list));
        }
        void fitView({ padding: 0.25, duration: 0 });
      }, 60);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.id]);

  const onMove = useCallback((_: unknown, viewport: Viewport) => {
    pendingZoom.current = viewport.zoom;
    if (rafRef.current !== null) return;
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = null;
      const z = pendingZoom.current;
      const lod = z < 0.45 ? 'low' : z < 0.75 ? 'mid' : 'high';
      if (lod !== lodRef.current) {
        lodRef.current = lod;
        const el = wrapRef.current;
        if (el) el.setAttribute('data-lod', lod);
      }
    });
  }, []);

  const onMoveEnd = useCallback((_: unknown, viewport: Viewport) => {
    useApp.getState().saveViewport({ x: viewport.x, y: viewport.y, zoom: viewport.zoom });
  }, []);

  const stopNodeDrag = useCallback((_: unknown, node: ChatFlowNode) => {
    const state = useApp.getState();
    state.patchNode(node.id, { position: node.position });
    void state.persistNode(node.id);
  }, []);

  const conversation: Conversation | null = current;
  const [exportOpen, setExportOpen] = useState(false);
  const [exporting, setExporting] = useState(false);

  const handleExport = useCallback(
    async (kind: 'json' | 'markdown' | 'image') => {
      const id = useApp.getState().current?.id;
      setExportOpen(false);
      if (!id || exporting) return;
      setExporting(true);
      try {
        if (kind === 'json') {
          await exportConversationJSON(id);
        } else if (kind === 'markdown') {
          await exportMarkdown(id);
        } else {
          toast('正在生成长图…', 'info');
          await exportConversationImage(id);
        }
      } catch (err) {
        toast(errorMessage(err), 'error');
      } finally {
        setExporting(false);
      }
    },
    [exporting],
  );

  return (
    <div className="canvas-root">
      <div className="canvas-topbar">
        <button type="button" className="canvas-btn" onClick={onBack} aria-label="返回">
          ‹ 返回
        </button>
        <span className="canvas-title">{conversation?.title ?? '对话'}</span>
        <button type="button" className="canvas-btn" onClick={relayout} aria-label="一键重排">
          重排
        </button>
        <button
          type="button"
          className="canvas-btn"
          onClick={() => void fitView({ padding: 0.22, duration: 260 })}
          aria-label="适配视图"
        >
          适配
        </button>
        <button
          type="button"
          className="canvas-btn is-icon"
          onClick={() => setExportOpen(true)}
          aria-label="导出会话"
          disabled={exporting}
        >
          <IconDownload size={18} />
        </button>
      </div>

      <div className="canvas-wrap" ref={wrapRef} data-lod="high">
        <CanvasActionsContext.Provider value={actions}>
          <ReactFlow<ChatFlowNode, Edge>
            nodes={rfNodes}
            edges={edges}
            nodeTypes={nodeTypes}
            onNodesChange={onNodesChange}
            onNodeDragStop={stopNodeDrag}
            onNodeClick={(_, node) => onOpenNode(node.id)}
            onMove={onMove}
            onMoveEnd={onMoveEnd}
            minZoom={0.2}
            maxZoom={2.5}
            nodesConnectable={false}
            elementsSelectable
            onlyRenderVisibleElements
            proOptions={{ hideAttribution: true }}
            zoomOnPinch
            zoomOnScroll
            panOnDrag
            fitViewOptions={{ padding: 0.25 }}
            defaultEdgeOptions={{ type: 'smoothstep' }}
          >
            <Background
              variant={BackgroundVariant.Dots}
              gap={22}
              size={1.2}
              color="#2b3440"
              bgColor="var(--bg)"
            />
            <MiniMap<ChatFlowNode>
              className="rf-minimap"
              pannable
              zoomable={false}
              nodeBorderRadius={6}
              nodeStrokeWidth={0}
              maskColor="rgba(0,0,0,0.55)"
              nodeColor={(node) => {
                const status = node.data?.node?.status;
                if (status === 'streaming') return '#4c8dff';
                if (status === 'error') return '#ff6b6b';
                return node.data?.isRoot ? '#7aa2ff' : '#5a6674';
              }}
              style={{ width: 120, height: 88 }}
            />
          </ReactFlow>
        </CanvasActionsContext.Provider>

        {nodesList.length === 0 && (
          <div className="canvas-empty">
            <div className="canvas-empty-inner">
              <h2>这是一张空白画布</h2>
              <p>提出第一个问题，然后在任意回答下继续追问，每条追问都会长成一条独立分支。</p>
              <button type="button" onClick={() => onOpenNode(null)}>
                开始提问
              </button>
            </div>
          </div>
        )}

        {nodesList.length > 0 && (
          <div className="canvas-hint">单指拖动画布 · 双指缩放 · 拖标题栏移动节点 · 点节点查看</div>
        )}
      </div>

      {exportOpen ? (
        <div className="menu-mask" onClick={() => setExportOpen(false)}>
          <div className="menu-sheet" onClick={(event) => event.stopPropagation()}>
            <div className="menu-title">导出「{conversation?.title || '当前会话'}」</div>
            <button
              type="button"
              className="menu-item"
              onClick={() => void handleExport('json')}
              disabled={exporting}
            >
              <IconDownload size={18} />
              导出 JSON
            </button>
            <button
              type="button"
              className="menu-item"
              onClick={() => void handleExport('markdown')}
              disabled={exporting}
            >
              <IconMessage size={18} />
              导出 Markdown
            </button>
            <button
              type="button"
              className="menu-item"
              onClick={() => void handleExport('image')}
              disabled={exporting}
            >
              <IconImage size={18} />
              导出长图 PNG
            </button>
            <button type="button" className="menu-cancel" onClick={() => setExportOpen(false)}>
              取消
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function CanvasView(props: CanvasViewProps) {
  return (
    <ReactFlowProvider>
      <CanvasInner {...props} />
    </ReactFlowProvider>
  );
}