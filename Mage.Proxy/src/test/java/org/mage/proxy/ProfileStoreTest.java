package org.mage.proxy;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.Path;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

class ProfileStoreTest {

    @TempDir
    Path tempDir;

    private static JsonObject deck(String id, String name, long updatedAt) {
        JsonObject d = new JsonObject();
        d.addProperty("id", id);
        d.addProperty("name", name);
        d.addProperty("updatedAt", updatedAt);
        d.add("cards", new JsonArray());
        d.add("sideboard", new JsonArray());
        return d;
    }

    private static JsonObject match(String id, String gameId, String result, long endedAt) {
        JsonObject m = new JsonObject();
        if (id != null) {
            m.addProperty("id", id);
        }
        if (gameId != null) {
            m.addProperty("gameId", gameId);
        }
        m.addProperty("result", result);
        m.addProperty("endedAt", endedAt);
        return m;
    }

    @Test
    void normalizesUsernamesAndPreventsPathTraversal() {
        assertEquals("alice", ProfileStore.normalizeUsername("  Alice  "));
        assertNull(ProfileStore.normalizeUsername("   "));
        assertNull(ProfileStore.normalizeUsername("a\nb"));
        String f1 = ProfileStore.safeFilename("../etc/passwd");
        assertFalse(f1.contains(".."));
        assertFalse(f1.contains("/"));
        assertFalse(f1.contains("\\"));
        assertNotEquals(ProfileStore.safeFilename("alice"), ProfileStore.safeFilename("bob"));
    }

    @Test
    void persistsProfileDecksAndTombstonesAcrossStoreReloads() {
        ProfileStore first = new ProfileStore(tempDir.toFile());
        JsonObject patch = new JsonObject();
        JsonObject profile = new JsonObject();
        profile.addProperty("flagName", "jp");
        profile.addProperty("avatarId", 24);
        patch.add("profile", profile);
        JsonArray decks = new JsonArray();
        decks.add(deck("d1", "Atraxa", 1000L));
        decks.add(deck("d2", "Krenko", 1200L));
        patch.add("decks", decks);

        first.sync("Alice", patch);
        first.deleteDeck("alice", "d1", 1500L);

        // New store instance reading the same directory simulates proxy restart
        ProfileStore reloaded = new ProfileStore(tempDir.toFile());
        // Stale device still tries to sync old d1 (updatedAt 1000 < deletedAt 1500) -> stays deleted
        JsonObject staleSync = new JsonObject();
        JsonArray staleDecks = new JsonArray();
        staleDecks.add(deck("d1", "Atraxa Old", 1000L));
        staleDecks.add(deck("d3", "Urza", 1600L));
        staleSync.add("decks", staleDecks);
        JsonObject merged = reloaded.sync("alice", staleSync);

        assertEquals("jp", merged.getAsJsonObject("profile").get("flagName").getAsString());
        assertEquals(24, merged.getAsJsonObject("profile").get("avatarId").getAsInt());
        JsonArray mergedDecks = merged.getAsJsonArray("decks");
        assertEquals(2, mergedDecks.size());
        assertEquals("d3", mergedDecks.get(0).getAsJsonObject().get("id").getAsString());
        assertEquals("d2", mergedDecks.get(1).getAsJsonObject().get("id").getAsString());
    }

    @Test
    void deduplicatesMatchesHonorsClearTimestampAndComputesLeaderboard() {
        ProfileStore store = new ProfileStore(tempDir.toFile());
        store.addMatch("Alice", match("1000_game1", "game1-full-uuid", "win", 1000L));
        store.addMatch("alice", match("1001_game1", "game1-full-uuid", "win", 1001L));
        store.addMatch("Alice", match("2000_game2", "game2-full-uuid", "loss", 2000L));
        store.addMatch("Bob", match("3000_game3", "game3-full-uuid", "win", 3000L));
        store.addMatch("Bob", match("4000_game4", "game4-full-uuid", "win", 4000L));

        JsonObject alice = store.get("alice");
        assertEquals(2, alice.getAsJsonArray("matches").size());

        JsonObject lb = store.leaderboard();
        JsonArray rows = lb.getAsJsonArray("profiles");
        assertEquals(2, rows.size());
        assertEquals("bob", rows.get(0).getAsJsonObject().get("username").getAsString());
        assertEquals(2, rows.get(0).getAsJsonObject().get("wins").getAsInt());
        assertEquals("alice", rows.get(1).getAsJsonObject().get("username").getAsString());
        assertEquals(1, rows.get(1).getAsJsonObject().get("wins").getAsInt());

        // Clear Bob's history at t=3500 -> only match at t=4000 survives; older re-sync ignored
        store.clearMatches("bob", 3500L);
        JsonObject stale = new JsonObject();
        JsonArray staleMatches = new JsonArray();
        staleMatches.add(match("3000_game3", "game3-full-uuid", "win", 3000L));
        stale.add("matches", staleMatches);
        JsonObject bobAfter = store.sync("bob", stale);
        assertEquals(1, bobAfter.getAsJsonArray("matches").size());
        assertEquals(4000L, bobAfter.getAsJsonArray("matches").get(0).getAsJsonObject().get("endedAt").getAsLong());
        assertTrue(bobAfter.get("statsClearedAt").getAsLong() >= 3500L);
    }
}
