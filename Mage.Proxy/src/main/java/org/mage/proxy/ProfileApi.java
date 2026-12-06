package org.mage.proxy;

import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;

/**
 * HTTP endpoints on port 8788 for CommanderLab player profiles, decks, and match history:
 * {@code GET /api/profiles}, {@code GET /api/profile?username=}, and {@code POST /api/profile/sync}.
 */
final class ProfileApi {

    static final String PROFILES_PATH = "/api/profiles";
    static final String PROFILE_PATH = "/api/profile";
    static final String PROFILE_SYNC_PATH = "/api/profile/sync";
    static final int MAX_BODY_BYTES = 8 * 1024 * 1024;

    private ProfileApi() {
    }

    static boolean handlesPath(String path) {
        return PROFILES_PATH.equals(path) || PROFILE_PATH.equals(path) || PROFILE_SYNC_PATH.equals(path);
    }

    static StatsApi.Response handle(String method, String path, String rawQuery, String body, String origin,
                                    Set<String> allowedOrigins, ProfileStore store) {
        Map<String, String> headers = new LinkedHashMap<>();
        applyCors(headers, origin, allowedOrigins);
        headers.put("Content-Type", StatsApi.JSON_CONTENT_TYPE);
        headers.put("Cache-Control", "no-store");

        if ("OPTIONS".equalsIgnoreCase(method)) {
            headers.put("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
            headers.put("Access-Control-Allow-Headers", "Content-Type");
            headers.put("Access-Control-Max-Age", "600");
            return new StatsApi.Response(204, null, headers);
        }

        if (store == null) {
            return error(503, "profiles_unavailable", headers);
        }

        if (PROFILES_PATH.equals(path)) {
            if (!"GET".equalsIgnoreCase(method)) {
                headers.put("Allow", "GET, OPTIONS");
                return error(405, "method_not_allowed", headers);
            }
            return new StatsApi.Response(200, store.leaderboard().toString(), headers);
        }

        if (PROFILE_PATH.equals(path)) {
            if (!"GET".equalsIgnoreCase(method)) {
                headers.put("Allow", "GET, OPTIONS");
                return error(405, "method_not_allowed", headers);
            }
            String username = StatsApi.queryParam(rawQuery, "username");
            if (ProfileStore.normalizeUsername(username) == null) {
                return error(400, "bad_username", headers);
            }
            return new StatsApi.Response(200, store.get(username).toString(), headers);
        }

        if (PROFILE_SYNC_PATH.equals(path)) {
            if (!"POST".equalsIgnoreCase(method)) {
                headers.put("Allow", "POST, OPTIONS");
                return error(405, "method_not_allowed", headers);
            }
            if (body == null || body.trim().isEmpty()) {
                return error(400, "bad_json", headers);
            }
            try {
                JsonElement el = JsonParser.parseString(body);
                if (!el.isJsonObject()) {
                    return error(400, "bad_json", headers);
                }
                JsonObject patch = el.getAsJsonObject();
                String username = patch.has("username") && patch.get("username").isJsonPrimitive()
                        ? patch.get("username").getAsString()
                        : StatsApi.queryParam(rawQuery, "username");
                if (ProfileStore.normalizeUsername(username) == null) {
                    return error(400, "bad_username", headers);
                }
                return new StatsApi.Response(200, store.sync(username, patch).toString(), headers);
            } catch (Exception ex) {
                return error(400, "bad_json", headers);
            }
        }

        return error(404, "not_found", headers);
    }

    private static StatsApi.Response error(int status, String code, Map<String, String> headers) {
        JsonObject err = new JsonObject();
        err.addProperty("error", code);
        return new StatsApi.Response(status, err.toString(), headers);
    }

    static void applyCors(Map<String, String> headers, String origin, Set<String> allowedOrigins) {
        StatsApi.applyCors(headers, origin, allowedOrigins);
        if (headers.containsKey("Access-Control-Allow-Origin")) {
            return;
        }
        if (origin != null && !origin.isEmpty() && !"*".equals(origin) && (allowedOrigins == null || allowedOrigins.isEmpty())) {
            try {
                String host = new java.net.URI(origin).getHost();
                if (host != null) {
                    String h = host.toLowerCase(java.util.Locale.ROOT);
                    if (h.equals("localhost") || h.equals("127.0.0.1") || h.equals("::1")
                            || h.startsWith("100.") || h.startsWith("192.168.") || h.startsWith("10.")) {
                        headers.put("Access-Control-Allow-Origin", origin);
                    }
                }
            } catch (Exception ignored) {
            }
        }
    }
}
