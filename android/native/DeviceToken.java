package org.parlor.app;

import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * The device token Parlor gives this app (POST /api/auth/device) to sign in again once its cookie is gone. It is kept
 * sealed with an AES key that lives in the Android Keystore: the key never leaves the phone's secure hardware, so the
 * stored text is no use copied off the phone (by a backup, say). A token that can't be opened (the key is gone, the
 * text damaged) is dropped, and the app asks for a password as before.
 */
final class DeviceToken {
    private static final String ALIAS = "parlor-device-token", STORE = "AndroidKeyStore", KEY = "deviceToken";
    private final SharedPreferences prefs;

    DeviceToken(SharedPreferences prefs) {
        this.prefs = prefs;
    }

    /** the token, or null when none is kept or it can't be opened */
    String get() {
        String sealed = prefs.getString(KEY, null);
        if (sealed == null) return null;
        try {
            String[] parts = sealed.split(":");
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.DECRYPT_MODE, key(false), new GCMParameterSpec(128, Base64.decode(parts[0], Base64.NO_WRAP)));
            return new String(c.doFinal(Base64.decode(parts[1], Base64.NO_WRAP)), StandardCharsets.UTF_8);
        } catch (Exception e) {
            android.util.Log.w("Parlor", "the kept device token can't be opened; dropping it");
            forget();
            return null;
        }
    }

    void put(String token) throws Exception {
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.ENCRYPT_MODE, key(true)); // a fresh random IV each time
        String iv = Base64.encodeToString(c.getIV(), Base64.NO_WRAP);
        String body = Base64.encodeToString(c.doFinal(token.getBytes(StandardCharsets.UTF_8)), Base64.NO_WRAP);
        prefs.edit().putString(KEY, iv + ":" + body).apply();
    }

    void forget() {
        prefs.edit().remove(KEY).apply();
    }

    private static SecretKey key(boolean make) throws Exception {
        KeyStore ks = KeyStore.getInstance(STORE);
        ks.load(null);
        if (ks.containsAlias(ALIAS)) return (SecretKey) ks.getKey(ALIAS, null);
        if (!make) throw new IllegalStateException("no key");
        KeyGenerator g = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, STORE);
        g.init(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256).build());
        return g.generateKey();
    }
}
