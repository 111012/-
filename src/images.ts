import { Capacitor } from '@capacitor/core';
import { Camera, type MediaResult } from '@capacitor/camera';
import type { Attachment } from './types';
import { loadSettings, uid } from './db';

export interface CompressOptions {
  maxEdge: number;
  quality: number;
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('图片读取失败'));
    reader.readAsDataURL(blob);
  });
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('图片解码失败'));
    img.src = src;
  });
}

/** 把图片缩放、重编码为 JPEG，控制上传体积与 token 成本 */
export async function compressImage(
  blob: Blob,
  opts: CompressOptions,
): Promise<Attachment> {
  const dataUrl = await blobToDataUrl(blob);
  const img = await loadImage(dataUrl);
  const maxEdge = Math.max(64, opts.maxEdge);
  const scale = Math.min(1, maxEdge / Math.max(img.naturalWidth, img.naturalHeight));
  const width = Math.max(1, Math.round(img.naturalWidth * scale));
  const height = Math.max(1, Math.round(img.naturalHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('无法创建画布');
  ctx.drawImage(img, 0, 0, width, height);

  const out = canvas.toDataURL('image/jpeg', Math.min(0.95, Math.max(0.3, opts.quality)));
  const base64 = out.slice(out.indexOf(',') + 1);
  return {
    id: uid('img-'),
    mime: 'image/jpeg',
    width,
    height,
    bytes: Math.round((base64.length * 3) / 4),
    dataUrl: out,
    createdAt: Date.now(),
  };
}

async function mediaToBlob(media: MediaResult): Promise<Blob | null> {
  const src = media.webPath || media.uri;
  if (src) {
    try {
      const res = await fetch(src);
      const blob = await res.blob();
      if (blob.size > 0) return blob;
    } catch {
      /* 回退到 thumbnail */
    }
  }
  if (media.thumbnail) {
    const prefix = media.thumbnail.startsWith('data:')
      ? ''
      : 'data:image/jpeg;base64,';
    try {
      const res = await fetch(prefix + media.thumbnail);
      return await res.blob();
    } catch {
      return null;
    }
  }
  return null;
}

export interface PickOptions extends CompressOptions {
  limit: number;
  source?: 'gallery' | 'camera';
}

function pickViaFileInput(limit: number): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.multiple = limit > 1;
    input.style.display = 'none';
    document.body.appendChild(input);
    let settled = false;
    const finish = (files: File[]) => {
      if (settled) return;
      settled = true;
      input.remove();
      resolve(files.slice(0, limit));
    };
    input.onchange = () => finish(Array.from(input.files ?? []));
    window.addEventListener(
      'focus',
      () => {
        window.setTimeout(() => finish(Array.from(input.files ?? [])), 600);
      },
      { once: true },
    );
    input.click();
  });
}

/** 选图（相册多选或拍照），返回压缩后的附件；参数为数量上限，压缩参数取当前设置 */
export async function pickImages(limit = 9): Promise<Attachment[]> {
  const settings = await loadSettings();
  return pickImagesWith({ limit, maxEdge: settings.imageMaxEdge, quality: settings.imageQuality });
}

/** 高级入口：显式指定来源与压缩参数 */
export async function pickImagesWith(opts: PickOptions): Promise<Attachment[]> {
  const limit = Math.max(1, opts.limit);
  let blobs: Blob[] = [];

  if (Capacitor.isNativePlatform()) {
    if (opts.source === 'camera') {
      const media = await Camera.takePhoto({
        quality: 92,
        correctOrientation: true,
        editable: 'no',
        webUseInput: false,
      });
      const blob = await mediaToBlob(media);
      if (blob) blobs = [blob];
    } else {
      const res = await Camera.chooseFromGallery({ limit });
      const list = res.results ?? [];
      for (const media of list.slice(0, limit)) {
        const blob = await mediaToBlob(media);
        if (blob) blobs.push(blob);
      }
    }
  } else {
    const files = await pickViaFileInput(limit);
    blobs = files;
  }

  const out: Attachment[] = [];
  for (const blob of blobs) {
    try {
      out.push(
        await compressImage(blob, {
          maxEdge: opts.maxEdge,
          quality: opts.quality,
        }),
      );
    } catch {
      /* 单张失败跳过 */
    }
  }
  return out;
}