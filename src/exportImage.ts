import dagre from '@dagrejs/dagre';
import { db } from './db';
import type { Attachment, ChatNode, Conversation } from './types';
import { safeName, stamp } from './export';
import { saveBlob } from './save';

/**
 * 把整棵分支树渲染成一张长图 PNG。
 *
 * - 纯 Canvas 2D 绘制，不依赖 React / DOM 截图，因此在原生 WebView 中同样可用；
 * - 逻辑像素按 2x 密度输出（大图会自动降采样，避免移动端 canvas 超限）；
 * - 节点排布用 dagre（TB 方向）重新计算，与画布上的自动布局保持一致。
 */

/** 导出密度：2x（2 个物理像素 = 1 个逻辑像素） */
const DENSITY = 2;
/** 单边像素上限与总像素面积上限（移动端 WebView 的 canvas 限制） */
const MAX_CANVAS_DIMENSION = 16000;
const MAX_CANVAS_AREA = 64_000_000;
const MIN_SCALE = 0.4;

/* ---------- 卡片几何（逻辑像素） ---------- */
const CARD_WIDTH = 340;
const CARD_RADIUS = 14;
const CARD_PAD_X = 16;
const HEADER_HEIGHT = 34;
const FOOTER_HEIGHT = 28;
const BODY_TOP = 12;
const BODY_BOTTOM = 12;
const LINE_Q = 21;
const LINE_A = 19;
const Q_GAP = 6;
const GAP = 8;
const IMAGE_SIZE = 64;
const Q_MAX_LINES = 3;
const A_MAX_LINES = 9;

/* ---------- 图布局参数 ---------- */
const GLOBAL_MARGIN = 48;
const NODE_SEP = 36;
const RANK_SEP = 76;

const FONT_FAMILY = '"PingFang SC", "Microsoft YaHei", "Segoe UI", system-ui, sans-serif';
const FONT_Q = '600 14px ' + FONT_FAMILY;
const FONT_A = '13px ' + FONT_FAMILY;
const FONT_TITLE = '600 14px ' + FONT_FAMILY;
const FONT_TAG = '600 10px ' + FONT_FAMILY;
const FONT_FOOTER = '11px ' + FONT_FAMILY;
const FONT_BANNER = '700 27px ' + FONT_FAMILY;
const FONT_SUBTITLE = '13px ' + FONT_FAMILY;
const FONT_EMPTY = '15px ' + FONT_FAMILY;

interface Palette {
  bg: string;
  card: string;
  header: string;
  border: string;
  text: string;
  dim: string;
  accent: string;
  accentSoft: string;
  danger: string;
  edge: string;
}

function currentPalette(): Palette {
  const light = document.documentElement.dataset.theme === 'light';
  if (light) {
    return {
      bg: '#f6f7f9',
      card: '#ffffff',
      header: '#eef1f5',
      border: '#d8dee7',
      text: '#1b2430',
      dim: '#667085',
      accent: '#2563eb',
      accentSoft: 'rgba(37, 99, 235, 0.14)',
      danger: '#d92d20',
      edge: '#b6bfcc',
    };
  }
  return {
    bg: '#0d1117',
    card: '#161b22',
    header: '#1f2630',
    border: '#2d3644',
    text: '#e6edf3',
    dim: '#8b949e',
    accent: '#4c8dff',
    accentSoft: 'rgba(76, 141, 255, 0.16)',
    danger: '#ff6b6b',
    edge: '#39434f',
  };
}

interface WrappedText {
  lines: string[];
  truncated: boolean;
}

interface CardMetrics {
  q: WrappedText;
  a: WrappedText;
  height: number;
}

interface PlacedCard {
  node: ChatNode;
  x: number;
  y: number;
  width: number;
  height: number;
  metrics: CardMetrics;
}

export interface ExportImageResult {
  filename: string;
  width: number;
  height: number;
  nodes: number;
  bytes: number;
}

/* ---------------- 文本处理 ---------------- */

