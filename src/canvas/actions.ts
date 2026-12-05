import { createContext, useContext } from 'react';

export interface CanvasActions {
  /** 打开节点详情抽屉；null 表示新的根提问 */
  openNode: (nodeId: string | null) => void;
  /** 从某个节点新建一条分支 */
  addBranch: (nodeId: string) => void;
}

const fallback: CanvasActions = {
  openNode: () => undefined,
  addBranch: () => undefined,
};

export const CanvasActionsContext = createContext<CanvasActions>(fallback);

export function useCanvasActions(): CanvasActions {
  return useContext(CanvasActionsContext);
}
