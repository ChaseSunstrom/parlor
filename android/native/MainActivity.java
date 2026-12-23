package org.parlor.app;

import android.app.PictureInPictureParams;
import android.app.PictureInPictureUiState;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.Rect;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Base64;
import android.util.Rational;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.WebChromeClient;
import android.webkit.WebView;
import android.window.OnBackInvokedCallback;
import android.window.OnBackInvokedDispatcher;
import android.window.SystemOnBackInvokedCallbacks;
import android.widget.FrameLayout;
import android.widget.Toast;
import androidx.activity.EdgeToEdge;
import androidx.activity.OnBackPressedCallback;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;
import androidx.core.content.pm.PackageInfoCompat;
import androidx.core.graphics.Insets;
import androidx.core.splashscreen.SplashScreen;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import androidx.lifecycle.Lifecycle;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;
import java.io.File;
import java.io.FileOutputStream;
import java.security.MessageDigest;
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.atomic.AtomicBoolean;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Capacitor's activity, with what makes the page an app: the launch picture until the page is drawn, Back, full-screen
 * films, picture in picture, things shared into Parlor, and the update's installer. The page's half is js/android.js;
 * ParlorClient passes its requests on, Shell and Media take its calls.
 */
public class MainActivity extends BridgeActivity {
    private final Handler main = new Handler(Looper.getMainLooper());
    private volatile boolean drawn; // the page has something to show: the launch picture can go
    private volatile boolean asked; // the page has started, and has taken openFirst
    private volatile String openFirst; // JSON the page asks for once, as it starts (start())
    private View film; // a full-screen player's view, while it shows
    private WebChromeClient.CustomViewCallback filmGone;
    private boolean playing, tall; // a film plays in the page; it is taller than wide
    private Rational shape = new Rational(16, 9);
    private Rect spot; // where the film is on the screen

    private final OnBackPressedCallback back = new OnBackPressedCallback(true) { // see catchBack
        @Override
        public void handleOnBackPressed() {
            if (film != null) { leaveFilm(); return; }
            boolean[] said = {false};
            Runnable home = () -> { if (!said[0]) { said[0] = true; moveTaskToBack(true); } };
            main.postDelayed(home, 800); // a page that hangs doesn't trap anyone
            page("window.parlorAndroid ? parlorAndroid.back() : false", (did) -> {
                if (said[0]) return;
                main.removeCallbacks(home);
                if (!"true".equals(did)) home.run();
            });
        }
    };