/** 按字符宽度换行；超出 maxLines 时在末行补省略号 */
function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number,
): WrappedText {
  const paragraphs = text.replace(/\r\n?/g, '\n').split('\n');
  const lines: string[] = [];
  let truncated = false;

  for (const paragraph of paragraphs) {
    if (lines.length >= maxLines) {
      truncated = true;
      break;
    }
    if (!paragraph) {
      lines.push('');
      continue;
    }
    let line = '';
    for (const ch of Array.from(paragraph)) {
      const test = line + ch;
      if (line && ctx.measureText(test).width > maxWidth) {
        lines.push(line.trimEnd());
        line = ch === ' ' ? '' : ch;
        if (lines.length >= maxLines) {
          truncated = true;
          break;
        }
      } else {
        line = test;
      }
    }
    if (truncated) break;
    lines.push(line.trimEnd());
  }

  if (lines.length > maxLines) {
    lines.length = maxLines;
    truncated = true;
  }
  if (truncated && lines.length) {
    let last = lines[lines.length - 1];
    while (last.length > 0 && ctx.measureText(last + '…').width > maxWidth) {
      last = last.slice(0, -1);
    }
    lines[lines.length - 1] = last + '…';
  }
  if (!lines.length) lines.push('');
  return { lines, truncated };
}

/** 单行文本按宽度截断并补省略号 */
function ellipsize(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (maxWidth <= 0) return '';
  if (ctx.measureText(text).width <= maxWidth) return text;
  const chars = Array.from(text);
  let lo = 0;
  let hi = chars.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    const candidate = chars.slice(0, mid).join('') + '…';
    if (ctx.measureText(candidate).width <= maxWidth) lo = mid;
    else hi = mid - 1;
  }
  return chars.slice(0, lo).join('') + '…';
}

/* ---------------- 绘制辅助 ---------------- */

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.arcTo(x + width, y, x + width, y + r, r);
  ctx.lineTo(x + width, y + height - r);
  ctx.arcTo(x + width, y + height, x + width - r, y + height, r);
  ctx.lineTo(x + r, y + height);
  ctx.arcTo(x, y + height, x, y + height - r, r);
  ctx.lineTo(x, y + r);
  ctx.arcTo(x, y, x + r, y, r);
  ctx.closePath();
}

function drawCoverImage(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  x: number,
  y: number,
  size: number,
): void {
  const iw = img.naturalWidth || img.width;
  const ih = img.naturalHeight || img.height;
  if (!iw || !ih) return;
  const scale = Math.max(size / iw, size / ih);
  const dw = iw * scale;
  const dh = ih * scale;
  ctx.save();
  roundRectPath(ctx, x, y, size, size, 8);
  ctx.clip();
  ctx.drawImage(img, x + (size - dw) / 2, y + (size - dh) / 2, dw, dh);
  ctx.restore();
}

/* ---------------- 数据加载 ---------------- */

