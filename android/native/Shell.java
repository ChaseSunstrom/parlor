package org.parlor.app;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Rect;
import android.net.Uri;
import android.os.Build;
import androidx.activity.result.ActivityResult;
import androidx.core.content.ContextCompat;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

/** What the page tells the app (js/android.js calls these; the page's own scripts don't). */
@CapacitorPlugin(name = "Shell", permissions = @Permission(alias = "notes", strings = Manifest.permission.POST_NOTIFICATIONS))
public class Shell extends Plugin {
    private MainActivity app() { return (MainActivity) getActivity(); }

    /** there is something to look at: the launch picture goes */
    @PluginMethod
    public void drawn(PluginCall call) {
        app().runOnUiThread(() -> app().drawn());
        call.resolve();
    }

    /** { on }: whether Back has something to do in the page */
    @PluginMethod
    public void back(PluginCall call) {
        boolean on = call.getBoolean("on", false);
        app().runOnUiThread(() -> app().canGoBack(on));
        call.resolve();
    }

    /** { playing, width, height, x, y, w, h }: a film plays (or not), its shape, and where it is in the page (CSS pixels) */
    @PluginMethod
    public void film(PluginCall call) {
        boolean playing = call.getBoolean("playing", false);
        int width = call.getInt("width", 0), height = call.getInt("height", 0);
        float d = getContext().getResources().getDisplayMetrics().density;
        double x = call.getDouble("x", 0.0), y = call.getDouble("y", 0.0), w = call.getDouble("w", 0.0), h = call.getDouble("h", 0.0);
        Rect at = w > 0 && h > 0 ? new Rect((int) (x * d), (int) (y * d), (int) ((x + w) * d), (int) ((y + h) * d)) : null;
        app().runOnUiThread(() -> app().film(playing, width, height, at));
        call.resolve();
    }

    /** { left, title, percent }: saving for offline goes on with the screen off or another app in front; left 0 ends it */
    @PluginMethod
    public void saving(PluginCall call) {
        int left = call.getInt("left", 0);
        if (left > 0 && Build.VERSION.SDK_INT >= 33 && !getContext().getSharedPreferences("parlor", 0).getBoolean("notes", false)
                && ContextCompat.checkSelfPermission(getContext(), Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            getContext().getSharedPreferences("parlor", 0).edit().putBoolean("notes", true).apply(); // asked once, at the first save: it runs without, too
            requestPermissionForAlias("notes", call, "asked");
        } else call.resolve();
        SavingService.tell(getContext(), left, call.getString("title", ""), call.getInt("percent", -1));
    }

    @com.getcapacitor.annotation.PermissionCallback
    private void asked(PluginCall call) { call.resolve(); }

    /** { name, type, text }: a file the page made (a key, an export): the person says where it goes */
    @PluginMethod
    public void keep(PluginCall call) {
        Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                .setType(call.getString("type", "application/octet-stream")).putExtra(Intent.EXTRA_TITLE, call.getString("name", "parlor"));
        try {
            startActivityForResult(call, i, "kept");
        } catch (RuntimeException e) { // a TV has no picker
            call.reject("This device has nowhere to save it");
        }
    }

    @ActivityCallback
    private void kept(PluginCall call, ActivityResult r) {
        Uri at = r.getData() == null ? null : r.getData().getData();
        if (call == null) return;
        if (at == null) { call.reject("Not saved"); return; }
        try (OutputStream out = getContext().getContentResolver().openOutputStream(at)) {
            out.write(call.getString("text", "").getBytes(StandardCharsets.UTF_8));
            call.resolve();
        } catch (Exception e) {
            call.reject("It couldn't be saved there");
        }
    }

    /** { text, title }: Android's share sheet */
    @PluginMethod
    public void share(PluginCall call) {
        Intent i = new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, call.getString("text", "")).putExtra(Intent.EXTRA_SUBJECT, call.getString("title", ""));
        app().runOnUiThread(() -> app().startActivity(Intent.createChooser(i, null)));
        call.resolve();
    }

    @Override
    protected void handleOnDestroy() { // the page is gone, and the saving with it
        SavingService.tell(getContext(), 0, "", -1);
    }
}
