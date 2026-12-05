package com.branchchat.app;

import android.content.ContentValues;
import android.graphics.Color;
import android.net.Uri;
import android.os.Environment;
import android.provider.MediaStore;
import android.graphics.Rect;
import android.os.Build;
import android.view.View;
import android.view.WindowManager;
import android.webkit.WebView;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.List;

@CapacitorPlugin(name = "NativeShell")
public class NativeShellPlugin extends Plugin {

    private boolean gestureExclusionEnabled = true;
    private float edgeDp = 24f;

    @PluginMethod
    public void setTheme(PluginCall call) {
        boolean dark = call.getBoolean("dark", true);
        getActivity().runOnUiThread(() -> {
            if (getActivity() instanceof MainActivity) {
                ((MainActivity) getActivity()).applyWindowTheme(dark);
            }
            WebView webView = getBridge().getWebView();
            if (webView != null) {
                webView.setBackgroundColor(Color.parseColor(dark ? "#0d1117" : "#f6f7f9"));
            }
        });
        call.resolve();
    }

    @PluginMethod
    public void setGestureExclusion(PluginCall call) {
        gestureExclusionEnabled = call.getBoolean("enabled", true);
        Double edge = call.getDouble("edgeDp");
        if (edge != null && edge > 0) edgeDp = edge.floatValue();
        getActivity().runOnUiThread(this::applyExclusion);
        call.resolve();
    }

    @PluginMethod
    public void keepScreenOn(PluginCall call) {
        boolean on = call.getBoolean("on", true);
        getActivity().runOnUiThread(() -> {
            if (on) {
                getActivity().getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            } else {
                getActivity().getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            }
        });
        call.resolve();
    }

    /** 把 base64 文件写入系统「下载」目录（Android 10+ 走 MediaStore，无需存储权限） */
    @PluginMethod
    public void saveFile(PluginCall call) {
        final String filename = call.getString("filename");
        final String base64 = call.getString("data");
        final String mime = call.getString("mime", "application/octet-stream");
        if (filename == null || filename.isEmpty() || base64 == null) {
            call.reject("filename/data is required");
            return;
        }
        final String safeName = filename.replaceAll("[\\\\/:*?\"<>|]", "-");
        new Thread(() -> {
            try {
                byte[] bytes = android.util.Base64.decode(base64, android.util.Base64.DEFAULT);
                String displayPath;
                Uri uri = null;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ContentValues values = new ContentValues();
                    values.put(MediaStore.Downloads.DISPLAY_NAME, safeName);
                    values.put(MediaStore.Downloads.MIME_TYPE, mime);
                    values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
                    uri = getContext().getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                    if (uri == null) throw new IllegalStateException("无法创建下载文件");
                    try (OutputStream os = getContext().getContentResolver().openOutputStream(uri)) {
                        if (os == null) throw new IllegalStateException("无法打开输出流");
                        os.write(bytes);
                        os.flush();
                    }
                    displayPath = "Download/" + safeName;
                } else {
                    File dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
                    if (!dir.exists() && !dir.mkdirs()) throw new IllegalStateException("无法创建下载目录");
                    File out = new File(dir, safeName);
                    try (FileOutputStream fos = new FileOutputStream(out)) {
                        fos.write(bytes);
                    }
                    displayPath = out.getAbsolutePath();
                }
                JSObject ret = new JSObject();
                ret.put("path", displayPath);
                if (uri != null) ret.put("uri", uri.toString());
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("保存失败: " + e.getMessage());
            }
        }).start();
    }

    @PluginMethod
    public void getInfo(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("platform", "android");
        ret.put("sdkInt", Build.VERSION.SDK_INT);
        ret.put("edgeExclusionDp", edgeDp);
        call.resolve(ret);
    }

    private void applyExclusion() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return;
        View root = getActivity().getWindow().getDecorView();
        int width = root.getWidth();
        int height = root.getHeight();
        if (width <= 0 || height <= 0) return;
        if (!gestureExclusionEnabled) {
            root.setSystemGestureExclusionRects(new ArrayList<>());
            return;
        }
        int edge = (int) (edgeDp * getActivity().getResources().getDisplayMetrics().density);
        List<Rect> rects = new ArrayList<>(2);
        rects.add(new Rect(0, 0, edge, height));
        rects.add(new Rect(width - edge, 0, width, height));
        root.setSystemGestureExclusionRects(rects);
    }
}