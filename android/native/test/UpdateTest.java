package org.parlor.app;

import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.Set;
import org.junit.Test;

/** Which downloaded file may go to Android's installer: this app, by the same maker, and newer. */
public class UpdateTest {
    private static final Set<String> OURS = Collections.singleton("aa11");

    private static String refused(String name, long code, Set<String> signers) {
        return Update.refused("org.parlor.app", 100, OURS, name, code, signers);
    }

    @Test
    public void aNewerParlorByTheSameMakerIsTaken() {
        assertNull(refused("org.parlor.app", 101, Collections.singleton("aa11")));
    }

    @Test
    public void anotherAppIsNot() {
        assertTrue(refused("org.parlor.app2", 101, OURS).contains("isn't Parlor"));
        assertTrue(refused(null, 0, Collections.emptySet()).contains("isn't Parlor")); // not an app at all
    }

    @Test
    public void anotherMakersParlorIsNot() {
        assertTrue(refused("org.parlor.app", 101, Collections.singleton("bb22")).contains("signed"));
        assertTrue(refused("org.parlor.app", 101, new HashSet<>(Arrays.asList("aa11", "bb22"))).contains("signed")); // ours and somebody else
        assertTrue(refused("org.parlor.app", 101, Collections.emptySet()).contains("signed")); // none could be read: no
        assertNotNull(Update.refused("org.parlor.app", 100, Collections.emptySet(), "org.parlor.app", 101, Collections.emptySet())); // two unknowns aren't the same
    }

    @Test
    public void theSameOrAnOlderOneIsNot() {
        assertTrue(refused("org.parlor.app", 100, OURS).contains("newer"));
        assertTrue(refused("org.parlor.app", 99, OURS).contains("newer"));
    }
}
