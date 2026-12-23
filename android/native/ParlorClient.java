package org.parlor.app;

import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.net.ConnectivityManager;
import android.net.LinkAddress;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.Uri;
import android.os.Build;
import android.os.SystemClock;
import android.provider.MediaStore;
import android.webkit.CookieManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.URLUtil;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebViewClient;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.ConnectException;
import java.net.CookieHandler;
import java.net.HttpURLConnection;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Future;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Parlor's page is the app's own (https://localhost, a secure origin, so offline saving works even when the server is
 * plain http on a home network). This passes the page's GETs for /api, /music and /rest on to the Parlor the person
 * chose, with the cookies the app keeps for it: pictures, streams (with Range, so seeking works) and the page's own
 * requests reach the server as if the server had served the page. Requests with a body go through Capacitor's native
 * HTTP instead (a WebView doesn't show a request's body here); both share Android's cookie store.
 * /_parlor/server reads the address; ?set=ADDRESS checks it's a Parlor and keeps it; ?set= forgets it and its cookies.
 * /_parlor/find looks for a Parlor on the home network. /_parlor/start says once what to open first (MainActivity).
 */
public class ParlorClient extends BridgeWebViewClient {
    private static final String[] PASS = {"/api/", "/music/", "/rest/"};
    private static final String[] SEND = {"range", "accept", "accept-language", "x-requested-with", "x-api-key"};
    private final SharedPreferences prefs;

    private final Bridge bridge;
    private final MainActivity activity;
    private final DeviceToken token;

    public ParlorClient(Bridge bridge) {
        super(bridge);
        this.bridge = bridge;
        activity = (MainActivity) bridge.getActivity();
        prefs = bridge.getContext().getSharedPreferences("parlor", 0);
        token = new DeviceToken(prefs);
    }

