package org.parlor.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;

/** Keeps the app awake while the page saves for offline, with a quiet notification that says how far it is. */
public class SavingService extends Service {
    private static final int ID = 2;
    private static final String CHANNEL = "saving";
    private static int left, percent;
    private static String title = "";
    private static boolean on, shown; // asked for; and up, with its notification (ended before that, Android takes it for a fault)

    static synchronized void tell(Context c, int nowLeft, String what, int nowPercent) {
        if (nowLeft == left && nowPercent == percent && what.equals(title)) return;
        left = nowLeft; percent = nowPercent; title = what;
        Intent i = new Intent(c, SavingService.class);
        if (left == 0) {
            if (shown) { c.stopService(i); ended(); } // not up yet: onStartCommand sees that it's over
            else if (awake != null && awake.isHeld()) awake.release();
            return;
        }
        stayAwake(c);
        if (on) { ((NotificationManager) c.getSystemService(NOTIFICATION_SERVICE)).notify(ID, note(c)); return; }
        try {
            ContextCompat.startForegroundService(c, i);
            on = true;
        } catch (RuntimeException e) { // begun with the app in the background: Android says no, and it carries on when the app is opened
            android.util.Log.w("Parlor", "saving runs without its service: " + e);
        }
    }

    private static SavingService up;

    private static synchronized void ended() { // the moment it is stopped, not in onDestroy: that comes later, and may be an old one's (as in PlaybackService)
        on = shown = false;
        up = null;
        if (awake != null && awake.isHeld()) awake.release();
    }

    private static PowerManager.WakeLock awake;

    /** with the screen off a phone sleeps in the middle of a file; ten minutes from the last bit saved it may, whatever happens */
    private static void stayAwake(Context c) {
        if (awake == null) {
            awake = ((PowerManager) c.getSystemService(POWER_SERVICE)).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Parlor:saving");
            awake.setReferenceCounted(false);
        }
        awake.acquire(10 * 60 * 1000);
    }

    private static Notification note(Context c) {
        if (Build.VERSION.SDK_INT >= 26)
            ((NotificationManager) c.getSystemService(NOTIFICATION_SERVICE)).createNotificationChannel(new NotificationChannel(CHANNEL, "Saving for offline", NotificationManager.IMPORTANCE_LOW));
        return new NotificationCompat.Builder(c, CHANNEL).setSmallIcon(R.drawable.ic_note).setOngoing(true).setOnlyAlertOnce(true).setShowWhen(false)
                .setContentTitle(left == 1 ? "Saving for offline" : "Saving for offline: " + left + " left").setContentText(title)
                .setProgress(100, Math.max(0, percent), percent < 0)
                .setContentIntent(PendingIntent.getActivity(c, 0, new Intent(c, MainActivity.class), PendingIntent.FLAG_IMMUTABLE)).build();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        try {
            if (Build.VERSION.SDK_INT >= 29) startForeground(ID, note(this), ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC); else startForeground(ID, note(this));
        } catch (RuntimeException e) { // Android 15 and later: six hours a day, and today's are used
            stopSelf();
            ended();
            return START_NOT_STICKY;
        }
        synchronized (SavingService.class) {
            on = shown = true;
            up = this;
            if (left == 0 && stopSelfResult(startId)) ended(); // it was over while this was starting
        }
        return START_NOT_STICKY;
    }

    @Override
    public void onTimeout(int startId, int type) { // Android 15 and later, after six hours
        stopSelf();
        ended();
    }

    @Override
    public void onDestroy() { if (up == this) ended(); }

    @Override
    public IBinder onBind(Intent intent) { return null; }
}
