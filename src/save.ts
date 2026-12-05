import { isNative, saveFileNative } from './native';
import { toast } from './components/Toast';

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error ?? new Error('读取文件失败'));
    reader.readAsDataURL(blob);
  });
}

function downloadInBrowser(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  window.setTimeout(() => {
    link.remove();
    URL.revokeObjectURL(url);
  }, 1500);
}

/**
 * 保存文件：原生环境写入系统「下载」目录（MediaStore，无需权限），
 * 浏览器环境走 <a download>。失败时静默回退到浏览器下载。
 */
export async function saveBlob(blob: Blob, filename: string): Promise<void> {
  const mime = blob.type || 'application/octet-stream';
  if (isNative()) {
    try {
      const dataUrl = await blobToDataUrl(blob);
      const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
      const saved = await saveFileNative(filename, base64, mime);
      if (saved) {
        toast('已保存到 ' + (saved.path || '下载目录'), 'success');
        return;
      }
    } catch (err) {
      console.warn('[save] 原生保存失败，回退浏览器下载', err);
    }
  }
  downloadInBrowser(blob, filename);
  if (!isNative()) toast('已开始下载 ' + filename, 'success');
}
