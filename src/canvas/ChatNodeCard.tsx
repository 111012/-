import { memo } from 'react';
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import type { ChatNode } from '../types';
import { useCanvasActions } from './actions';

export interface CanvasNodeData extends Record<string, unknown> {
  node: ChatNode;
  isRoot: boolean;
  childCount: number;
  /** 该节点是否还有未完成的子节点，用于连线高亮 */
  hasChildren: boolean;
}

export type ChatFlowNode = Node<CanvasNodeData, 'chat'>;

function previewText(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  return clean.slice(0, max) + '…';
}

function formatTokens(node: ChatNode): string {
  if (!node.usage) return '';
  const total = node.usage.promptTokens + node.usage.completionTokens;
  return total >= 1000 ? (total / 1000).toFixed(1) + 'k tokens' : total + ' tokens';
}

function ChatNodeCardInner({ data, selected }: NodeProps<ChatFlowNode>) {
  const { openNode, addBranch } = useCanvasActions();
  const node = data.node;
  const streaming = node.status === 'streaming';
  const error = node.status === 'error';

  return (
    <div
      className={
        'chat-node' +
        (data.isRoot ? ' is-root' : '') +
        (selected ? ' is-selected' : '') +
        (streaming ? ' is-streaming' : '') +
        (error ? ' is-error' : '')
      }
    >
      <Handle type="target" position={Position.Top} className="node-handle" isConnectable={false} />
      <div className="node-header card-handle" title="拖动标题栏移动节点">
        <span className={'node-dot' + (streaming ? ' pulse' : '')} />
        <span className="node-title">{node.title || node.userText.slice(0, 24) || '新的问题'}</span>
        {data.isRoot && <span className="node-tag">根</span>}
        {data.childCount > 0 && <span className="node-tag branch">{data.childCount} 分支</span>}
      </div>

      <div className="node-body">
        <p className="node-q">{previewText(node.userText, 46)}</p>
        {node.assistantText ? (
          <p className="node-a">{previewText(node.assistantText, 110)}</p>
        ) : streaming ? (
          <p className="node-a node-pending">
            <span className="typing-dot" />
            <span className="typing-dot" />
            <span className="typing-dot" />
            正在生成
          </p>
        ) : error ? (
          <p className="node-a node-error">生成失败：{previewText(node.error || '未知错误', 40)}</p>
        ) : (
          <p className="node-a node-empty">等待提问…</p>
        )}
        {node.userImageIds.length > 0 && (
          <span className="node-image-count">🖼 {node.userImageIds.length}</span>
        )}
      </div>

      <div className="node-footer">
        <span className="node-meta">{node.model}</span>
        <span className="node-meta">{formatTokens(node)}</span>
        <span className="node-spacer" />
        <button
          type="button"
          className="node-btn"
          onClick={(event) => {
            event.stopPropagation();
            openNode(node.id);
          }}
        >
          查看
        </button>
        <button
          type="button"
          className="node-btn primary nodrag"
          onClick={(event) => {
            event.stopPropagation();
            addBranch(node.id);
          }}
        >
          ＋分支
        </button>
      </div>

      <Handle type="source" position={Position.Bottom} className="node-handle" isConnectable={false} />
    </div>
  );
}

export const ChatNodeCard = memo(ChatNodeCardInner);
