package org.parlor.app;

import java.net.ConnectException;
import java.net.UnknownHostException;
import java.security.cert.CertPathValidatorException;
import java.security.cert.CertificateException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import javax.net.ssl.SSLException;

/** What a person typed as Parlor's address: the addresses it may mean, and plain words when none of them answers. */
final class Address {
    static final int PORT = 8800; // Parlor's own (docker-compose.yml)
    private static final Pattern TYPED = Pattern.compile("(?i)(?:(https?):/+)?(\\[[0-9a-f:.]+\\]|[a-z0-9._\\-]+)(?::(\\d{1,5}))?(?:[/?#].*)?");
    private static final String N = "\\.\\d{1,3}", N3 = N + N + N, N2 = N + N;
    private static final Pattern HOME = Pattern.compile("(?i)10" + N3 + "|192\\.168" + N2 + "|172\\.(1[6-9]|2\\d|3[01])" + N2 + "|100\\.(6[4-9]|[7-9]\\d|1[01]\\d|12[0-7])" + N2
            + "|169\\.254" + N2 + "|127" + N3 + "|\\[(f[cd]|fe[89ab])[0-9a-f:.]*\\]|\\[::1\\]|[^.\\[]+|.*\\.(local|lan|home|internal|home\\.arpa)");

    private Address() {}

    /** the addresses to try, the likeliest first; none when it can't be an address. Plain http is tried by itself only on a
     *  home network: anywhere else a person's password would cross the internet for all to read, so they have to type http:// */
    static List<String> candidates(String typed) {
        Matcher m = TYPED.matcher(typed == null ? "" : typed.trim());
        if (!m.matches() || (m.group(3) != null && Integer.parseInt(m.group(3)) > 65535)) return Collections.emptyList();
        String scheme = m.group(1) == null ? null : m.group(1).toLowerCase(Locale.ROOT), host = m.group(2).toLowerCase(Locale.ROOT);
        String port = m.group(3) == null ? "" : ":" + m.group(3);
        boolean home = HOME.matcher(host).matches();
        List<String> all = new ArrayList<>();
        if (scheme != null) all.add(scheme + "://" + host + port);
        else if (!port.isEmpty()) {
            if (home) all.add("http://" + host + port);
            all.add("https://" + host + port);
        } else {
            if (home) all.addAll(Arrays.asList("http://" + host + ":" + PORT, "http://" + host));
            all.add("https://" + host);
        }
        if ("http".equals(scheme) && port.isEmpty()) all.add("http://" + host + ":" + PORT);
        return all;
    }

    /** the address a parlor://connect link fills in: plain http only for a home network, since a press on Connect is not typing http:// */
    static String fromLink(String to) {
        List<String> may = candidates(to);
        if (may.isEmpty()) return "";
        Matcher m = TYPED.matcher(may.get(0));
        return m.matches() && may.get(0).startsWith("http://") && !HOME.matcher(m.group(2)).matches() ? may.get(0).substring("http://".length()) : may.get(0);
    }

    /** where a server sends an http address that it only serves over https; null when that is no safe place to follow it to */
    static String moved(String from, String location) {
        Matcher a = TYPED.matcher(from), b = TYPED.matcher(location == null ? "" : location);
        if (!a.matches() || !b.matches() || !"https".equalsIgnoreCase(b.group(1)) || !a.group(2).equalsIgnoreCase(b.group(2))) return null;
        return "https://" + b.group(2).toLowerCase(Locale.ROOT) + (b.group(3) == null ? "" : ":" + b.group(3));
    }

    /** something answered, but not as Parlor does */
    static final class NotParlor extends Exception {
        NotParlor(String said) { super(said); }
    }

    static String answered(String url, int status) {
        String host = host(url);
        if (status == 502 || status == 503 || status == 504) return host + " answered, but Parlor behind it isn't running right now.";
        if (status == 401 || status == 403 || status == 407) return host + " asks for a sign-in of its own before Parlor, which the app can't get past. Use an address that opens Parlor directly.";
        return "Something answered at " + host + ", but it isn't Parlor. Is the port right? Parlor's is usually " + PORT + ".";
    }

    /** which of the tries says the most about what's wrong */
    static int mostTelling(List<? extends Exception> tries) {
        int best = 0;
        for (int i = 1; i < tries.size(); i++) if (rank(tries.get(i)) > rank(tries.get(best))) best = i;
        return best;
    }

    private static int rank(Exception e) {
        if (e instanceof NotParlor) return 4;
        if (e instanceof SSLException) return 3;
        if (refused(e)) return 2;
        return e instanceof UnknownHostException ? 0 : 1;
    }

    private static boolean refused(Throwable e) {
        for (Throwable t = e; e instanceof ConnectException && t != null; t = t.getCause()) if (String.valueOf(t.getMessage()).contains("ECONNREFUSED")) return true; // Android says it in the cause
        return false;
    }

    static String why(String url, Exception e) {
        String host = host(url);
        boolean home = HOME.matcher(host).matches(), secure = url.startsWith("https");
        if (e instanceof NotParlor) return e.getMessage();
        if (e instanceof UnknownHostException) return "There's no “" + host + "” that this device can find. Check the spelling, or use the server's number address, like 192.168.1.20:" + PORT + ".";
        if (refused(e) && secure && !home) return host + " is there, but has no secure (https) Parlor at port " + port(url) + ". Is the port right? If it only has http, that is not encrypted: anyone on the way can read your password. To use it all the same, type the address with http in front.";
        if (refused(e)) return host + " is there, but nothing answers at port " + port(url) + ". Is Parlor running, and is that its port? It's usually " + PORT + ".";
        for (Throwable t = e; t != null; t = t.getCause()) {
            if (t instanceof CertificateException || t instanceof CertPathValidatorException)
                return "This device doesn't trust " + host + "'s certificate, so the app won't connect." + (home ? " Use its http:// address at home, or install" : " If the certificate is your own, install") + " its authority in Android's settings.";
        }
        if (e instanceof SSLException) {
            boolean plain = String.valueOf(e.getMessage()).contains("TLS packet header");
            if (!home) return plain ? "That port isn't secure (https). Is it the right one?" : "The secure connection to " + host + " failed, so the app won't connect.";
            return plain ? "That port speaks plain http. Try " + url.replaceFirst("https", "http") + "." : "The secure connection to " + host + " failed. At home, try its http:// address.";
        }
        return "Nothing answered at " + host + ". Is this device on the same network as Parlor (or its VPN on), and is the server awake?";
    }

    private static String host(String url) {
        Matcher m = TYPED.matcher(url);
        return m.matches() ? m.group(2) : url;
    }

    private static String port(String url) {
        Matcher m = TYPED.matcher(url);
        return m.matches() && m.group(3) != null ? m.group(3) : url.startsWith("https") ? "443" : "80";
    }
}