function loadImage(dataUrl: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

async function loadNodeImages(nodes: ChatNode[]): Promise<Map<string, HTMLImageElement[]>> {
  const result = new Map<string, HTMLImageElement[]>();
  const ids = new Set<string>();
  for (const node of nodes) {
    for (const id of node.userImageIds.slice(0, 3)) ids.add(id);
  }
  if (!ids.size) return result;

  const rows = await db.attachments.bulkGet(Array.from(ids));
  const byId = new Map<string, Attachment>();
  for (const row of rows) {
    if (row) byId.set(row.id, row);
  }

  const loaded = new Map<string, HTMLImageElement | null>();
  await Promise.all(
    Array.from(byId.values()).map(async (attachment) => {
      loaded.set(attachment.id, await loadImage(attachment.dataUrl));
    }),
  );

  for (const node of nodes) {
    const list: HTMLImageElement[] = [];
    for (const id of node.userImageIds.slice(0, 3)) {
      const img = loaded.get(id);
      if (img) list.push(img);
    }
    if (list.length) result.set(node.id, list);
  }
  return result;
}

/* ---------------- 布局 ---------------- */

function answerText(node: ChatNode): string {
  const text = node.assistantText.trim();
  if (text) return text;
  if (node.status === 'streaming') return '正在生成…';
  if (node.status === 'error') return '生成失败：' + (node.error || '未知错误');
  return '（暂无回答）';
}

function measureCards(
  ctx: CanvasRenderingContext2D,
  nodes: ChatNode[],
  images: Map<string, HTMLImageElement[]>,
): Map<string, CardMetrics> {
  const result = new Map<string, CardMetrics>();
  const contentWidth = CARD_WIDTH - CARD_PAD_X * 2;

  for (const node of nodes) {
    const question = node.userText.trim() || '（空提问）';
    ctx.font = FONT_Q;
    const q = wrapText(ctx, question, contentWidth, Q_MAX_LINES);
    ctx.font = FONT_A;
    const a = wrapText(ctx, answerText(node), contentWidth, A_MAX_LINES);

    // 预留图片行：节点声明了图片就留出位置，加载失败时画占位
    const hasImageRow = node.userImageIds.length > 0 || (images.get(node.id)?.length ?? 0) > 0;
    const height =
      HEADER_HEIGHT +
      BODY_TOP +
      q.lines.length * LINE_Q +
      Q_GAP +
      a.lines.length * LINE_A +
      (hasImageRow ? GAP + IMAGE_SIZE : 0) +
      BODY_BOTTOM +
      FOOTER_HEIGHT;
    result.set(node.id, { q, a, height });
  }
  return result;
}

function placeCards(
  nodes: ChatNode[],
  metrics: Map<string, CardMetrics>,
): { cards: PlacedCard[]; width: number; height: number } {
  if (!nodes.length) return { cards: [], width: 0, height: 0 };

  const graph = new dagre.graphlib.Graph();
  graph.setGraph({
    rankdir: 'TB',
    nodesep: NODE_SEP,
    ranksep: RANK_SEP,
    marginx: GLOBAL_MARGIN,
    marginy: GLOBAL_MARGIN,
  });
  graph.setDefaultEdgeLabel(() => ({}));

  const ids = new Set(nodes.map((node) => node.id));
  for (const node of nodes) {
    graph.setNode(node.id, {
      width: CARD_WIDTH,
      height: metrics.get(node.id)?.height ?? HEADER_HEIGHT + FOOTER_HEIGHT,
    });
  }
  for (const node of nodes) {
    if (node.parentId && ids.has(node.parentId)) graph.setEdge(node.parentId, node.id);
  }

  dagre.layout(graph);

  const raw: PlacedCard[] = [];
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  for (const node of nodes) {
    const pos = graph.node(node.id) as { x: number; y: number } | undefined;
    const cardMetrics = metrics.get(node.id);
    if (!pos || !cardMetrics) continue;
    // dagre 返回的是节点中心点，需要减去一半宽高换成左上角
    const x = pos.x - CARD_WIDTH / 2;
    const y = pos.y - cardMetrics.height / 2;
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    raw.push({ node, x, y, width: CARD_WIDTH, height: cardMetrics.height, metrics: cardMetrics });
  }

  if (!raw.length) {
    return { cards: [], width: 0, height: 0 };
  }

  const shiftX = GLOBAL_MARGIN - minX;
  const shiftY = GLOBAL_MARGIN - minY;
  let maxX = 0;
  let maxY = 0;
  for (const card of raw) {
    card.x += shiftX;
    card.y += shiftY;
    maxX = Math.max(maxX, card.x + card.width);
    maxY = Math.max(maxY, card.y + card.height);
  }
  return { cards: raw, width: maxX + GLOBAL_MARGIN, height: maxY + GLOBAL_MARGIN };
}

/* ---------------- 绘制 ---------------- */

function drawEdges(
  ctx: CanvasRenderingContext2D,
  cards: PlacedCard[],
  palette: Palette,
): void {
  const byId = new Map(cards.map((card) => [card.node.id, card]));
  ctx.save();
  ctx.strokeStyle = palette.edge;
  ctx.fillStyle = palette.edge;
  ctx.lineWidth = 1.6;
  ctx.lineCap = 'round';

  for (const child of cards) {
    const parentId = child.node.parentId;
    if (!parentId) continue;
    const parent = byId.get(parentId);
    if (!parent) continue;

    const sx = parent.x + parent.width / 2;
    const sy = parent.y + parent.height;
    const tx = child.x + child.width / 2;
    const ty = child.y;
    const mid = sy + (ty - sy) * 0.5;

    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.bezierCurveTo(sx, mid, tx, mid, tx, ty - 7);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(tx, ty);
    ctx.lineTo(tx - 4.5, ty - 7);
    ctx.lineTo(tx + 4.5, ty - 7);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

function drawCard(
  ctx: CanvasRenderingContext2D,
  card: PlacedCard,
  palette: Palette,
  images: HTMLImageElement[],
): void {
  const node = card.node;
  const { x, y, width, height } = card;
  const root = node.parentId === null;

  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.32)';
  ctx.shadowBlur = 14;
  ctx.shadowOffsetY = 5;
  roundRectPath(ctx, x, y, width, height, CARD_RADIUS);
  ctx.fillStyle = palette.card;
  ctx.fill();
  ctx.restore();

  // 卡片内容裁剪，避免文本/图片溢出圆角
  ctx.save();
  roundRectPath(ctx, x, y, width, height, CARD_RADIUS);
  ctx.clip();

  ctx.fillStyle = palette.header;
  ctx.fillRect(x, y, width, HEADER_HEIGHT);

  const dotColor =
    node.status === 'streaming'
      ? palette.accent
      : node.status === 'error'
        ? palette.danger
        : palette.dim;
  ctx.beginPath();
  ctx.arc(x + CARD_PAD_X + 4, y + HEADER_HEIGHT / 2, 4, 0, Math.PI * 2);
  ctx.fillStyle = dotColor;
  ctx.fill();

  // 标题 + 标签（右对齐）
  ctx.textBaseline = 'middle';
  const tags: Array<{ text: string; kind: 'root' | 'branch' }> = [];
  if (root) tags.push({ text: '根', kind: 'root' });
  const childCount = node.childrenIds.length;
  if (childCount > 0) tags.push({ text: childCount + ' 分支', kind: 'branch' });

  ctx.font = FONT_TAG;
  const tagGap = 6;
  const tagPads = 6;
  const tagWidths = tags.map((tag) => Math.ceil(ctx.measureText(tag.text).width) + tagPads * 2);
  const tagsTotal = tagWidths.reduce((sum, w) => sum + w + tagGap, 0);

  const titleX = x + CARD_PAD_X + 16;
  const titleMaxWidth = width - (titleX - x) - CARD_PAD_X - tagsTotal;
  ctx.font = FONT_TITLE;
  ctx.fillStyle = palette.text;
  const title = node.title || node.userText.slice(0, 24) || '新的问题';
  ctx.fillText(ellipsize(ctx, title, Math.max(0, titleMaxWidth)), titleX, y + HEADER_HEIGHT / 2);

  let tagX = x + width - CARD_PAD_X - tagsTotal + tagGap;
  ctx.font = FONT_TAG;
  for (let i = 0; i < tags.length; i += 1) {
    const tag = tags[i];
    const tagWidth = tagWidths[i];
    roundRectPath(ctx, tagX, y + HEADER_HEIGHT / 2 - 9, tagWidth, 18, 6);
    ctx.fillStyle = tag.kind === 'root' ? palette.accentSoft : 'rgba(139, 148, 158, 0.16)';
    ctx.fill();
    ctx.fillStyle = tag.kind === 'root' ? palette.accent : palette.dim;
    ctx.fillText(tag.text, tagX + tagPads, y + HEADER_HEIGHT / 2);
    tagX += tagWidth + tagGap;
  }

  // 正文：提问与回答
  ctx.textBaseline = 'top';
  let ty = y + HEADER_HEIGHT + BODY_TOP;
  ctx.font = FONT_Q;
  ctx.fillStyle = palette.text;
  for (const line of card.metrics.q.lines) {
    ctx.fillText(line, x + CARD_PAD_X, ty);
    ty += LINE_Q;
  }

  ty += Q_GAP;
  ctx.font = FONT_A;
  const errorAnswer = node.status === 'error' && !node.assistantText.trim();
  ctx.fillStyle = errorAnswer ? palette.danger : node.status === 'streaming' ? palette.accent : palette.dim;
  for (const line of card.metrics.a.lines) {
    ctx.fillText(line, x + CARD_PAD_X, ty);
    ty += LINE_A;
  }

  // 图片缩略图（最多 3 张）
  if (node.userImageIds.length > 0 || images.length > 0) {
    ty += GAP;
    const maxCount = 3;
    const count = Math.min(images.length, maxCount);
    for (let i = 0; i < count; i += 1) {
      drawCoverImage(ctx, images[i], x + CARD_PAD_X + i * (IMAGE_SIZE + GAP), ty, IMAGE_SIZE);
    }
    const rest = node.userImageIds.length - count;
    if (rest > 0) {
      const chipX = x + CARD_PAD_X + count * (IMAGE_SIZE + GAP);
      roundRectPath(ctx, chipX, ty, IMAGE_SIZE, IMAGE_SIZE, 8);
      ctx.fillStyle = palette.header;
      ctx.fill();
      ctx.font = FONT_FOOTER;
      ctx.fillStyle = palette.dim;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('+' + rest, chipX + IMAGE_SIZE / 2, ty + IMAGE_SIZE / 2);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
    }
  }

  // 页脚：模型 / token 用量
  const footerY = y + height - FOOTER_HEIGHT;
  ctx.strokeStyle = palette.border;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x, footerY);
  ctx.lineTo(x + width, footerY);
  ctx.stroke();

  ctx.font = FONT_FOOTER;
  ctx.textBaseline = 'middle';
  ctx.fillStyle = palette.dim;
  const model = node.model || '未知模型';
  ctx.fillText(ellipsize(ctx, model, width * 0.5), x + CARD_PAD_X, footerY + FOOTER_HEIGHT / 2);
  if (node.usage) {
    const total = node.usage.promptTokens + node.usage.completionTokens;
    const usageText = total >= 1000 ? (total / 1000).toFixed(1) + 'k tokens' : total + ' tokens';
    ctx.textAlign = 'right';
    ctx.fillText(usageText, x + width - CARD_PAD_X, footerY + FOOTER_HEIGHT / 2);
    ctx.textAlign = 'left';
  }

  ctx.restore();

  roundRectPath(ctx, x, y, width, height, CARD_RADIUS);
  ctx.strokeStyle = root ? palette.accent : palette.border;
  ctx.lineWidth = root ? 1.8 : 1;
  ctx.stroke();
}

function drawBanner(
  ctx: CanvasRenderingContext2D,
  conversation: Conversation,
  nodeCount: number,
  contentWidth: number,
  palette: Palette,
): { height: number; titleLines: number } {
  const title = conversation.title || '新的对话';
  ctx.textBaseline = 'top';

  ctx.font = FONT_BANNER;
  const titleWrapped = wrapText(ctx, title, contentWidth - 18, 2);
  let y = GLOBAL_MARGIN;
  const titleBlockHeight = titleWrapped.lines.length * 36;

  roundRectPath(ctx, GLOBAL_MARGIN, y + 5, 5, Math.max(16, titleBlockHeight - 10), 2.5);
  ctx.fillStyle = palette.accent;
  ctx.fill();

  ctx.fillStyle = palette.text;
  for (const line of titleWrapped.lines) {
    ctx.fillText(line, GLOBAL_MARGIN + 18, y);
    y += 36;
  }

  y += 2;
  const exportedAt = new Date().toLocaleString('zh-CN', { hour12: false });
  const subtitle = '导出时间 ' + exportedAt + ' ｜ ' + nodeCount + ' 个节点 ｜ ' + (conversation.model || 'deepseek');
  ctx.font = FONT_SUBTITLE;
  ctx.fillStyle = palette.dim;
  ctx.fillText(ellipsize(ctx, subtitle, contentWidth), GLOBAL_MARGIN + 18, y);
  y += 22;

  return { height: y - GLOBAL_MARGIN + 28, titleLines: titleWrapped.lines.length };
}

/* ---------------- 导出入口 ---------------- */

function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('长图生成失败：画布过大或内存不足'));
    }, 'image/png');
  });
}

