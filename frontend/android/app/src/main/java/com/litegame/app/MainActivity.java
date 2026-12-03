package com.litegame.app;

import android.os.Bundle;
import android.view.View;
import android.view.Window;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import android.webkit.WebView;
import android.webkit.WebSettings;
import android.webkit.CookieManager;
import android.os.Build;
import android.content.pm.ActivityInfo;
import android.webkit.ServiceWorkerController;
import android.webkit.ServiceWorkerClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.graphics.Color;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

public class MainActivity extends BridgeActivity {
    private static boolean isGameImmersive = false;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(FullScreenPlugin.class);
        super.onCreate(savedInstanceState);
        getWindow().setBackgroundDrawableResource(android.R.color.black);
        WebView.setWebContentsDebuggingEnabled(true);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            try {
                ServiceWorkerController swController = ServiceWorkerController.getInstance();
                swController.setServiceWorkerClient(new ServiceWorkerClient() {
                    @Override
                    public WebResourceResponse shouldInterceptRequest(WebResourceRequest request) {
                        // 始终放行网络请求，严禁跨游戏旧 ServiceWorker 拦截离线缓存导致黑屏
                        return null;
                    }
                });
            } catch (Exception e) {
                e.printStackTrace();
            }
        }

        if (getBridge() != null && getBridge().getWebView() != null) {
            WebView webView = getBridge().getWebView();
            webView.setBackgroundColor(Color.TRANSPARENT);
            WebSettings settings = webView.getSettings();
            settings.setDomStorageEnabled(true);
            settings.setDatabaseEnabled(true);
            settings.setAllowFileAccess(true);
            settings.setAllowContentAccess(true);
            settings.setMediaPlaybackRequiresUserGesture(false);
            settings.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
            settings.setCacheMode(WebSettings.LOAD_NO_CACHE); // 👈 核心防御：强制 WebView 始终跳过本地损坏/投毒的 HTTP 磁盘缓存，确保每次请求均如首发般正常
            CookieManager.getInstance().setAcceptThirdPartyCookies(webView, true);
        }
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus && isGameImmersive) {
            applyImmersiveMode(true);
        }
    }

    public void applyImmersiveMode(boolean immersive) {
        runOnUiThread(() -> {
            Window window = getWindow();
            if (window == null) return;
            View decorView = window.getDecorView();
            WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(window, decorView);

            if (immersive) {
                if (controller != null) {
                    controller.hide(WindowInsetsCompat.Type.systemBars());
                    controller.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                }
                decorView.setSystemUiVisibility(
                    View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                    | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                    | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                    | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                    | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                    | View.SYSTEM_UI_FLAG_FULLSCREEN
                );
            } else {
                if (controller != null) {
                    controller.show(WindowInsetsCompat.Type.systemBars());
                }
                decorView.setSystemUiVisibility(View.SYSTEM_UI_FLAG_VISIBLE);
            }
        });
    }

    @CapacitorPlugin(name = "FullScreen")
    public static class FullScreenPlugin extends Plugin {
        @PluginMethod
        public void enterImmersive(PluginCall call) {
            MainActivity.isGameImmersive = true;
            MainActivity activity = (MainActivity) getActivity();
            if (activity != null) {
                activity.applyImmersiveMode(true);
            }
            call.resolve();
        }

        @PluginMethod
        public void exitImmersive(PluginCall call) {
            MainActivity.isGameImmersive = false;
            MainActivity activity = (MainActivity) getActivity();
            if (activity != null) {
                activity.applyImmersiveMode(false);
            }
            call.resolve();
        }

        @PluginMethod
        public void setOrientation(PluginCall call) {
            String orientation = call.getString("orientation", "unspecified");
            MainActivity activity = (MainActivity) getActivity();
            if (activity != null) {
                activity.runOnUiThread(() -> {
                    try {
                        if ("landscape".equalsIgnoreCase(orientation)) {
                            // 开启感应器横屏（支持正横/反横，带来最佳掌机与平板手感）
                            activity.setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
                        } else if ("portrait".equalsIgnoreCase(orientation)) {
                            activity.setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT);
                        } else {
                            activity.setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
                        }
                    } catch (Exception e) {
                        e.printStackTrace();
                    }
                    call.resolve();
                });
            } else {
                call.resolve();
            }
        }

        @PluginMethod
        public void clearCache(PluginCall call) {
            MainActivity activity = (MainActivity) getActivity();
            if (activity != null) {
                activity.runOnUiThread(() -> {
                    try {
                        if (activity.getBridge() != null && activity.getBridge().getWebView() != null) {
                            WebView webView = activity.getBridge().getWebView();
                            webView.clearCache(true);
                        }
                    } catch (Exception e) {
                        e.printStackTrace();
                    }
                    call.resolve();
                });
            } else {
                call.resolve();
            }
        }
    }
}
