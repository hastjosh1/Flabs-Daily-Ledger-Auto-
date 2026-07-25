package com.accuratelab.dailyledger;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.text.InputType;
import android.view.Menu;
import android.view.MenuItem;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.EditText;
import android.widget.Toast;

/**
 * Daily Ledger — Android wrapper.
 *
 * The whole ledger UI is the same web app the lab PC serves. This activity is a
 * thin WebView that points at the lab PC's Daily Ledger server on the local
 * network (e.g. http://192.168.1.50:8787/), so on the same Wi-Fi the phone gets
 * the live auto-import, auto-save and (via the JS bridge below) new-patient
 * notifications. If no server URL is set yet, it shows the bundled offline copy
 * and offers to set one.
 *
 * Framework-only: no AndroidX. Dialogs/notifications use platform classes.
 */
public class MainActivity extends Activity {

    private static final String PREFS = "ledger_prefs";
    private static final String KEY_URL = "server_url";
    private static final String OFFLINE_URL = "file:///android_asset/DailyLedger.html";
    private static final String CHANNEL_ID = "new_patients";

    private static final int MENU_SET_URL = 1;
    private static final int MENU_RELOAD = 2;
    private static final int MENU_OFFLINE = 3;

    private WebView web;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        web = new WebView(this);
        setContentView(web);

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);

        web.addJavascriptInterface(new Bridge(), "AndroidBridge");
        web.setWebChromeClient(new WebChromeClient());
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                return false; // keep navigation inside the app
            }

            @Override
            public void onReceivedError(WebView v, WebResourceRequest req, WebResourceError err) {
                if (req.isForMainFrame()) showErrorPage();
            }
        });

        createNotificationChannel();
        maybeRequestNotifPermission();

        String url = prefs().getString(KEY_URL, "");
        if (url.isEmpty()) {
            loadTarget(OFFLINE_URL);
            promptForUrl(true);
        } else {
            loadTarget(url);
        }
    }

    /** Load a URL and reflect where we're pointed in the action-bar subtitle. */
    private void loadTarget(String url) {
        if (getActionBar() != null) {
            if (OFFLINE_URL.equals(url)) {
                getActionBar().setSubtitle("Offline copy");
            } else {
                String host = url.replaceFirst("^https?://", "").replaceAll("/.*$", "");
                getActionBar().setSubtitle("Connected: " + host);
            }
        }
        web.loadUrl(url);
    }

    private SharedPreferences prefs() {
        return getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    @Override
    public void onBackPressed() {
        if (web.canGoBack()) {
            web.goBack();
        } else {
            super.onBackPressed();
        }
    }

    @Override
    public boolean onCreateOptionsMenu(Menu menu) {
        MenuItem server = menu.add(0, MENU_SET_URL, 0, "Server URL");
        server.setShowAsAction(MenuItem.SHOW_AS_ACTION_IF_ROOM | MenuItem.SHOW_AS_ACTION_WITH_TEXT);
        MenuItem reload = menu.add(0, MENU_RELOAD, 1, "Reconnect / Reload");
        reload.setShowAsAction(MenuItem.SHOW_AS_ACTION_NEVER);
        menu.add(0, MENU_OFFLINE, 2, "Use offline copy");
        return true;
    }

    @Override
    public boolean onOptionsItemSelected(MenuItem item) {
        int id = item.getItemId();
        if (id == MENU_SET_URL) {
            promptForUrl(false);
            return true;
        } else if (id == MENU_RELOAD) {
            reconnect();
            return true;
        } else if (id == MENU_OFFLINE) {
            loadTarget(OFFLINE_URL);
            return true;
        }
        return super.onOptionsItemSelected(item);
    }

    private void promptForUrl(final boolean firstRun) {
        final EditText input = new EditText(this);
        input.setInputType(InputType.TYPE_TEXT_VARIATION_URI);
        String cur = prefs().getString(KEY_URL, "");
        input.setText(cur.isEmpty() ? "http://192.168.1.50:8787/" : cur);

        new AlertDialog.Builder(this)
                .setTitle("Lab server URL")
                .setMessage("Enter the address shown by the Daily Ledger server on the lab PC, "
                        + "for example http://192.168.1.50:8787/  (phone and PC must be on the same Wi-Fi).")
                .setView(input)
                .setPositiveButton("Connect", (dialog, which) -> {
                    String url = input.getText().toString().trim();
                    if (!url.isEmpty()) {
                        if (!url.startsWith("http://") && !url.startsWith("https://")) {
                            url = "http://" + url;
                        }
                        prefs().edit().putString(KEY_URL, url).apply();
                        loadTarget(url);
                    }
                })
                .setNegativeButton(firstRun ? "Use offline" : "Cancel",
                        firstRun ? (d, w) -> loadTarget(OFFLINE_URL) : null)
                .show();
    }

    /** Reload the saved server URL (or offline copy if none set). */
    private void reconnect() {
        String url = prefs().getString(KEY_URL, "");
        loadTarget(url.isEmpty() ? OFFLINE_URL : url);
    }

    private void showErrorPage() {
        String btn = "display:inline-block;margin:6px 8px 6px 0;padding:12px 18px;border-radius:10px;"
                + "background:#0A5647;color:#fff;text-decoration:none;font-weight:600;border:none;font-size:15px";
        String btn2 = btn.replace("#0A5647", "#5a635c");
        String html = "<html><head><meta name='viewport' content='width=device-width,initial-scale=1'>"
                + "</head><body style='font-family:sans-serif;padding:24px;color:#333;line-height:1.55'>"
                + "<h2 style='color:#0A5647'>Can't reach the lab server</h2>"
                + "<p>Check that the phone and the lab PC are on the <b>same Wi-Fi</b>, the "
                + "<b>Daily Ledger server</b> is running on the PC, and the address is right.</p>"
                + "<div style='margin-top:18px'>"
                + "<button onclick='AndroidBridge.openSettings()' style='" + btn + "'>Change server URL</button>"
                + "<button onclick='AndroidBridge.reconnect()' style='" + btn + "'>Retry</button>"
                + "<button onclick='AndroidBridge.goOffline()' style='" + btn2 + "'>Open offline copy</button>"
                + "</div>"
                + "<p style='margin-top:20px;color:#777'>You can also use the menu (⋮, top-right) any time.</p>"
                + "</body></html>";
        web.loadDataWithBaseURL(null, html, "text/html", "utf-8", null);
    }

    /* ---- native new-patient notification, called from the ledger's JS ---- */

    private void createNotificationChannel() {
        NotificationChannel ch = new NotificationChannel(
                CHANNEL_ID, "New patients", NotificationManager.IMPORTANCE_HIGH);
        ch.setDescription("Fires when a new patient is auto-imported from Flabs.");
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (nm != null) {
            nm.createNotificationChannel(ch);
        }
    }

    private void maybeRequestNotifPermission() {
        if (Build.VERSION.SDK_INT >= 33) {
            if (checkSelfPermission("android.permission.POST_NOTIFICATIONS")
                    != PackageManager.PERMISSION_GRANTED) {
                requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, 1);
            }
        }
    }

    /** Exposed to the web page as window.AndroidBridge. */
    class Bridge {
        @JavascriptInterface
        public void openSettings() {
            runOnUiThread(() -> promptForUrl(false));
        }

        @JavascriptInterface
        public void reconnect() {
            runOnUiThread(MainActivity.this::reconnect);
        }

        @JavascriptInterface
        public void goOffline() {
            runOnUiThread(() -> loadTarget(OFFLINE_URL));
        }

        @JavascriptInterface
        public void onNewPatients(final String title, final String body) {
            runOnUiThread(() -> {
                try {
                    Notification n = new Notification.Builder(MainActivity.this, CHANNEL_ID)
                            .setContentTitle(title == null || title.isEmpty() ? "New patient added" : title)
                            .setContentText(body == null ? "" : body)
                            .setSmallIcon(android.R.drawable.stat_notify_more)
                            .setAutoCancel(true)
                            .build();
                    NotificationManager nm = getSystemService(NotificationManager.class);
                    if (nm != null) {
                        nm.notify((int) (System.currentTimeMillis() & 0x0fffffff), n);
                    }
                } catch (Exception e) {
                    Toast.makeText(MainActivity.this,
                            "New patient: " + body, Toast.LENGTH_SHORT).show();
                }
            });
        }
    }
}