    @Override
    public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
        Uri u = req.getUrl();
        String path = u.getPath() == null ? "" : u.getPath();
        if ("localhost".equals(u.getHost())) {
            if (path.startsWith("/_parlor/")) { // only the page's own script may ask (a picture or a link can't send this header)
                if (!"1".equals(header(req, "X-Parlor-App"))) return json(403, "{\"detail\":\"Not from Parlor's page\"}", null);
                if (path.equals("/_parlor/server")) return server(u.getQueryParameter("set"));
                if (path.equals("/_parlor/device")) return device(u.getQueryParameter("do"));
                if (path.equals("/_parlor/app")) return app(u.getQueryParameter("do"));
                if (path.equals("/_parlor/find")) return find();
                if (path.equals("/_parlor/start")) return start();
            }
            for (String p : PASS) if (path.startsWith(p)) return pass(req, u);
        }
        return super.shouldInterceptRequest(view, req);
    }

    private WebResourceResponse start() {
        try {
            return json(200, new JSONObject(activity.start()).put("server", prefs.getString("server", "")).toString(), null);
        } catch (JSONException e) {
            return json(200, "{}", null);
        }
    }

    /** a page of the server's own that isn't in the app (a gaming PC's stream): the browser opens it, at the server */
    @Override
    public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
        Uri u = req.getUrl();
        String path = u.getPath() == null ? "/" : u.getPath(), server = prefs.getString("server", "");
        if (!"localhost".equals(u.getHost()) || path.equals("/") || path.equals("/index.html") || server.isEmpty()) return super.shouldOverrideUrlLoading(view, req);
        for (String p : PASS) if (path.startsWith(p)) return false; // a download: the WebView hands it to download()
        activity.openOutside(Uri.parse(server + u.getEncodedPath() + (u.getEncodedQuery() == null ? "" : "?" + u.getEncodedQuery())));
        return true;
    }

    private static long goneAt;
    private static int gone;

    /** the page's renderer crashed (low memory, or a WebView bug): open the app again where it was, instead of letting
     *  Android close it. A page that keeps crashing isn't opened again (Home is), and after four in a minute the app closes. */
    @Override
    public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
        super.onRenderProcessGone(view, detail);
        long now = SystemClock.elapsedRealtime();
        gone = now - goneAt < 60000 ? gone + 1 : 1;
        goneAt = now;
        android.util.Log.w("Parlor", "the page's renderer went away (crashed: " + detail.didCrash() + "); starting again");
        activity.afterCrash(gone);
        return true;
    }

    private WebResourceResponse pass(WebResourceRequest req, Uri u) {
        String server = prefs.getString("server", ""), method = req.getMethod();
        if (server.isEmpty()) return json(409, "{\"detail\":\"The app isn't connected to a Parlor\"}", null);
        if (!"GET".equals(method) && !"HEAD".equals(method)) return json(405, "{\"detail\":\"The app sends this through native HTTP\"}", null);
        try {
            String query = u.getEncodedQuery();
            HttpURLConnection c = open(server, u.getEncodedPath() + (query == null ? "" : "?" + query));
            c.setRequestMethod(method);
            c.setReadTimeout(60000);
            for (Map.Entry<String, String> h : req.getRequestHeaders().entrySet()) {
                String k = h.getKey().toLowerCase(Locale.ROOT);
                for (String ok : SEND) if (k.equals(ok)) c.setRequestProperty(h.getKey(), h.getValue());
            }
            if (!"parlor".equals(c.getRequestProperty("X-Requested-With"))) c.setRequestProperty("X-Requested-With", "parlor-app");
            // lists come packed (a tenth of the bytes): with nothing said here, Android asks for gzip and unpacks it itself. Not a part of
            // a file, whose length and range must mean the bytes the page gets, nor a stream of events, which packing would hold up
            if (header(req, "Range") != null || String.valueOf(header(req, "Accept")).contains("text/event-stream")) c.setRequestProperty("Accept-Encoding", "identity");
            // If-None-Match isn't in SEND: a WebView can't be handed the 304 it asks for
            int status = c.getResponseCode(); // redirects are followed: a WebView answer can't be a 3xx
            Map<String, String> headers = new HashMap<>();
            for (Map.Entry<String, List<String>> h : c.getHeaderFields().entrySet()) {
                if (h.getKey() == null) continue;
                String k = h.getKey().toLowerCase(Locale.ROOT);
                if (k.equals("set-cookie")) {
                    for (String v : h.getValue()) CookieManager.getInstance().setCookie(server, v);
                    CookieManager.getInstance().flush();
                } else if (!k.equals("transfer-encoding") && !k.equals("connection") && !k.equals("content-encoding") && !k.equals("content-type")) { // the type goes in on its own
                    headers.put(h.getKey(), String.join(", ", h.getValue()));
                }
            }
            String type = c.getContentType(), mime = type == null ? "application/octet-stream" : type.split(";")[0].trim();
            String charset = type != null && type.toLowerCase(Locale.ROOT).contains("charset=") ? type.substring(type.toLowerCase(Locale.ROOT).indexOf("charset=") + 8).trim() : null;
            if (status == 304 || (status >= 300 && status < 400)) status = 502; // never asked for, but a WebView answer can't be one
            InputStream body = status >= 400 ? c.getErrorStream() : c.getInputStream();
            if (body == null) body = new ByteArrayInputStream(new byte[0]);
            Matcher range = Pattern.compile("bytes (\\d+)-\\d+/(\\d+)").matcher(c.getHeaderField("Content-Range") == null ? "" : c.getHeaderField("Content-Range"));
            long length = c.getContentLengthLong();
            if (status == 200 && length >= 0) { // the WebView takes the length from available(), which a network stream doesn't know
                body = new FromOffset(body, 0, length);
                headers.keySet().removeIf((k) -> k.equalsIgnoreCase("Content-Length"));
            } else if (status == 206 && range.matches()) {
                // the WebView skips to the Range's start itself, in a stream it takes to begin at byte 0 (as Capacitor's own files
                // do): the server already sent from there, so the bytes before it are only counted, never read
                body = new FromOffset(body, Long.parseLong(range.group(1)), Long.parseLong(range.group(2)));
                headers.keySet().removeIf((k) -> k.equalsIgnoreCase("Content-Length"));
            }
            String reason = c.getResponseMessage();
            return new WebResourceResponse(mime, charset, status, reason == null || reason.isEmpty() ? "OK" : reason, headers, body);
        } catch (Exception e) {
            Map<String, String> h = new HashMap<>();
            h.put("X-Parlor-Offline", "1"); // the page treats it like no network
            return json(504, "{\"detail\":\"Can't reach Parlor\"}", h);
        }
    }

    /**
     * /_parlor/device?do=held|enroll|signin|forget: the device token that keeps this app signed in (DeviceToken.java).
     * enroll asks the server for one with the session the page just signed in with; signin trades it for a fresh session
     * cookie (the page asks when the server answers 401); forget drops it (signing out). A 401 from the server means
     * the token is dead (the device was removed, or it was signed out), so it is dropped here too.
     */
    private WebResourceResponse device(String what) {
        String server = prefs.getString("server", "");
        if (what == null || server.isEmpty()) return json(409, "{\"detail\":\"The app isn't connected to a Parlor\"}", null);
        try {
            switch (what) {
                case "held":
                    return json(200, new JSONObject().put("held", token.get() != null).toString(), null);
                case "forget":
                    token.forget();
                    return json(200, "{\"held\":false}", null);
                case "enroll": {
                    HttpURLConnection c = post(server, "/api/auth/device", "{}");
                    int status = c.getResponseCode();
                    if (status != 200) return json(status, "{\"detail\":\"Parlor didn't give this app a token\"}", null);
                    token.put(new JSONObject(read(c)).getString("token"));
                    return json(200, "{\"held\":true}", null);
                }
                case "signin": {
                    String held = token.get();
                    if (held == null) return json(401, "{\"detail\":\"This app holds no device token\"}", null);
                    HttpURLConnection c = post(server, "/api/auth/device/signin", new JSONObject().put("token", held).toString());
                    int status = c.getResponseCode();
                    if (status == 200) {
                        List<String> cookies = c.getHeaderFields().get("Set-Cookie");
                        if (cookies != null) for (String v : cookies) CookieManager.getInstance().setCookie(server, v);
                        CookieManager.getInstance().flush(); // to disk now: the app may be closed next
                        return json(200, "{\"ok\":true}", null);
                    }
                    if (status == 401) token.forget(); // removed or signed out: the token is dead
                    return json(status, "{\"detail\":\"Parlor didn't sign this app in\"}", null);
                }
                default:
                    return json(400, "{\"detail\":\"Unknown\"}", null);
            }
        } catch (Exception e) {
            Map<String, String> h = new HashMap<>();
            h.put("X-Parlor-Offline", "1"); // no network is not a refusal: the token stays
            return json(504, "{\"detail\":\"Can't reach Parlor\"}", h);
        }
    }

    /**
     * /_parlor/app: this app's own version, for the update check (the page compares it with /api/app/android).
     * ?do=update fetches the newest build; MainActivity checks that it is this app, by the same maker and newer, and only
     * then opens Android's installer.
     */
    private WebResourceResponse app(String what) {
        try {
            Context ctx = bridge.getContext();
            if ("update".equals(what)) {
                String server = prefs.getString("server", "");
                if (server.isEmpty()) return json(409, "{\"detail\":\"The app isn't connected to a Parlor\"}", null);
                activity.update(server);
                return json(200, "{\"started\":true}", null);
            }
            PackageInfo p = ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0);
            return json(200, new JSONObject().put("code", p.getLongVersionCode()).put("version", p.versionName).toString(), null);
        } catch (Exception e) {
            return json(500, "{\"detail\":\"The app couldn't do that\"}", null);
        }
    }

    static final String APK = "application/vnd.android.package-archive";

    /** a link the page downloads (an export): into the device's Downloads */
    void download(String url, String disposition, String type) {
        Uri u = Uri.parse(url);
        String server = prefs.getString("server", "");
        if (!"localhost".equals(u.getHost()) || server.isEmpty()) return; // blob: and data: ones come through Shell.keep
        String path = u.getEncodedPath() + (u.getEncodedQuery() == null ? "" : "?" + u.getEncodedQuery()), name = URLUtil.guessFileName(url, disposition, type);
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) { activity.say("Android 9 and older can't save " + name + " from here: use Parlor in the browser"); return; }
        activity.say("Saving " + name);
        POOL.execute(() -> {
            ContentResolver files = activity.getContentResolver();
            ContentValues v = new ContentValues();
            v.put(MediaStore.Downloads.DISPLAY_NAME, name);
            v.put(MediaStore.Downloads.MIME_TYPE, type);
            Uri at = null;
            try {
                at = files.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
                fetch(server, path, files.openOutputStream(at));
                activity.say(name + " is in Downloads");
            } catch (Exception e) {
                if (at != null) files.delete(at, null, null); // no half a file
                activity.say(name + " couldn't be saved");
            }
        });
    }

    /** a whole answer of the server's, into `out` (closed at the end) */
    static void fetch(String server, String path, OutputStream out) throws IOException {
        try (OutputStream to = out) {
            HttpURLConnection c = open(server, path);
            c.setReadTimeout(30000);
            try {
                if (c.getResponseCode() != 200) throw new IOException("the server said " + c.getResponseCode());
                try (InputStream in = c.getInputStream()) {
                    byte[] some = new byte[65536];
                    long all = 0;
                    for (int n; (n = in.read(some)) > 0; ) {
                        if ((all += n) > 300 << 20) throw new IOException("far too big"); // a wrong answer doesn't fill the device
                        to.write(some, 0, n);
                    }
                }
            } finally {
                c.disconnect();
            }
        }
    }

    /** a connection to the server with the app's cookies */
    static HttpURLConnection open(String server, String path) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(server + path).openConnection();
        c.setConnectTimeout(8000);
        String cookie = CookieManager.getInstance().getCookie(server);
        if (cookie != null && CookieHandler.getDefault() == null) c.setRequestProperty("Cookie", cookie); // Capacitor's cookie handler adds them otherwise
        return c;
    }

    private HttpURLConnection post(String server, String path, String body) throws IOException {
        HttpURLConnection c = open(server, path);
        c.setRequestMethod("POST");
        c.setReadTimeout(15000);
        c.setDoOutput(true);
        c.setRequestProperty("X-Requested-With", "parlor"); // what the server wants on a change (core.HEADERS)
        c.setRequestProperty("Content-Type", "application/json");
        try (OutputStream out = c.getOutputStream()) {
            out.write(body.getBytes(StandardCharsets.UTF_8));
        }
        return c;
    }

    private static String read(HttpURLConnection c) throws IOException {
        try (InputStream in = c.getInputStream()) {
            byte[] got = new byte[4096]; // a token's answer is tiny, but one read may bring only part of it
            int len = 0, n;
            while (len < got.length && (n = in.read(got, len, got.length - len)) > 0) len += n;
            return new String(got, 0, len, StandardCharsets.UTF_8);
        }
    }

    private WebResourceResponse server(String set) {
        try {
            if (set == null) return json(200, new JSONObject().put("server", prefs.getString("server", "")).toString(), null);
            if (set.trim().isEmpty()) {
                prefs.edit().remove("server").apply();
                token.forget(); // it belongs to that Parlor
                CookieManager.getInstance().removeAllCookies(null);
                return json(200, "{\"server\":\"\"}", null);
            }
            List<String> urls = Address.candidates(set);
            if (urls.isEmpty()) return json(400, "{\"detail\":\"That isn't an address. It looks like 192.168.1.20:8800, or parlor.example.com.\"}", null);
            if (((ConnectivityManager) activity.getSystemService(Context.CONNECTIVITY_SERVICE)).getActiveNetwork() == null)
                return json(400, "{\"detail\":\"This device isn't connected to a network right now.\"}", null);
            List<Future<String>> asked = new ArrayList<>(); // all at once: a wrong guess only costs its own wait
            for (String url : urls) asked.add(POOL.submit(() -> parlorAt(url, 6000)));
            List<Exception> why = new ArrayList<>();
            for (Future<String> f : asked) {
                try {
                    String url = f.get();
                    if (!url.equals(prefs.getString("server", ""))) {
                        token.forget();
                        CookieManager.getInstance().removeAllCookies(null);
                    }
                    prefs.edit().putString("server", url).apply();
                    return json(200, new JSONObject().put("server", url).toString(), null);
                } catch (ExecutionException e) {
                    why.add(e.getCause() instanceof Exception ? (Exception) e.getCause() : e);
                    android.util.Log.w("Parlor", "no Parlor there: " + e.getCause());
                }
            }
            int told = Address.mostTelling(why);
            return json(400, new JSONObject().put("detail", Address.why(urls.get(told), why.get(told))).toString(), null);
        } catch (Exception e) {
            return json(400, "{\"detail\":\"The app couldn't check that address\"}", null);
        }
    }

    private static final ExecutorService POOL = new ThreadPoolExecutor(64, 64, 5, TimeUnit.SECONDS, new LinkedBlockingQueue<>());
    static { ((ThreadPoolExecutor) POOL).allowCoreThreadTimeOut(true); } // no threads kept once it's done

    /** the address Parlor answers at (https when it sends http there), or why it doesn't */
    private static String parlorAt(String url, int timeout) throws Exception {
        for (int hop = 0; ; hop++) {
            HttpURLConnection c = (HttpURLConnection) new URL(url + "/api/auth/state").openConnection();
            c.setConnectTimeout(timeout);
            c.setReadTimeout(timeout);
            c.setInstanceFollowRedirects(false); // a sign-in that isn't posted to where the app is sent is lost
            try {
                int status = c.getResponseCode();
                String moved = status >= 300 && status < 400 ? Address.moved(url, c.getHeaderField("Location")) : null;
                if (moved != null && hop < 2) { url = moved; continue; }
                if (status != 200 || !read(c).contains("\"setup\"")) throw new Address.NotParlor(Address.answered(url, status));
                return url;
            } catch (ConnectException e) { // Android's HTTP doesn't say whether the port was shut or nobody was there: a plain connection does
                try (Socket s = new Socket()) {
                    s.connect(new InetSocketAddress(c.getURL().getHost(), c.getURL().getPort() < 0 ? c.getURL().getDefaultPort() : c.getURL().getPort()), timeout);
                }
                throw e;
            } finally {
                c.disconnect();
            }
        }
    }

    /** Parlors on the home network: every address beside this device's own is asked at Parlor's port (about three seconds) */
    private WebResourceResponse find() {
        JSONArray found = new JSONArray();
        try {
            ConnectivityManager cm = (ConnectivityManager) activity.getSystemService(Context.CONNECTIVITY_SERVICE);
            Network net = cm.getActiveNetwork();
            NetworkCapabilities can = net == null ? null : cm.getNetworkCapabilities(net);
            LinkProperties link = net == null ? null : cm.getLinkProperties(net);
            if (can != null && link != null && !can.hasTransport(NetworkCapabilities.TRANSPORT_VPN) && (can.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) || can.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET))) { // never a mobile network, nor whatever a VPN leads to
                List<Future<String>> asked = new ArrayList<>();
                for (LinkAddress a : link.getLinkAddresses()) {
                    byte[] own = a.getAddress().getAddress();
                    if (own.length != 4 || !a.getAddress().isSiteLocalAddress()) continue;
                    for (int i = 1; i < 255; i++) {
                        if (i == (own[3] & 255)) continue;
                        String at = "http://" + (own[0] & 255) + "." + (own[1] & 255) + "." + (own[2] & 255) + "." + i + ":" + Address.PORT;
                        asked.add(POOL.submit(() -> parlorAt(at, 700)));
                    }
                }
                for (Future<String> f : asked) {
                    try { found.put(f.get()); } catch (ExecutionException nobody) { /* most of them */ }
                }
            }
            return json(200, new JSONObject().put("found", found).toString(), null);
        } catch (Exception e) {
            return json(200, "{\"found\":[]}", null);
        }
    }

    /** a stream that starts part way into a file of `total` bytes: skipping up to `start` costs nothing */
    static final class FromOffset extends InputStream {
        private final InputStream in;
        private final long start, total;
        private long at;

        FromOffset(InputStream in, long start, long total) {
            this.in = in;
            this.start = start;
            this.total = total;
        }

        @Override
        public int available() {
            return (int) Math.min(Integer.MAX_VALUE, total - at);
        }

        @Override
        public long skip(long n) throws IOException {
            long free = Math.min(n, Math.max(0, start - at));
            at += free;
            long more = n > free ? in.skip(n - free) : 0;
            at += more;
            return free + more;
        }

        @Override
        public int read() throws IOException {
            if (at < start) throw new IOException("read before the range's start");
            int b = in.read();
            if (b >= 0) at++;
            return b;
        }

        @Override
        public int read(byte[] b, int off, int len) throws IOException {
            if (at < start) throw new IOException("read before the range's start");
            int n = in.read(b, off, len);
            if (n > 0) at += n;
            return n;
        }

        @Override
        public void close() throws IOException {
            in.close();
        }
    }

    private static String header(WebResourceRequest req, String name) {
        for (Map.Entry<String, String> h : req.getRequestHeaders().entrySet()) if (h.getKey().equalsIgnoreCase(name)) return h.getValue();
        return null;
    }

    private static WebResourceResponse json(int status, String body, Map<String, String> extra) {
        Map<String, String> h = extra == null ? new HashMap<>() : extra;
        h.put("Cache-Control", "no-store");
        return new WebResourceResponse("application/json", "utf-8", status, status < 300 ? "OK" : "Error", h,
                new ByteArrayInputStream(body.getBytes(StandardCharsets.UTF_8)));
    }
}
