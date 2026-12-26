package app.gurtify;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.WindowInsets;
import android.webkit.*;
import android.widget.FrameLayout;
import java.io.ByteArrayInputStream;
import java.io.IOException;

public class MainActivity extends Activity {
    private static final String HOST = "appassets.androidplatform.net";
    static WebView web;
    private ValueCallback<Uri[]> picker;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        web = new WebView(this);
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.rgb(15, 16, 18));
        root.addView(web);
        // keep the page clear of the status bar, navigation bar and keyboard
        root.setOnApplyWindowInsetsListener((v, insets) -> {
            if (Build.VERSION.SDK_INT >= 30) {
                android.graphics.Insets i = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.ime());
                v.setPadding(i.left, i.top, i.right, i.bottom);
                return WindowInsets.CONSUMED;
            }
            v.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(),
                    insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
            return insets.consumeSystemWindowInsets();
        });
        setContentView(root);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        web.setBackgroundColor(Color.rgb(15, 16, 18));
        web.setRendererPriorityPolicy(WebView.RENDERER_PRIORITY_IMPORTANT, false);
        web.addJavascriptInterface(new Bridge(), "Android");

        web.setWebViewClient(new WebViewClient() {
            // serve the bundled files from a normal https address
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                if (!HOST.equals(u.getHost())) return null;
                String p = u.getPath() == null || u.getPath().equals("/") ? "index.html" : u.getPath().substring(1);
                String type = p.endsWith(".js") ? "text/javascript" : p.endsWith(".css") ? "text/css"
                        : p.endsWith(".png") ? "image/png" : p.endsWith(".html") ? "text/html" : "application/json";
                try {
                    return new WebResourceResponse(type, "utf-8", getAssets().open(p));
                } catch (IOException e) {
                    return new WebResourceResponse("text/plain", "utf-8", 404, "Not found", null,
                            new ByteArrayInputStream(new byte[0]));
                }
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (picker != null) picker.onReceiveValue(null);
                picker = callback;
                Intent i = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*");
                i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
                startActivityForResult(i, 1);
                return true;
            }
        });

        if (Build.VERSION.SDK_INT >= 33) requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 2);
        web.loadUrl("https://" + HOST + "/");
    }

    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        if (request != 1 || picker == null) return;
        Uri[] uris = null;
        if (result == RESULT_OK && data != null) {
            if (data.getClipData() != null) {
                uris = new Uri[data.getClipData().getItemCount()];
                for (int i = 0; i < uris.length; i++) uris[i] = data.getClipData().getItemAt(i).getUri();
            } else if (data.getData() != null) uris = new Uri[]{data.getData()};
        }
        picker.onReceiveValue(uris);
        picker = null;
    }

    // back leaves the app running so music keeps going
    @Override
    public void onBackPressed() { moveTaskToBack(true); }

    @Override
    protected void onDestroy() {
        stopService(new Intent(this, PlayerService.class));
        web.destroy();
        web = null;
        super.onDestroy();
    }

    // follows a SoundCloud share link to the page it points at
    private static String expand(String link) {
        try {
            for (int hop = 0; hop < 5; hop++) {
                java.net.URL url = new java.net.URL(link);
                if (!url.getProtocol().equals("https")) return "";
                if (!url.getHost().equalsIgnoreCase("on.soundcloud.com")) return link;
                java.net.HttpURLConnection c = (java.net.HttpURLConnection) url.openConnection();
                c.setInstanceFollowRedirects(false);
                c.setConnectTimeout(8000);
                c.setReadTimeout(8000);
                String to = c.getHeaderField("Location");
                c.disconnect();
                if (to == null) return "";
                link = new java.net.URL(url, to).toString();
            }
        } catch (IOException ignored) { }
        return "";
    }

    private class Bridge {
        @JavascriptInterface
        public void resolve(String link) {
            new Thread(() -> {
                String full = expand(link);
                runOnUiThread(() -> {
                    if (web != null) web.evaluateJavascript("gurtifyResolved(" + org.json.JSONObject.quote(full) + ")", null);
                });
            }).start();
        }

        @JavascriptInterface
        public void update(String title, String artist, String art, double duration, double position, boolean playing) {
            runOnUiThread(() -> {
                PlayerService.title = title;
                PlayerService.artist = artist;
                PlayerService.art = art;
                PlayerService.duration = (long) (duration * 1000);
                PlayerService.position = (long) (position * 1000);
                PlayerService.playing = playing;
                if (PlayerService.instance != null) PlayerService.instance.refresh();
                else if (playing) startForegroundService(new Intent(MainActivity.this, PlayerService.class));
            });
        }
    }
}
