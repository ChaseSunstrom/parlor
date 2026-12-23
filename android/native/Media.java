package org.parlor.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.media.AudioManager;
import android.media.MediaMetadata;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * What plays, for the lock screen, the notification, headsets and Bluetooth: the Media Session API a WebView doesn't have
 * (js/player.js calls it, and js/android.js gives the rest of the page navigator.mediaSession over it). While something
 * plays, PlaybackService keeps the app running with the screen off; ten minutes into a pause it lets go, and the
 * notification can be swiped away. Unplugged headphones pause. Everything here runs on the main thread.
 */
@CapacitorPlugin(name = "MediaSession")
public class Media extends Plugin {
    static final int ID = 1;
    private static final String CHANNEL = "playback";
    private static final long PAUSED_KEEPS = 10 * 60 * 1000;
    static Media live; // the one the service speaks to; null when the page is gone

    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService pictures = Executors.newSingleThreadExecutor();
    private final Map<String, PluginCall> acts = new HashMap<>();
    private MediaSession session;
    private String title = "", by = "", album = "", art = "", state = "none";
    private Bitmap picture;
    private long length, at, toldAt; // milliseconds; toldAt: when `at` was so (elapsedRealtime)
    private float rate = 1;
    private boolean noisyOn;

    private final BroadcastReceiver noisy = new BroadcastReceiver() { // headphones pulled out, a speaker gone: quiet, not out loud
        @Override
        public void onReceive(Context c, Intent i) { quietHere(); } // never the session's own pause: it may stand for a TV's film
    };
    private final Runnable letGo = () -> PlaybackService.rest(getContext());

    @Override
    public void load() { live = this; }

    @Override
    protected void handleOnDestroy() {
        end();
        pictures.shutdownNow();
        if (live == this) live = null;
    }

    @PluginMethod
    public void setMetadata(PluginCall call) {
        String t = call.getString("title", ""), b = call.getString("artist", ""), l = call.getString("album", "");
        JSArray list = call.getArray("artwork");
        String src = list == null || list.length() == 0 || list.optJSONObject(0) == null ? "" : list.optJSONObject(0).optString("src", "");
        main.post(() -> {
            boolean other = !t.equals(title) || !b.equals(by);
            title = t; by = b; album = l;
            if (!src.equals(art)) {
                art = src;
                if (other) picture = null; // never the last song's
                fetch(src);
            }
            metadata();
            show();
        });
        call.resolve();
    }

    @PluginMethod
    public void setPlaybackState(PluginCall call) {
        String s = call.getString("playbackState", "none");
        main.post(() -> state(s));
        call.resolve();
    }

    @PluginMethod
    public void setPositionState(PluginCall call) {
        double d = call.getDouble("duration", 0.0), p = call.getDouble("position", 0.0), r = call.getDouble("playbackRate", 1.0);
        main.post(() -> {
            long now = Math.round(p * 1000), len = d > 0 && d < 1e7 ? Math.round(d * 1000) : 0;
            float speed = r > 0 ? (float) r : 1;
            boolean drifted = Math.abs(now - where()) > 1500 || speed != rate; // it counts on by itself: told again only when it's off
            if (len != length) { length = len; metadata(); }
            at = now; rate = speed; toldAt = SystemClock.elapsedRealtime();
            if (drifted) playback();
        });
        call.resolve();
    }

    @PluginMethod(returnType = PluginMethod.RETURN_CALLBACK)
    public void setActionHandler(PluginCall call) {
        String action = call.getString("action", "");
        boolean on = !PluginCall.CALLBACK_ID_DANGLING.equals(call.getCallbackId());
        call.setKeepAlive(on);
        main.post(() -> {
            PluginCall old = on ? acts.put(action, call) : acts.remove(action);
            if (old != null) old.release(bridge);
            if (on == (old != null)) return; // the same buttons
            playback();
            show();
        });
    }

    /** a button pressed: the page's own handler for it does the work */
    void act(String action) { act(action, new JSObject()); }

    private void act(String action, JSObject with) {
        PluginCall c = acts.get(action);
        main.removeCallbacks(letGo);
        if (session != null && !playing()) main.postDelayed(letGo, PAUSED_KEEPS); // a button pressed in a pause: it starts anew
        if (action.equals("dismiss")) end();
        else if (c != null) c.resolve(with.put("action", action));
        else if (action.equals("pause")) quietHere();
    }

