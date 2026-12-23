package org.parlor.app;

import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import androidx.core.content.ContextCompat;

/** Keeps the app running while something plays, behind Media's notification; the notification's buttons come here. */
public class PlaybackService extends Service {
    private static boolean asked, shown; // asked for; and up, with its notification (stopped before that, Android takes it for a fault)
    private static PlaybackService up;

    static void run(Context c) {
        if (asked) return;
        try {
            ContextCompat.startForegroundService(c, new Intent(c, PlaybackService.class));
            asked = true;
        } catch (RuntimeException e) { // begun with the app in the background (a TV's film, a call that ended): the notification shows without it
            android.util.Log.w("Parlor", "playing without its service: " + e);
        }
    }

    static void stop(Context c) {
        if (!shown) return; // not up yet: onStartCommand sees there's nothing to play
        c.stopService(new Intent(c, PlaybackService.class));
        ended();
    }

    /** said the moment it is stopped, not in onDestroy: that comes later, and what plays by then needs a new one */
    private static void ended() {
        asked = shown = false;
        up = null;
    }

    /** a long pause: the app may sleep; the notification stays until it's swiped away */
    static void rest(Context c) {
        if (up == null) return;
        if (Build.VERSION.SDK_INT >= 24) up.stopForeground(STOP_FOREGROUND_DETACH);
        up.stopSelf();
        ended();
    }

    static PendingIntent press(Context c, String act) {
        Intent i = new Intent(c, PlaybackService.class).setAction(act);
        int f = PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT;
        return Build.VERSION.SDK_INT >= 26 && !act.equals("dismiss") ? PendingIntent.getForegroundService(c, 0, i, f) : PendingIntent.getService(c, 0, i, f);
    }

    @Override
    public int onStartCommand(Intent i, int flags, int startId) {
        Media m = Media.live;
        String act = i == null ? null : i.getAction();
        up = this;
        if (!"dismiss".equals(act)) { // swiped away: nothing to show again
            try {
                if (Build.VERSION.SDK_INT >= 29) startForeground(Media.ID, Media.notification(this, m), ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
                else startForeground(Media.ID, Media.notification(this, m));
                asked = shown = true;
            } catch (RuntimeException e) {
                android.util.Log.w("Parlor", "no service for what plays: " + e);
                stopSelf();
                ended(); // so the next song asks again
            }
        }
        if (m != null && act != null) m.act(act);
        if (m == null || !m.on() || "dismiss".equals(act)) {
            stopForeground(true);
            if (stopSelfResult(startId)) ended(); // not when it was asked for again meanwhile
        }
        return START_NOT_STICKY;
    }

    @Override
    public void onDestroy() {
        if (up == this) ended(); // Android ended it; an old one's late goodbye leaves the new one alone
    }

    @Override
    public IBinder onBind(Intent intent) { return null; }
}
