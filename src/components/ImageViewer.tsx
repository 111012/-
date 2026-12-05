import { useCallback, useEffect, useRef, useState } from 'react';
import type { Attachment } from '../types';
import { IconChevronLeft, IconChevronRight, IconClose } from './icons';
import './components.css';

export interface ImageViewerProps {
  images: Attachment[];
  startIndex?: number;
  onClose: () => void;
}

const MIN_SCALE = 1;
const MAX_SCALE = 4;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** 全屏图片查看：双指缩放、拖动、左右滑动切换 */
export function ImageViewer({ images, startIndex = 0, onClose }: ImageViewerProps) {
  const total = images.length;
  const [index, setIndex] = useState(() => clamp(startIndex, 0, Math.max(0, total - 1)));
  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [swipeX, setSwipeX] = useState(0);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef({
    dragging: false,
    moved: false,
    startX: 0,
    startY: 0,
    baseX: 0,
    baseY: 0,
    baseScale: 1,
    pinchDist: 0,
    pinchScale: 1,
    lastTap: 0,
  });

  const reset = useCallback(() => {
    setScale(1);
    setOffset({ x: 0, y: 0 });
    setSwipeX(0);
  }, []);

  useEffect(() => {
    reset();
  }, [index, reset]);

  const go = useCallback(
    (dir: -1 | 1) => {
      if (total <= 1) return;
      setIndex((prev) => (prev + dir + total) % total);
    },
    [total],
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
      if (event.key === 'ArrowLeft') go(-1);
      if (event.key === 'ArrowRight') go(1);
    };
    window.addEventListener('keydown', onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [go, onClose]);

  const pointerDistance = (): number => {
    const list = Array.from(pointers.current.values());
    if (list.length < 2) return 0;
    const dx = list[0].x - list[1].x;
    const dy = list[0].y - list[1].y;
    return Math.hypot(dx, dy);
  };

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const g = gesture.current;
    if (pointers.current.size === 2) {
      g.pinchDist = pointerDistance();
      g.pinchScale = scale;
      g.dragging = false;
      return;
    }
    g.dragging = true;
    g.moved = false;
    g.startX = event.clientX;
    g.startY = event.clientY;
    g.baseX = offset.x;
    g.baseY = offset.y;
    g.baseScale = scale;
  };

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!pointers.current.has(event.pointerId)) return;
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const g = gesture.current;

    if (pointers.current.size >= 2) {
      const dist = pointerDistance();
      if (g.pinchDist > 0) {
        const next = clamp((dist / g.pinchDist) * g.pinchScale, MIN_SCALE, MAX_SCALE);
        setScale(next);
      }
      return;
    }

    const dx = event.clientX - g.startX;
    const dy = event.clientY - g.startY;
    if (!g.moved && Math.hypot(dx, dy) > 6) g.moved = true;
    if (scale > 1.02) {
      setOffset({ x: g.baseX + dx, y: g.baseY + dy });
    } else {
      setSwipeX(dx);
    }
  };

  const endPointer = (event: React.PointerEvent<HTMLDivElement>) => {
    pointers.current.delete(event.pointerId);
    const g = gesture.current;
    if (pointers.current.size > 0) return;
    const dx = event.clientX - g.startX;
    const dy = event.clientY - g.startY;
    g.dragging = false;

    if (scale <= 1.02) {
      setSwipeX(0);
      if (g.moved && Math.abs(dx) > 56 && Math.abs(dx) > Math.abs(dy) * 1.4) {
        go(dx < 0 ? 1 : -1);
        return;
      }
      const now = Date.now();
      if (!g.moved && now - g.lastTap < 280) {
        setScale(2.4);
        g.lastTap = 0;
        return;
      }
      g.lastTap = now;
    } else {
      setOffset((prev) => {
        if (scale <= MIN_SCALE) return { x: 0, y: 0 };
        return prev;
      });
    }
  };

  if (!total) return null;
  const image: Attachment | undefined = images[Math.min(index, total - 1)];
  if (!image) return null;

  return (
    <div className="iv-mask" role="dialog" aria-modal="true" aria-label="查看图片">
      <div className="iv-top">
        <span className="iv-counter">
          {index + 1} / {total}
        </span>
        <button type="button" className="icon-btn iv-close" onClick={onClose} aria-label="关闭">
          <IconClose />
        </button>
      </div>

      <div
        className="iv-stage"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endPointer}
        onPointerCancel={endPointer}
      >
        <img
          className="iv-image"
          src={image.dataUrl}
          alt={'图片 ' + (index + 1)}
          draggable={false}
          style={{
            transform: 'translate(' + (offset.x + swipeX) + 'px,' + offset.y + 'px) scale(' + scale + ')',
            transition: gesture.current.dragging ? 'none' : 'transform 0.2s ease',
          }}
        />
      </div>

      {total > 1 ? (
        <>
          <button
            type="button"
            className="iv-nav iv-prev"
            onClick={() => go(-1)}
            aria-label="上一张"
          >
            <IconChevronLeft />
          </button>
          <button
            type="button"
            className="iv-nav iv-next"
            onClick={() => go(1)}
            aria-label="下一张"
          >
            <IconChevronRight />
          </button>
        </>
      ) : null}
    </div>
  );
}
