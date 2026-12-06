package org.mage.proxy;

import com.google.gson.JsonObject;
import org.java_websocket.WebSocket;

/**
 * Authenticated WebSocket commands for per-username profile, deck, and match history sync.
 * All writes target the active connection's authenticated username so one user cannot mutate another.
 */
final class ProfileCommands {

    private ProfileCommands() {
    }

    static boolean handle(String action, WebSocket conn, String requestId, JsonObject args, CommandContext ctx) {
        ProfileStore store = ctx.profileStore();
        switch (action) {
            case "profileGet": {
                String user = ctx.profileUsername();
                if (user == null || user.trim().isEmpty()) {
                    ctx.gateway().send(conn, ProxyProtocol.resultJson(action, requestId, false,
                            ProxyProtocol.ERR_NOT_AUTHORIZED, "not connected"));
                    return true;
                }
                ctx.gateway().send(conn, ProxyProtocol.resultJson(action, requestId, true, null, store.get(user)));
                return true;
            }
            case "profileSync": {
                String user = ctx.profileUsername();
                if (user == null || user.trim().isEmpty()) {
                    ctx.gateway().send(conn, ProxyProtocol.resultJson(action, requestId, false,
                            ProxyProtocol.ERR_NOT_AUTHORIZED, "not connected"));
                    return true;
                }
                ctx.gateway().send(conn, ProxyProtocol.resultJson(action, requestId, true, null, store.sync(user, args)));
                return true;
            }
            case "profilePutDeck": {
                String user = ctx.profileUsername();
                if (user == null || user.trim().isEmpty()) {
                    ctx.gateway().send(conn, ProxyProtocol.resultJson(action, requestId, false,
                            ProxyProtocol.ERR_NOT_AUTHORIZED, "not connected"));
                    return true;
                }
                JsonObject deck = args != null && args.has("deck") && args.get("deck").isJsonObject()
                        ? args.getAsJsonObject("deck") : null;
                JsonObject updated = store.putDeck(user, deck);
                JsonObject out = new JsonObject();
                out.addProperty("updatedAt", updated.get("updatedAt").getAsLong());
                if (deck != null && deck.has("id")) {
                    out.addProperty("deckId", deck.get("id").getAsString());
                }
                ctx.gateway().send(conn, ProxyProtocol.resultJson(action, requestId, true, null, out));
                return true;
            }
            case "profileDeleteDeck": {
                String user = ctx.profileUsername();
                if (user == null || user.trim().isEmpty()) {
                    ctx.gateway().send(conn, ProxyProtocol.resultJson(action, requestId, false,
                            ProxyProtocol.ERR_NOT_AUTHORIZED, "not connected"));
                    return true;
                }
                String deckId = JsonArgs.str(args, "deckId", "");
                long deletedAt = args != null && args.has("deletedAt") && args.get("deletedAt").isJsonPrimitive()
                        ? safeLong(args.get("deletedAt").getAsString(), System.currentTimeMillis())
                        : System.currentTimeMillis();
                JsonObject updated = store.deleteDeck(user, deckId, deletedAt);
                JsonObject out = new JsonObject();
                out.addProperty("deckId", deckId);
                out.addProperty("updatedAt", updated.get("updatedAt").getAsLong());
                ctx.gateway().send(conn, ProxyProtocol.resultJson(action, requestId, true, null, out));
                return true;
            }
            case "profileAddMatch": {
                String user = ctx.profileUsername();
                if (user == null || user.trim().isEmpty()) {
                    ctx.gateway().send(conn, ProxyProtocol.resultJson(action, requestId, false,
                            ProxyProtocol.ERR_NOT_AUTHORIZED, "not connected"));
                    return true;
                }
                JsonObject match = args != null && args.has("match") && args.get("match").isJsonObject()
                        ? args.getAsJsonObject("match") : null;
                JsonObject updated = store.addMatch(user, match);
                JsonObject out = new JsonObject();
                out.add("matches", updated.getAsJsonArray("matches"));
                ctx.gateway().send(conn, ProxyProtocol.resultJson(action, requestId, true, null, out));
                return true;
            }
            case "profileClearMatches": {
                String user = ctx.profileUsername();
                if (user == null || user.trim().isEmpty()) {
                    ctx.gateway().send(conn, ProxyProtocol.resultJson(action, requestId, false,
                            ProxyProtocol.ERR_NOT_AUTHORIZED, "not connected"));
                    return true;
                }
                long clearedAt = args != null && args.has("clearedAt") && args.get("clearedAt").isJsonPrimitive()
                        ? safeLong(args.get("clearedAt").getAsString(), System.currentTimeMillis())
                        : System.currentTimeMillis();
                JsonObject updated = store.clearMatches(user, clearedAt);
                ctx.gateway().send(conn, ProxyProtocol.resultJson(action, requestId, true, null, updated));
                return true;
            }
            case "profileLeaderboard": {
                ctx.gateway().send(conn, ProxyProtocol.resultJson(action, requestId, true, null, store.leaderboard()));
                return true;
            }
            default:
                return false;
        }
    }

    private static long safeLong(String raw, long fallback) {
        try {
            return Long.parseLong(raw);
        } catch (NumberFormatException ex) {
            return fallback;
        }
    }
}
