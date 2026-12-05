import { Capacitor, registerPlugin } from '@capacitor/core';

interface NativeShellPlugin {
  setTheme(opts: { dark: boolean }): Promise<void>;
  setGestureExclusion(opts: { enabled: boolean; edgeDp?: number }): Promise<void>;
  keepScreenOn(opts: { on: boolean }): Promise<void>;
  getInfo(): Promise<{ platform: string; sdkInt: number; edgeExclusionDp: number }>;
  saveFile(opts: { filename: string; data: string; mime?: string }): Promise<{ path?: string; uri?: string }>;
}

const NativeShell = registerPlugin<NativeShellPlugin>('NativeShell');

export function isNative(): boolean {
  return Capacitor.isNativePlatform();
}

export async function setTheme(dark: boolean): Promise<void> {
  if (!isNative()) return;
  try {
    await NativeShell.setTheme({ dark });
  } catch {
    /* 插件缺失时静默降级 */
  }
}

export async function setGestureExclusion(enabled: boolean, edgeDp = 24): Promise<void> {
  if (!isNative()) return;
  try {
    await NativeShell.setGestureExclusion({ enabled, edgeDp });
  } catch {
    /* ignore */
  }
}

export async function keepScreenOn(on: boolean): Promise<void> {
  if (!isNative()) return;
  try {
    await NativeShell.keepScreenOn({ on });
  } catch {
    /* ignore */
  }
}

export interface NativeInfo {
  platform: string;
  sdkInt: number;
  edgeExclusionDp: number;
}

export async function getNativeInfo(): Promise<NativeInfo | null> {
  if (!isNative()) return null;
  try {
    return await NativeShell.getInfo();
  } catch {
    return null;
  }
}
export interface SavedFile {
  path?: string;
  uri?: string;
}

/** 原生把 base64 文件写入「下载」目录；浏览器环境返回 null */
export async function saveFileNative(filename: string, base64: string, mime: string): Promise<SavedFile | null> {
  if (!isNative()) return null;
  return await NativeShell.saveFile({ filename, data: base64, mime });
}
