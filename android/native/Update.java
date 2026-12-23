package org.parlor.app;

import java.util.Set;

/** Whether a downloaded file is this app's own update (MainActivity asks before Android's installer sees it). */
final class Update {
    private Update() {}

    /** why it isn't, in plain words; null when it is: the same app, signed with exactly the same certificates, and newer */
    static String refused(String ourName, long ourCode, Set<String> ourSigners, String name, long code, Set<String> signers) {
        if (!ourName.equals(name)) return "The download isn't Parlor's app, so it was deleted.";
        if (ourSigners.isEmpty() || !ourSigners.equals(signers)) return "The download isn't signed by whoever made this app, so it was deleted. If your Parlor's app has a new key, uninstall this one and install that.";
        if (code <= ourCode) return "The download is no newer than this app, so it was deleted.";
        return null;
    }
}