    @Override
    public void onCreate(Bundle saved) {
        long until = SystemClock.uptimeMillis() + 10000; // a page that never draws is shown as it is
        SplashScreen.installSplashScreen(this).setKeepOnScreenCondition(() -> !drawn && SystemClock.uptimeMillis() < until);
        EdgeToEdge.enable(this); // Android 15 and later do so anyway: the same on all
        registerPlugin(Shell.class);
        registerPlugin(Media.class);
        super.onCreate(saved);
        if (bridge == null) { drawn = true; return; } // no WebView on this device: Capacitor's page says so
        if (saved != null && saved.getString("hash") != null) openFirst = start("hash", saved.getString("hash")); // Android closed the app in the background: where it was
        else if ((getIntent().getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) == 0) openFirst = given(getIntent());
        ParlorClient client = new ParlorClient(bridge);
        bridge.setWebViewClient(client);
        bridge.getWebView().setWebChromeClient(new Chrome());
        bridge.getWebView().setDownloadListener((url, agent, disposition, type, length) -> client.download(url, disposition, type));
        ground();
        edges();
        getOnBackPressedDispatcher().addCallback(this, back);
        catchBack();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) getWindow().setNavigationBarContrastEnforced(false); // no grey band under the page's own bar
    }

    /** the page's ground behind everything, in the colours of the day or the night: no white between the launch and the page */
    private void ground() {
        int c = ContextCompat.getColor(this, R.color.ground);
        getWindow().getDecorView().setBackgroundColor(c);
        bridge.getWebView().setBackgroundColor(c);
        boolean day = (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) != Configuration.UI_MODE_NIGHT_YES;
        WindowInsetsControllerCompat icons = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        icons.setAppearanceLightStatusBars(day); // Capacitor's own keeps the day's dark ones when night falls with the app open
        icons.setAppearanceLightNavigationBars(day);
    }

    private boolean typing; // the keyboard is up

    /**
     * The page is kept clear of the status bar, a notch and the keyboard here, on the page's own colour, so no page has to
     * think of them (its env(safe-area-inset-top) and the sides are 0). The gesture bar at the bottom is the page's: its
     * tab bar reaches under it with env(safe-area-inset-bottom). A WebView before 144 can't tell a page that, so there
     * the page ends above it.
     */
    private void edges() {
        PackageInfo v = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O ? WebView.getCurrentWebViewPackage() : null;
        int version = 0;
        try { if (v != null) version = Integer.parseInt(v.versionName.split("\\.")[0]); } catch (RuntimeException e) { /* a maker's own numbering: as an old one */ }
        boolean told = version >= 144;
        ViewCompat.setOnApplyWindowInsetsListener((View) bridge.getWebView().getParent(), (box, in) -> {
            int bars = WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout();
            Insets b = in.getInsets(bars);
            boolean keys = in.isVisible(WindowInsetsCompat.Type.ime());
            if (keys != typing) page("window.parlorAndroid && parlorAndroid.keys(" + (typing = keys) + ")", null);
            box.setPadding(b.left, b.top, b.right, keys ? in.getInsets(WindowInsetsCompat.Type.ime()).bottom : told ? 0 : b.bottom);
            return new WindowInsetsCompat.Builder(in).setInsets(bars, Insets.of(0, 0, 0, told && !keys ? b.bottom : 0))
                    .setInsets(WindowInsetsCompat.Type.ime(), Insets.NONE).build(); // never "consumed": the WebView would keep the last ones
        });
    }

    @Override
    public void onConfigurationChanged(Configuration now) {
        super.onConfigurationChanged(now);
        if (bridge != null) ground();
    }

    /** the WebView keeps cookies in memory and writes them out when it likes: a sign-in is on disk before the app can be closed */
    @Override
    public void onPause() {
        CookieManager.getInstance().flush();
        super.onPause();
    }

    @Override
    public void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        String url = bridge == null ? null : bridge.getWebView().getUrl();
        if (url != null && url.contains("#/")) out.putString("hash", url.substring(url.indexOf('#')));
    }

    void page(String js, android.webkit.ValueCallback<String> answer) {
        if (bridge != null) bridge.getWebView().evaluateJavascript(js, answer);
    }

    void say(String what) {
        runOnUiThread(() -> Toast.makeText(this, what, Toast.LENGTH_LONG).show());
    }

    void openOutside(Uri at) {
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, at));
        } catch (ActivityNotFoundException e) {
            say("There's no browser here to open that");
        }
    }

    void afterCrash(int times) {
        if (times > 3) { finish(); return; }
        crashed = times > 1;
        recreate();
    }

    private static boolean crashed; // the page it was on crashed twice: Home this time

    /* ---------- what the page tells (Shell) ---------- */

    void drawn() { drawn = true; }

    private boolean wantsBack;

    private OnBackInvokedCallback leave; // Android 16 and later; asked for once and kept: Android gives null the second time
    private boolean leaving; // it is registered

    /** With nothing to go back to in the page the app goes behind the home screen, the music on. Android's own Back would close
     *  the activity there, and the page with it (seen on Android 14, whatever its documentation says of launcher activities).
     *  Android 16 and later do it with their look at the home screen as the finger moves. */
    private void catchBack() {
        boolean page = wantsBack || film != null;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.BAKLAVA && leave == null) leave = SystemOnBackInvokedCallbacks.moveTaskToBackCallback(this);
        back.setEnabled(page || leave == null);
        if (leave == null || leaving != page) return;
        leaving = !page;
        if (page) getOnBackInvokedDispatcher().unregisterOnBackInvokedCallback(leave);
        else getOnBackInvokedDispatcher().registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, leave);
    }

    void canGoBack(boolean on) {
        wantsBack = on;
        catchBack();
    }

    void film(boolean plays, int w, int h, Rect at) {
        playing = plays;
        spot = at;
        if (w > 0 && h > 0) {
            tall = h > w;
            shape = w * 100 > h * 239 ? new Rational(239, 100) : h * 100 > w * 239 ? new Rational(100, 239) : new Rational(w, h); // what Android takes
        }
        small();
    }

    /* ---------- a film in full ---------- */

    private final class Chrome extends BridgeWebChromeClient {
        Chrome() { super(bridge); }

        @Override
        public void onShowCustomView(View view, CustomViewCallback callback) { // Capacitor's own ends it at once
            if (film != null) { callback.onCustomViewHidden(); return; }
            film = view;
            filmGone = callback;
            view.setBackgroundColor(Color.BLACK);
            ((ViewGroup) getWindow().getDecorView()).addView(view, new FrameLayout.LayoutParams(-1, -1));
            bars(false);
            if (!tv()) page("!!document.querySelector('[data-turned]')", (turned) -> { // begun by turning the phone: turning it back has to end it
                if (film != null && !"true".equals(turned)) setRequestedOrientation(tall ? ActivityInfo.SCREEN_ORIENTATION_USER_PORTRAIT : ActivityInfo.SCREEN_ORIENTATION_USER_LANDSCAPE);
            });
            catchBack();
        }

        @Override
        public void onHideCustomView() {
            if (film == null) return;
            ((ViewGroup) getWindow().getDecorView()).removeView(film);
            film = null;
            filmGone = null;
            bars(true);
            setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
            catchBack();
        }
    }

    private void leaveFilm() {
        WebChromeClient.CustomViewCallback gone = filmGone;
        if (gone != null) gone.onCustomViewHidden(); // the page hears it, and the WebView calls onHideCustomView
    }

    private void bars(boolean show) {
        WindowInsetsControllerCompat c = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        c.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        if (show) c.show(WindowInsetsCompat.Type.systemBars()); else c.hide(WindowInsetsCompat.Type.systemBars());
    }

    private boolean tv() {
        return getPackageManager().hasSystemFeature(PackageManager.FEATURE_LEANBACK);
    }

    /* ---------- picture in picture: leaving the app with a film playing keeps it in the corner ---------- */

    private boolean canSmall() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !tv() && getPackageManager().hasSystemFeature(PackageManager.FEATURE_PICTURE_IN_PICTURE);
    }

    private PictureInPictureParams small() {
        if (!canSmall()) return null;
        PictureInPictureParams.Builder b = new PictureInPictureParams.Builder().setAspectRatio(shape);
        if (film == null && spot != null) b.setSourceRectHint(spot);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) b.setAutoEnterEnabled(playing).setSeamlessResizeEnabled(true);
        PictureInPictureParams p = b.build();
        try {
            setPictureInPictureParams(p);
        } catch (RuntimeException e) { // some makers' builds say they have it and refuse
            return null;
        }
        return p;
    }

    @Override
    protected void onUserLeaveHint() { // Android 12 and later go small by themselves
        super.onUserLeaveHint();
        if (!playing || Build.VERSION.SDK_INT < Build.VERSION_CODES.O || Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) return;
        PictureInPictureParams p = small();
        try {
            if (p != null) enterPictureInPictureMode(p);
        } catch (RuntimeException e) { /* turned off for this app in Android's settings */ }
    }

    @Override
    public void onPictureInPictureUiStateChanged(PictureInPictureUiState now) { // Android 15 and later say it as it begins: only the film shrinks, not the page around it
        super.onPictureInPictureUiStateChanged(now);
        if (Build.VERSION.SDK_INT >= 35 && now.isTransitioningToPip()) page("window.parlorAndroid && parlorAndroid.small(true, false)", null);
    }

    @Override
    public void onPictureInPictureModeChanged(boolean on, Configuration now) {
        super.onPictureInPictureModeChanged(on, now);
        boolean closed = !on && !getLifecycle().getCurrentState().isAtLeast(Lifecycle.State.STARTED); // its X, not opened again
        page("window.parlorAndroid && parlorAndroid.small(" + on + ", " + closed + ")", null);
    }

    /* ---------- shared into Parlor, and parlor: links ---------- */

    /** what to open first, once, as JSON: {"hash"}, {"text"}, {"link"} or {"to"}, an address to fill in (ParlorClient answers /_parlor/start with it) */
    String start() {
        String first = crashed || openFirst == null ? "{}" : openFirst;
        crashed = false;
        openFirst = null;
        asked = true;
        return first;
    }

    private static String start(String what, String value) {
        try {
            return new JSONObject().put(what, value).toString();
        } catch (JSONException e) {
            return null;
        }
    }

    private static String given(Intent i) {
        if (Intent.ACTION_SEND.equals(i.getAction()) && i.getStringExtra(Intent.EXTRA_TEXT) != null) {
            String text = i.getStringExtra(Intent.EXTRA_TEXT);
            return start("text", text.substring(0, Math.min(text.length(), 2000)));
        }
        Uri link = Intent.ACTION_VIEW.equals(i.getAction()) ? i.getData() : null;
        if (link == null || !link.isHierarchical()) return null;
        String to = Address.fromLink(link.getQueryParameter("to"));
        return to.isEmpty() ? start("link", i.getDataString()) : start("to", to);
    }

    @Override
    protected void onNewIntent(Intent i) {
        super.onNewIntent(i);
        String what = i == getIntent() ? null : given(i); // the launch's own is onCreate's
        if (what == null) return;
        if (!asked) openFirst = what; // the page is still on its way: it opens there
        else page("window.parlorAndroid && parlorAndroid.open(" + what.replace("\u2028", "\\u2028").replace("\u2029", "\\u2029") + ")", null);
    }

    /* ---------- the app's update: Android's installer only sees a file that is this app, by the same maker, and newer (Update) ---------- */

    private final AtomicBoolean updating = new AtomicBoolean();
    private boolean inFront;
    private File ready; // checked, and waiting for the app to be in front

    /** fetched by the app itself: Android 17's download manager may not speak to a home network, and it would leave a file anyone can open unchecked */
    void update(String server) {
        if (!updating.compareAndSet(false, true)) return;
        new Thread(() -> {
            File[] old = getCacheDir().listFiles((dir, name) -> name.startsWith("update"));
            if (old != null) for (File f : old) f.delete();
            File apk = null; // the app's own folder and a new name each time: once checked, nothing writes to it again, a second press neither
            try {
                apk = File.createTempFile("update", ".apk", getCacheDir());
                ParlorClient.fetch(server, "/api/app/android.apk", new FileOutputStream(apk));
                String no = refused(apk);
                if (no == null) {
                    File checked = apk;
                    runOnUiThread(() -> { ready = checked; install(); });
                    return;
                }
                android.util.Log.w("Parlor", "the update wasn't opened: " + no);
                say(no);
            } catch (Exception e) {
                android.util.Log.w("Parlor", "the update: " + e);
                say("The update didn't download. Try again.");
            } finally {
                updating.set(false);
            }
            if (apk != null) apk.delete();
        }).start();
    }

    @Override
    public void onStart() {
        super.onStart();
        inFront = true;
        install();
    }

    @Override
    public void onStop() {
        inFront = false;
        super.onStop();
    }

    private void install() {
        if (ready == null || !inFront) return;
        Uri apk = FileProvider.getUriForFile(this, getPackageName() + ".fileprovider", ready);
        ready = null;
        try {
            startActivity(new Intent(Intent.ACTION_VIEW).setDataAndType(apk, ParlorClient.APK).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK));
        } catch (ActivityNotFoundException e) {
            say("This device has no installer for the update");
        }
    }

    private String refused(File apk) throws Exception {
        int signed = PackageManager.GET_SIGNATURES | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P ? PackageManager.GET_SIGNING_CERTIFICATES : 0);
        PackageInfo ours = getPackageManager().getPackageInfo(getPackageName(), signed), it = getPackageManager().getPackageArchiveInfo(apk.getPath(), signed);
        return Update.refused(getPackageName(), PackageInfoCompat.getLongVersionCode(ours), signers(ours), it == null ? null : it.packageName, it == null ? 0 : PackageInfoCompat.getLongVersionCode(it), signers(it));
    }

    private static Set<String> signers(PackageInfo p) throws Exception {
        Signature[] all = p == null ? null : Build.VERSION.SDK_INT >= Build.VERSION_CODES.P && p.signingInfo != null ? p.signingInfo.getApkContentsSigners() : p.signatures;
        Set<String> said = new HashSet<>();
        if (all != null) for (Signature s : all) said.add(Base64.encodeToString(MessageDigest.getInstance("SHA-256").digest(s.toByteArray()), Base64.NO_WRAP));
        return said;
    }
}