    /** what this device itself plays stops */
    private void quietHere() { ((MainActivity) getActivity()).page("window.parlorAndroid && parlorAndroid.pause()", null); }

    boolean on() { return session != null; }

    private boolean playing() { return state.equals("playing"); }

    private long where() { return playing() ? at + (long) ((SystemClock.elapsedRealtime() - toldAt) * rate) : at; }

    private void state(String now) {
        if (now.equals("none")) { end(); return; }
        if (now.equals(state)) return;
        at = where();
        toldAt = SystemClock.elapsedRealtime();
        state = now;
        if (session == null) {
            session = new MediaSession(getContext(), "Parlor");
            session.setCallback(buttons, main);
            session.setSessionActivity(open());
            metadata();
        }
        playback();
        session.setActive(true);
        main.removeCallbacks(letGo);
        if (playing()) {
            if (!noisyOn) ContextCompat.registerReceiver(getContext(), noisy, new IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY), ContextCompat.RECEIVER_NOT_EXPORTED);
            noisyOn = true;
            PlaybackService.run(getContext());
        } else {
            quiet();
            main.postDelayed(letGo, PAUSED_KEEPS);
        }
        show();
    }

    private void quiet() {
        if (noisyOn) getContext().unregisterReceiver(noisy);
        noisyOn = false;
    }

    private void end() {
        state = "none";
        main.removeCallbacks(letGo);
        quiet();
        PlaybackService.stop(getContext());
        notes().cancel(ID);
        if (session != null) session.release();
        session = null;
        at = length = 0;
    }

    private void metadata() {
        if (session == null) return;
        MediaMetadata.Builder m = new MediaMetadata.Builder().putString(MediaMetadata.METADATA_KEY_TITLE, title)
                .putString(MediaMetadata.METADATA_KEY_ARTIST, by).putString(MediaMetadata.METADATA_KEY_ALBUM, album);
        if (length > 0) m.putLong(MediaMetadata.METADATA_KEY_DURATION, length); // none known (live): no line
        if (picture != null) m.putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, picture);
        session.setMetadata(m.build());
    }

    private void playback() {
        if (session == null) return;
        long can = PlaybackState.ACTION_PLAY | PlaybackState.ACTION_PAUSE | PlaybackState.ACTION_PLAY_PAUSE | PlaybackState.ACTION_STOP;
        if (acts.containsKey("nexttrack")) can |= PlaybackState.ACTION_SKIP_TO_NEXT;
        if (acts.containsKey("previoustrack")) can |= PlaybackState.ACTION_SKIP_TO_PREVIOUS;
        if (acts.containsKey("seekto")) can |= PlaybackState.ACTION_SEEK_TO;
        if (acts.containsKey("seekbackward")) can |= PlaybackState.ACTION_REWIND;
        if (acts.containsKey("seekforward")) can |= PlaybackState.ACTION_FAST_FORWARD;
        PlaybackState.Builder p = new PlaybackState.Builder().setActions(can)
                .setState(playing() ? PlaybackState.STATE_PLAYING : PlaybackState.STATE_PAUSED, where(), playing() ? rate : 0);
        // Android 13 and later draws its buttons from here, and the jumps only as the app's own
        if (acts.containsKey("seekbackward")) p.addCustomAction("seekbackward", "Back", R.drawable.ic_back);
        if (acts.containsKey("seekforward")) p.addCustomAction("seekforward", "Forward", R.drawable.ic_forward);
        session.setPlaybackState(p.build());
    }

    private final MediaSession.Callback buttons = new MediaSession.Callback() {
        @Override public void onPlay() { act("play"); }
        @Override public void onPause() { act("pause"); }
        @Override public void onStop() { act("pause"); }
        @Override public void onSkipToNext() { act("nexttrack"); }
        @Override public void onSkipToPrevious() { act("previoustrack"); }
        @Override public void onRewind() { act("seekbackward"); }
        @Override public void onFastForward() { act("seekforward"); }
        @Override public void onSeekTo(long ms) { act("seekto", new JSObject().put("seekTime", ms / 1000.0)); }
        @Override public void onCustomAction(String action, Bundle extras) { act(action); }
    };

    /* ---------- the notification ---------- */

    private NotificationManager notes() { return (NotificationManager) getContext().getSystemService(Context.NOTIFICATION_SERVICE); }

    private void show() {
        if (session != null) notes().notify(ID, notification());
    }

    private PendingIntent open() {
        return PendingIntent.getActivity(getContext(), 0, new Intent(getContext(), MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    Notification notification() { return notification(getContext(), this); }

    /** the one for what plays; with none, the bare one a service has to show before it may stop */
    static Notification notification(Context c, Media m) {
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel ch = new NotificationChannel(CHANNEL, "Playing", NotificationManager.IMPORTANCE_LOW);
            ch.setShowBadge(false);
            ((NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE)).createNotificationChannel(ch);
        }
        Notification.Builder n = Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(c, CHANNEL) : new Notification.Builder(c);
        n.setSmallIcon(R.drawable.ic_note).setShowWhen(false).setVisibility(Notification.VISIBILITY_PUBLIC).setCategory(Notification.CATEGORY_TRANSPORT);
        if (m == null || m.session == null) return n.build();
        n.setContentTitle(m.title).setContentText(m.by).setSubText(m.album).setLargeIcon(m.picture).setContentIntent(m.open()).setOngoing(m.playing())
                .setDeleteIntent(PlaybackService.press(c, "dismiss"));
        int count = 0, before = -1;
        if (m.acts.containsKey("previoustrack")) { n.addAction(button(c, R.drawable.ic_previous, "Previous", "previoustrack")); before = count++; }
        else if (m.acts.containsKey("seekbackward")) { n.addAction(button(c, R.drawable.ic_back, "Back", "seekbackward")); before = count++; }
        int play = count++;
        n.addAction(m.playing() ? button(c, R.drawable.ic_pause, "Pause", "pause") : button(c, R.drawable.ic_play, "Play", "play"));
        int after = -1;
        if (m.acts.containsKey("nexttrack")) { n.addAction(button(c, R.drawable.ic_next, "Next", "nexttrack")); after = count; }
        else if (m.acts.containsKey("seekforward")) { n.addAction(button(c, R.drawable.ic_forward, "Forward", "seekforward")); after = count; }
        int[] small = before < 0 && after < 0 ? new int[] {play} : before < 0 ? new int[] {play, after} : after < 0 ? new int[] {before, play} : new int[] {before, play, after};
        return n.setStyle(new Notification.MediaStyle().setMediaSession(m.session.getSessionToken()).setShowActionsInCompactView(small)).build();
    }

    private static Notification.Action button(Context c, int icon, String label, String act) {
        return new Notification.Action.Builder(android.graphics.drawable.Icon.createWithResource(c, icon), label, PlaybackService.press(c, act)).build();
    }

    /* ---------- its picture: asked of the server with the app's cookies, no bigger than a lock screen needs ---------- */

    private void fetch(String src) {
        if (src.isEmpty()) return;
        String server = getContext().getSharedPreferences("parlor", 0).getString("server", "");
        String url = src.startsWith("https://localhost/") ? server + src.substring("https://localhost".length()) : src;
        pictures.execute(() -> {
            Bitmap got = null;
            try {
                HttpURLConnection c = url.startsWith(server + "/") ? ParlorClient.open(server, url.substring(server.length())) : ParlorClient.open(url, "");
                c.setReadTimeout(10000);
                try (InputStream in = c.getInputStream()) {
                    ByteArrayOutputStream all = new ByteArrayOutputStream();
                    byte[] some = new byte[16384];
                    for (int n; (n = in.read(some)) > 0 && all.size() < 8 << 20; ) all.write(some, 0, n);
                    BitmapFactory.Options o = new BitmapFactory.Options();
                    o.inJustDecodeBounds = true;
                    BitmapFactory.decodeByteArray(all.toByteArray(), 0, all.size(), o);
                    o.inSampleSize = Math.max(1, Integer.highestOneBit(Math.max(1, Math.max(o.outWidth, o.outHeight) / 512)));
                    o.inJustDecodeBounds = false;
                    got = BitmapFactory.decodeByteArray(all.toByteArray(), 0, all.size(), o);
                } finally {
                    c.disconnect();
                }
            } catch (Exception e) { /* no picture: the title says enough */ }
            Bitmap b = got;
            main.post(() -> {
                if (!src.equals(art)) return; // the next song's is on its way
                picture = b;
                metadata();
                show();
            });
        });
    }
}
