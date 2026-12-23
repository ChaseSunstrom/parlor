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
        if (left == 0) { if (shown) c.stopService(i); return; }
        if (on) { ((NotificationManager) c.getSystemService(NOTIFICATION_SERVICE)).notify(ID, note(c)); return; }
        try {
            ContextCompat.startForegroundService(c, i);
            on = true;
        } catch (RuntimeException e) { // begun with the app in the background: Android says no, and it carries on when the app is opened
            android.util.Log.w("Parlor", "saving runs without its service: " + e);
        }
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
        }
        shown = true;
        if (left == 0) stopSelf(); // it ended while this was starting
        return START_NOT_STICKY;
    }

    @Override
    public void onTimeout(int startId, int type) { stopSelf(); } // Android 15 and later, after six hours

    @Override
    public void onDestroy() { on = shown = false; }

    @Override
    public IBinder onBind(Intent intent) { return null; }
}
