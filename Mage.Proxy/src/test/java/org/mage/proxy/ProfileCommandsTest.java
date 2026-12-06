package org.mage.proxy;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import mage.remote.SessionImpl;
import org.java_websocket.WebSocket;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

class ProfileCommandsTest {

    @TempDir
    Path tempDir;

    static final class CapturingGateway extends Gateway {
        final List<String> sent = new ArrayList<>();

        CapturingGateway(String profilesDir) {
            super(Config.parse(new String[]{"--wsPort", "0", "--profilesDir", profilesDir}));
        }

        @Override
        public void send(WebSocket conn, String json) {
            sent.add(json);
        }
    }

    static final class StubCtx implements CommandContext {
        final SessionImpl session = new SessionImpl(null);
        final CapturingGateway gateway;
        String username;

        StubCtx(String profilesDir, String username) {
            this.gateway = new CapturingGateway(profilesDir);
            this.username = username;
        }

        @Override
        public SessionImpl session() {
            return session;
        }

        @Override
        public Gateway gateway() {
            return gateway;
        }

        @Override
        public boolean isConnected() {
            return username != null;
        }

        @Override
        public void sendFailure(WebSocket conn, String action, String requestId, long start) {
        }

        @Override
        public void replayGameState(WebSocket conn, java.util.UUID gameId) {
        }

        @Override
        public void markGameActive(java.util.UUID gameId) {
        }

        @Override
        public void markGameInactive(java.util.UUID gameId) {
        }

        @Override
        public ReplayCache.Prompt takePrompt(java.util.UUID gameId, boolean onlySelect) {
            return null;
        }

        @Override
        public void restorePrompt(java.util.UUID gameId, ReplayCache.Prompt prompt) {
        }

        @Override
        public mage.players.net.UserData withConnectionProfile(mage.players.net.UserData prefs, String appearance) {
            return prefs;
        }

        @Override
        public void startSims(JsonObject args, java.util.UUID roomId, java.util.UUID tableId) {
        }

        @Override
        public boolean simEnabled() {
            return false;
        }

        @Override
        public ProfileStore profileStore() {
            return gateway.profileStore();
        }

        @Override
        public String profileUsername() {
            return username;
        }
    }

    @Test
    void handlesDeckMatchSyncAndLeaderboardCommands() {
        StubCtx ctx = new StubCtx(tempDir.toString(), "Alice");

        JsonObject deck = new JsonObject();
        deck.addProperty("id", "d-1");
        deck.addProperty("name", "Muldrotha");
        deck.addProperty("updatedAt", 100L);
        deck.add("cards", new JsonArray());
        deck.add("sideboard", new JsonArray());
        JsonObject putArgs = new JsonObject();
        putArgs.add("deck", deck);

        assertTrue(ProfileCommands.handle("profilePutDeck", null, "1", putArgs, ctx));
        JsonObject putRes = JsonParser.parseString(ctx.gateway.sent.get(0)).getAsJsonObject();
        assertTrue(putRes.get("ok").getAsBoolean());

        JsonObject match = new JsonObject();
        match.addProperty("id", "500_g1");
        match.addProperty("gameId", "g1");
        match.addProperty("result", "win");
        match.addProperty("endedAt", 500L);
        JsonObject addMatchArgs = new JsonObject();
        addMatchArgs.add("match", match);

        assertTrue(ProfileCommands.handle("profileAddMatch", null, "2", addMatchArgs, ctx));
        assertTrue(ProfileCommands.handle("profileGet", null, "3", new JsonObject(), ctx));
        JsonObject getRes = JsonParser.parseString(ctx.gateway.sent.get(2)).getAsJsonObject();
        JsonObject data = getRes.getAsJsonObject("data");
        assertEquals(1, data.getAsJsonArray("decks").size());
        assertEquals(1, data.getAsJsonArray("matches").size());

        JsonObject delArgs = new JsonObject();
        delArgs.addProperty("deckId", "d-1");
        delArgs.addProperty("deletedAt", 200L);
        assertTrue(ProfileCommands.handle("profileDeleteDeck", null, "4", delArgs, ctx));

        assertTrue(ProfileCommands.handle("profileLeaderboard", null, "5", new JsonObject(), ctx));
        JsonObject lbRes = JsonParser.parseString(ctx.gateway.sent.get(4)).getAsJsonObject();
        assertEquals(1, lbRes.getAsJsonObject("data").getAsJsonArray("profiles").get(0).getAsJsonObject().get("wins").getAsInt());
    }

    @Test
    void rejectsMutationsWhenSessionHasNoUsername() {
        StubCtx ctx = new StubCtx(tempDir.toString(), null);
        assertTrue(ProfileCommands.handle("profileGet", null, "1", new JsonObject(), ctx));
        JsonObject res = JsonParser.parseString(ctx.gateway.sent.get(0)).getAsJsonObject();
        assertFalse(res.get("ok").getAsBoolean());
        assertEquals(ProxyProtocol.ERR_NOT_AUTHORIZED, res.get("errorCode").getAsString());
    }
}
