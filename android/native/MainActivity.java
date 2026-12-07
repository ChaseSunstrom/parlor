package org.parlor.app;

import android.os.Bundle;
import android.webkit.CookieManager;
import com.getcapacitor.BridgeActivity;

/** Capacitor's activity, with Parlor's WebView client: it passes the page's requests on to the chosen Parlor. */
public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        bridge.setWebViewClient(new ParlorClient(bridge));
    }

    /** the WebView keeps cookies in memory and writes them out when it likes: a sign-in is on disk before the app can be closed */
    @Override
    public void onPause() {
        CookieManager.getInstance().flush();
        super.onPause();
    }
}
