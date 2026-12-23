package org.parlor.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.net.ConnectException;
import java.net.NoRouteToHostException;
import java.net.SocketTimeoutException;
import java.net.UnknownHostException;
import java.security.cert.CertPathValidatorException;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import javax.net.ssl.SSLException;
import javax.net.ssl.SSLHandshakeException;
import org.junit.Test;

/** What a person types as Parlor's address: which addresses it may mean, and what they're told when none answers. */
public class AddressTest {
    private static void means(String typed, String... urls) {
        assertEquals(typed, Arrays.asList(urls), Address.candidates(typed));
    }

    @Test
    public void aFullAddressIsTakenAsItIs() {
        means("http://192.168.1.20:8800", "http://192.168.1.20:8800");
        means("https://parlor.example.com:8443", "https://parlor.example.com:8443");
    }

    @Test
    public void whatABrowserAddsIsCutOff() {
        means(" http://192.168.1.20:8800/#/jf ", "http://192.168.1.20:8800");
        means("HTTP://192.168.1.20:8800///", "http://192.168.1.20:8800");
        means("http:/192.168.1.20:8800", "http://192.168.1.20:8800"); // a slash missed on a phone's keyboard
    }

    @Test
    public void atHomeThePortMayBeLeftOut() {
        means("192.168.1.20", "http://192.168.1.20:8800", "http://192.168.1.20", "https://192.168.1.20");
        means("parlor.local", "http://parlor.local:8800", "http://parlor.local", "https://parlor.local");
        means("nas", "http://nas:8800", "http://nas", "https://nas");
        means("100.80.1.2", "http://100.80.1.2:8800", "http://100.80.1.2", "https://100.80.1.2"); // Tailscale's own range
        means("http://192.168.1.20", "http://192.168.1.20", "http://192.168.1.20:8800");
    }

    @Test
    public void outsideTheHomeOnlyHttpsIsTriedByItself() {
        means("parlor.example.com", "https://parlor.example.com");
        means("parlor.example.com:8443", "https://parlor.example.com:8443");
        means("203.0.113.7", "https://203.0.113.7");
        means("203.0.113.7:8800", "https://203.0.113.7:8800");
        means("172.32.0.1", "https://172.32.0.1"); // just past the home ranges
        means("100.128.0.1", "https://100.128.0.1");
        means("10.example.com", "https://10.example.com"); // a name that only begins like a home address
        means("192.168.evil.com", "https://192.168.evil.com");
        means("https://parlor.example.com", "https://parlor.example.com"); // https asked for: never quietly less, at home neither
        means("https://192.168.1.20", "https://192.168.1.20");
        means("http://parlor.example.com:8800", "http://parlor.example.com:8800"); // typed out: the person's own choice
    }

    @Test
    public void outsideTheHomeNoTroubleSendsAnyoneToHttpUnwarned() {
        String at = "https://parlor.example.com";
        SSLHandshakeException cert = new SSLHandshakeException("x");
        cert.initCause(new CertPathValidatorException("Trust anchor not found"));
        for (Exception e : new Exception[] {cert, new SSLHandshakeException("x"), new SSLException("Unable to parse TLS packet header"), new SocketTimeoutException(), new UnknownHostException("x")})
            assertFalse(Address.why(at, e), Address.why(at, e).contains("http://"));
        ConnectException shut = new ConnectException("ECONNREFUSED");
        assertTrue(Address.why(at, shut), Address.why(at, shut).contains("not encrypted")); // the one place http may be the answer says what it costs
        assertFalse(Address.why("http://192.168.1.20:8800", shut).contains("not encrypted"));
    }

    @Test
    public void aPortWithNoSchemeTriesBoth() {
        means("192.168.1.20:8800", "http://192.168.1.20:8800", "https://192.168.1.20:8800");
        means("[fd00::20]:8800", "http://[fd00::20]:8800", "https://[fd00::20]:8800");
    }

    @Test
    public void whatIsNoAddressHasNone() {
        for (String bad : new String[] {"", "   ", "my parlor", "ftp://nas", "http://", "a@b", "http://user:pass@nas:8800", "nas:port", "nas:99999", "<b>"})
            assertEquals(bad, Collections.emptyList(), Address.candidates(bad));
    }