/** 导出单个会话的整棵分支树为长图 PNG（保存到系统下载目录） */
export async function exportConversationImage(conversationId: string): Promise<ExportImageResult> {
  const conversation = await db.conversations.get(conversationId);
  if (!conversation) throw new Error('会话不存在或已被删除');
  const nodes = await db.nodes.where('conversationId').equals(conversationId).toArray();

  const measureCanvas = document.createElement('canvas');
  const measureCtx = measureCanvas.getContext('2d');
  if (!measureCtx) throw new Error('当前环境不支持 Canvas');

  const palette = currentPalette();
  const images = await loadNodeImages(nodes);
  const metrics = measureCards(measureCtx, nodes, images);
  const placed = placeCards(nodes, metrics);

  const contentWidth = Math.max(720, placed.width) - GLOBAL_MARGIN * 2;
  const banner = drawBannerPreview(measureCtx, conversation, nodes.length, contentWidth, palette);
  const graphOffsetY = GLOBAL_MARGIN + banner.height;
  const totalWidth = Math.max(720, placed.width);
  const totalHeight = nodes.length
    ? graphOffsetY + placed.height
    : graphOffsetY + 120;

  // 2x 输出；超大图等比降采样，避免 canvas 尺寸/面积超限
  let scale = DENSITY;
  if (
    totalWidth * scale > MAX_CANVAS_DIMENSION ||
    totalHeight * scale > MAX_CANVAS_DIMENSION ||
    totalWidth * totalHeight * scale * scale > MAX_CANVAS_AREA
  ) {
    scale = Math.min(
      MAX_CANVAS_DIMENSION / Math.max(1, totalWidth),
      MAX_CANVAS_DIMENSION / Math.max(1, totalHeight),
      Math.sqrt(MAX_CANVAS_AREA / Math.max(1, totalWidth * totalHeight)),
    );
    scale = Math.max(MIN_SCALE, Math.min(DENSITY, scale));
  }

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(totalWidth * scale));
  canvas.height = Math.max(1, Math.round(totalHeight * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('当前环境不支持 Canvas');
  ctx.scale(scale, scale);

  ctx.fillStyle = palette.bg;
  ctx.fillRect(0, 0, totalWidth, totalHeight);

  // 横幅（同一套坐标，绘制第二遍）
  drawBanner(ctx, conversation, nodes.length, contentWidth, palette);

  // 图形整体下移，给标题留出空间
  const offsetY = graphOffsetY - GLOBAL_MARGIN;
  ctx.save();
  ctx.translate(0, offsetY);
  if (placed.cards.length) {
    drawEdges(ctx, placed.cards, palette);
    for (const card of placed.cards) {
      drawCard(ctx, card, palette, images.get(card.node.id) ?? []);
    }
  } else {
    ctx.font = FONT_EMPTY;
    ctx.fillStyle = palette.dim;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('（暂无节点）', totalWidth / 2, GLOBAL_MARGIN + 60);
    ctx.textAlign = 'left';
  }
  ctx.restore();

  const blob = await canvasToBlob(canvas);
  const filename = 'branch-chat-' + safeName(conversation.title) + '-' + stamp() + '.png';
  const result: ExportImageResult = {
    filename,
    width: canvas.width,
    height: canvas.height,
    nodes: nodes.length,
    bytes: blob.size,
  };

  await saveBlob(blob, filename);

  // 尽早释放大画布占用的内存
  canvas.width = 0;
  canvas.height = 0;
  return result;
}

/** 在测量画布上预先算好横幅高度（不落盘），真正绘制时再画一遍 */
function drawBannerPreview(
  ctx: CanvasRenderingContext2D,
  conversation: Conversation,
  nodeCount: number,
  contentWidth: number,
  palette: Palette,
): { height: number } {
  ctx.save();
  const result = drawBanner(ctx, conversation, nodeCount, contentWidth, palette);
  ctx.restore();
  return { height: result.height };
}
