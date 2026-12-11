package app.langclip.android;

import android.graphics.Color;
import android.os.Bundle;
import android.view.View;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.WebView;
import android.widget.Toast;

import androidx.activity.OnBackPressedCallback;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private static final long EXIT_WINDOW_MS = 2000L;
    private long lastBackPressAt = 0L;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        // Keep screen awake during video playback and shadowing practice.
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

        // Configure light system bars and safe insets (status bar, cutout, nav bar, keyboard).
        View content = findViewById(android.R.id.content);
        if (content != null) {
            content.setBackgroundColor(Color.WHITE);
            ViewCompat.setOnApplyWindowInsetsListener(content, (v, windowInsets) -> {
                Insets insets = windowInsets.getInsets(
                    WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.ime()
                );
                v.setPadding(insets.left, insets.top, insets.right, insets.bottom);
                return WindowInsetsCompat.CONSUMED;
            });
            ViewCompat.requestApplyInsets(content);
        }

        WindowInsetsControllerCompat controller =
            WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        if (controller != null) {
            controller.setAppearanceLightStatusBars(true);
            controller.setAppearanceLightNavigationBars(true);
        }

        configureWebView();
        registerBackHandler();
    }

    @Override
    public void onPause() {
        super.onPause();
        CookieManager.getInstance().flush();
    }

    private void configureWebView() {
        WebView webView = getBridge() != null ? getBridge().getWebView() : null;
        if (webView == null) {
            return;
        }
        webView.getSettings().setMediaPlaybackRequiresUserGesture(false);

        CookieManager cookieManager = CookieManager.getInstance();
        cookieManager.setAcceptCookie(true);
        cookieManager.setAcceptThirdPartyCookies(webView, true);
    }

    private void registerBackHandler() {
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                WebView webView = getBridge() != null ? getBridge().getWebView() : null;
                if (webView == null) {
                    handleExitConfirmation();
                    return;
                }

                String script =
                    "(function(){"
                        + "if(typeof window.__langclipBack==='function'){"
                        + "return window.__langclipBack()?'handled':'exit';"
                        + "}"
                        + "var ob=document.getElementById('ob');"
                        + "if(ob&&!ob.hidden){var obc=document.getElementById('ob-close');if(obc){obc.click();return 'handled';}}"
                        + "var ce=document.getElementById('cele');"
                        + "if(ce&&!ce.hidden){ce.hidden=true;return 'handled';}"
                        + "var wp=document.getElementById('word-pop');"
                        + "if(wp&&!wp.hidden){wp.hidden=true;return 'handled';}"
                        + "var sh=document.querySelector('.sheet-wrap:not([hidden])');"
                        + "if(sh){sh.hidden=true;return 'handled';}"
                        + "var act=document.querySelector('.screen.is-active');"
                        + "if(act&&act.id!=='s-home'&&typeof show==='function'){"
                        + "if((act.id==='s-verify'||act.id==='s-result'||act.id==='s-script')&&typeof S!=='undefined'&&S&&S.cur){show('s-play');}"
                        + "else if(act.id==='s-study'){show('s-deck');}"
                        + "else if(act.id==='s-deck'){show('s-notes');}"
                        + "else{show('s-home');}"
                        + "return 'handled';"
                        + "}"
                        + "return 'exit';"
                        + "})()";

                webView.evaluateJavascript(script, result -> {
                    if (result != null && result.contains("handled")) {
                        return;
                    }
                    handleExitConfirmation();
                });
            }
        });
    }

    private void handleExitConfirmation() {
        long now = System.currentTimeMillis();
        if (now - lastBackPressAt < EXIT_WINDOW_MS) {
            finish();
        } else {
            lastBackPressAt = now;
            Toast.makeText(MainActivity.this, "한 번 더 누르면 종료됩니다", Toast.LENGTH_SHORT).show();
        }
    }
}
