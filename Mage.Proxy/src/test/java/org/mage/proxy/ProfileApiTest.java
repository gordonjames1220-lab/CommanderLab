package org.mage.proxy;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.Path;
import java.util.Collections;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

class ProfileApiTest {

    @TempDir
    Path tempDir;

    private static final Set<String> ORIGINS = Collections.singleton("http://100.88.183.66:5173");

    @Test
    void supportsGetSyncAndLeaderboardOverHttpWithCors() {
        ProfileStore store = new ProfileStore(tempDir.toFile());

        StatsApi.Response preflight = ProfileApi.handle(
                "OPTIONS", ProfileApi.PROFILE_SYNC_PATH, null, null, "http://100.88.183.66:5173", ORIGINS, store);
        assertEquals(204, preflight.status);
        assertEquals("http://100.88.183.66:5173", preflight.headers.get("Access-Control-Allow-Origin"));

        String syncBody = "{\"username\":\"Alice\",\"profile\":{\"flagName\":\"ca\",\"avatarId\":7}}";
        StatsApi.Response syncRes = ProfileApi.handle(
                "POST", ProfileApi.PROFILE_SYNC_PATH, null, syncBody, "http://100.88.183.66:5173", ORIGINS, store);
        assertEquals(200, syncRes.status);
        JsonObject synced = JsonParser.parseString(syncRes.body).getAsJsonObject();
        assertEquals("alice", synced.get("username").getAsString());

        StatsApi.Response getRes = ProfileApi.handle(
                "GET", ProfileApi.PROFILE_PATH, "username=alice", null, null, ORIGINS, store);
        assertEquals(200, getRes.status);
        assertTrue(getRes.body.contains("\"flagName\":\"ca\""));

        StatsApi.Response lbRes = ProfileApi.handle(
                "GET", ProfileApi.PROFILES_PATH, null, null, null, ORIGINS, store);
        assertEquals(200, lbRes.status);
        assertTrue(lbRes.body.contains("\"username\":\"alice\""));
    }

    @Test
    void rejectsBadUsernamesMethodsAndMalformedJson() {
        ProfileStore store = new ProfileStore(tempDir.toFile());
        assertEquals(400, ProfileApi.handle("GET", ProfileApi.PROFILE_PATH, null, null, null, ORIGINS, store).status);
        assertEquals(405, ProfileApi.handle("DELETE", ProfileApi.PROFILES_PATH, null, null, null, ORIGINS, store).status);
        assertEquals(400, ProfileApi.handle("POST", ProfileApi.PROFILE_SYNC_PATH, null, "{bad", null, ORIGINS, store).status);
    }
}
