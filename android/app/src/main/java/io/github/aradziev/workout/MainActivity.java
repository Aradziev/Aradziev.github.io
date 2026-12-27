package io.github.aradziev.workout;

import android.Manifest;
import android.app.Activity;
import android.content.*;
import android.content.pm.PackageManager;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Bundle;
import android.provider.MediaStore;
import android.util.Log;
import android.view.*;
import android.webkit.*;
import android.widget.*;
import androidx.webkit.WebViewCompat;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.Set;
import org.json.JSONObject;

/** Shows the workout page and passes its rest timer to RestService. */
public class MainActivity extends Activity {
  static final String ORIGIN = "https://aradziev.github.io", HOME = ORIGIN + "/bench/";
  static boolean visible;
  private WebView web;
  private ValueCallback<Uri[]> picking;

  @Override protected void onCreate(Bundle b) {
    super.onCreate(b);
    web = new WebView(this);
    web.setBackgroundColor(getColor(R.color.bg));
    FrameLayout root = new FrameLayout(this);
    root.addView(web);
    root.setOnApplyWindowInsetsListener((v, in) -> {
      Insets i = in.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
      v.setPadding(i.left, i.top, i.right, i.bottom);
      return WindowInsets.CONSUMED;
    });
    setContentView(root);
    WebSettings s = web.getSettings();
    s.setJavaScriptEnabled(true);
    s.setDomStorageEnabled(true);
    WebViewCompat.addWebMessageListener(web, "RestNative", Set.of(ORIGIN), (v, m, from, main, reply) -> { if (main) onPage(m.getData()); });
    WebViewCompat.addDocumentStartJavaScript(web, asset("shim.js"), Set.of(ORIGIN));
    web.setWebViewClient(new WebViewClient() {
      @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
        if (r.getUrl().toString().startsWith(HOME)) return false;
        try { startActivity(new Intent(Intent.ACTION_VIEW, r.getUrl())); } catch (ActivityNotFoundException e) { /* no browser */ }
        return true;
      }
      @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
        if (r.isForMainFrame()) v.loadDataWithBaseURL(null, "<meta name=viewport content='width=device-width'><body style='background:#0d0b08;color:#f3ecdc;font:18px sans-serif;padding:40px 24px'>"
          + "<p>Couldn't load the workout app. It needs a connection the first time.</p><p><a style='color:#d6b26c' href='" + HOME + "'>Try again</a>", "text/html", "utf-8", null);
      }
    });
    web.setWebChromeClient(new WebChromeClient() {
      @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
        if (picking != null) picking.onReceiveValue(null);
        picking = cb;
        try { startActivityForResult(new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"), 1); }
        catch (ActivityNotFoundException e) { picking = null; return false; }
        return true;
      }
    });
    web.loadUrl(HOME);
    if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED)
      requestPermissions(new String[] { Manifest.permission.POST_NOTIFICATIONS }, 2);
  }

  private void onPage(String json) {
    try {
      JSONObject o = new JSONObject(json);
      switch (o.getString("t")) {
        case "rest" -> RestService.set(this, o.getLong("endAt"));
        case "stop" -> RestService.quiet();
        case "wake" -> {
          if (o.getBoolean("on")) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
          else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        }
        case "copy" -> getSystemService(ClipboardManager.class).setPrimaryClip(ClipData.newPlainText("Workout backup", o.getString("text")));
        case "save" -> save(o.getString("name"), o.getString("text"));
      }
    } catch (Exception e) { Log.e("Rest", "page message", e); }
  }

  private void save(String name, String text) {
    try {
      ContentValues v = new ContentValues();
      v.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
      v.put(MediaStore.MediaColumns.MIME_TYPE, "application/json");
      Uri u = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
      try (OutputStream out = getContentResolver().openOutputStream(u)) { out.write(text.getBytes(StandardCharsets.UTF_8)); }
      Toast.makeText(this, "Saved to Downloads", Toast.LENGTH_SHORT).show();
    } catch (Exception e) { Log.e("Rest", "save", e); Toast.makeText(this, "Couldn't save the backup", Toast.LENGTH_LONG).show(); }
  }

  private String asset(String n) {
    try (InputStream in = getAssets().open(n)) { return new String(in.readAllBytes(), StandardCharsets.UTF_8); }
    catch (IOException e) { throw new RuntimeException(e); }
  }

  @Override protected void onActivityResult(int req, int res, Intent d) {
    if (req != 1 || picking == null) return;
    picking.onReceiveValue(res == RESULT_OK && d != null && d.getData() != null ? new Uri[] { d.getData() } : null);
    picking = null;
  }
  @Override protected void onStart() { super.onStart(); visible = true; RestService.quiet(); }
  @Override protected void onStop() { visible = false; super.onStop(); }
  @Override protected void onDestroy() { web.destroy(); super.onDestroy(); }
}