    @Test
    public void aServerThatMovedToHttpsIsFollowedOnTheSameNameOnly() {
        assertEquals("https://parlor.example.com", Address.moved("http://parlor.example.com", "https://parlor.example.com/api/auth/state"));
        assertEquals("https://parlor.example.com:8443", Address.moved("http://parlor.example.com:8080", "https://parlor.example.com:8443/api/auth/state"));
        assertNull(Address.moved("http://parlor.example.com", "https://login.elsewhere.com/?to=parlor.example.com"));
        assertNull(Address.moved("https://parlor.example.com", "http://parlor.example.com/api/auth/state")); // never down to http
        assertNull(Address.moved("http://nas", "/login"));
        assertNull(Address.moved("http://nas", null));
    }

    @Test
    public void aLinkNeverChoosesPlainHttpOutsideTheHome() {
        assertEquals("http://192.168.1.20:8800", Address.fromLink("http://192.168.1.20:8800"));
        assertEquals("https://parlor.example.com", Address.fromLink("https://parlor.example.com/#/jf"));
        assertEquals("parlor.example.com:8800", Address.fromLink("http://parlor.example.com:8800")); // as if typed without it: only https is tried
        assertEquals("parlor.example.com", Address.fromLink("http://parlor.example.com"));
        assertEquals("", Address.fromLink("javascript:alert(1)"));
        assertEquals("", Address.fromLink(null));
    }

    @Test
    public void eachTroubleHasItsOwnWords() {
        String at = "http://nas:8800";
        assertTrue(Address.why(at, new UnknownHostException("nas")).contains("no “nas”"));
        assertTrue(Address.why(at, new ConnectException("failed to connect: ECONNREFUSED")).contains("nothing answers at port 8800"));
        ConnectException deep = new ConnectException("Failed to connect to /10.0.0.2:8800"); // as Android's own HTTP says it
        deep.initCause(new ConnectException("failed to connect to /10.0.0.2 (port 8800): connect failed: ECONNREFUSED (Connection refused)"));
        assertTrue(Address.why(at, deep).contains("nothing answers at port 8800"));
        assertTrue(Address.why("https://nas", new ConnectException("ECONNREFUSED")).contains("port 443"));
        assertTrue(Address.why(at, new SocketTimeoutException()).contains("Nothing answered"));
        assertTrue(Address.why(at, new NoRouteToHostException()).contains("Nothing answered"));
        assertTrue(Address.why(at, new ConnectException("failed to connect: ENETUNREACH")).contains("Nothing answered"));
        assertTrue(Address.why("https://nas", new SSLHandshakeException("x")).contains("secure connection"));
        SSLHandshakeException cert = new SSLHandshakeException("x");
        cert.initCause(new CertPathValidatorException("Trust anchor not found"));
        assertTrue(Address.why("https://nas", cert).contains("certificate"));
        assertTrue(Address.why("https://nas:8800", new SSLException("Unable to parse TLS packet header")).contains("http://nas:8800"));
        for (Exception e : new Exception[] {new UnknownHostException("x"), new SocketTimeoutException(), cert}) {
            String said = Address.why("https://nas", e);
            assertFalse(said, said.contains("Exception") || said.contains("anchor"));
        }
    }

    @Test
    public void theWordsAreAboutTheMostTellingTry() {
        List<Exception> tries = Arrays.asList(new SocketTimeoutException(), new ConnectException("ECONNREFUSED"), new UnknownHostException("nas"));
        assertEquals(1, Address.mostTelling(tries));
        assertEquals(0, Address.mostTelling(Arrays.asList(new Address.NotParlor("x"), new ConnectException("ECONNREFUSED"))));
    }

    @Test
    public void aProxysOwnAnswersAreNamed() {
        assertTrue(Address.answered("https://p.example.com", 502).contains("isn't running"));
        assertTrue(Address.answered("https://p.example.com", 401).contains("sign-in of its own"));
        assertTrue(Address.answered("http://nas", 200).contains("isn't Parlor"));
    }
}
