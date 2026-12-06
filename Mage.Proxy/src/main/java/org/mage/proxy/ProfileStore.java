package org.mage.proxy;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.AtomicMoveNotSupportedException;
import java.nio.file.FileSystems;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.nio.file.attribute.PosixFilePermissions;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.logging.Level;
import java.util.logging.Logger;

/**
 * Per-username persistent profile store for CommanderLab (no passwords).
 *
 * <p>Each user gets one JSON file under {@code profilesDir} containing:
 * <ul>
 *   <li>{@code profile} ({@code flagName}, {@code avatarId})</li>
 *   <li>{@code decks} (full DeckV2 objects keyed by {@code id}, with timestamp merge)</li>
 *   <li>{@code deletedDeckIds} (tombstones keyed by {@code id -> deletedAt} so deletes propagate across devices)</li>
 *   <li>{@code matches} (MatchRecord list deduplicated by {@code id} / {@code gameId}, plus {@code statsClearedAt})</li>
 * </ul>
 */
public final class ProfileStore {

    private static final Logger logger = Logger.getLogger(ProfileStore.class.getName());

    static final int SCHEMA_VERSION = 1;
    static final int MAX_USERNAME_LEN = 32;
    static final int MAX_DECKS = 500;
    static final int MAX_TOMBSTONES = 1000;
    static final int MAX_MATCHES = 500;

    private final File dir;
    private final Object lock = new Object();
    private final Map<String, JsonObject> memoryStore = new HashMap<>();

    public ProfileStore(File dir) {
        this.dir = dir;
        if (this.dir != null && !this.dir.exists()) {
            this.dir.mkdirs();
        }
    }

    static ProfileStore fromConfig(Config config) {
        String raw = config.getProfilesDir();
        if (raw == null || raw.isEmpty()) {
            return new ProfileStore(null);
        }
        return new ProfileStore(new File(raw));
    }

    /** Normalizes a username to its canonical lookup key, or null when invalid. */
    static String normalizeUsername(String raw) {
        if (raw == null) {
            return null;
        }
        String trimmed = raw.trim();
        if (trimmed.isEmpty() || trimmed.length() > MAX_USERNAME_LEN) {
            return null;
        }
        for (int i = 0; i < trimmed.length(); i++) {
            char c = trimmed.charAt(i);
            if (Character.isISOControl(c)) {
                return null;
            }
        }
        return trimmed.toLowerCase(Locale.ROOT);
    }

    /** Path-traversal-proof filename derived strictly from normalized username. */
    static String safeFilename(String normalizedUsername) {
        StringBuilder slug = new StringBuilder();
        for (int i = 0; i < normalizedUsername.length() && slug.length() < 18; i++) {
            char c = normalizedUsername.charAt(i);
            if ((c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '-' || c == '_') {
                slug.append(c);
            } else {
                slug.append('_');
            }
        }
        if (slug.length() == 0) {
            slug.append("user");
        }
        return slug.toString() + "-" + sha256Prefix(normalizedUsername) + ".json";
    }

    private static String sha256Prefix(String value) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8));
            StringBuilder hex = new StringBuilder(16);
            for (int i = 0; i < 8 && i < digest.length; i++) {
                hex.append(Character.forDigit((digest[i] >> 4) & 0xF, 16));
                hex.append(Character.forDigit(digest[i] & 0xF, 16));
            }
            return hex.toString();
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("SHA-256 unavailable", e);
        }
    }

    public JsonObject get(String username) {
        String key = normalizeUsername(username);
        if (key == null) {
            throw new IllegalArgumentException("Invalid username");
        }
        synchronized (lock) {
            JsonObject stored = loadLocked(key, username.trim());
            return stored.deepCopy();
        }
    }

    public JsonObject sync(String username, JsonObject patch) {
        String key = normalizeUsername(username);
        if (key == null) {
            throw new IllegalArgumentException("Invalid username");
        }
        String displayName = username.trim();
        synchronized (lock) {
            JsonObject current = loadLocked(key, displayName);
            JsonObject merged = mergeProfile(current, displayName, patch, System.currentTimeMillis());
            saveLocked(key, merged);
            return merged.deepCopy();
        }
    }

    public JsonObject putDeck(String username, JsonObject deck) {
        if (deck == null || !deck.has("id") || !deck.get("id").isJsonPrimitive()) {
            throw new IllegalArgumentException("Deck must have an id");
        }
        JsonObject patch = new JsonObject();
        JsonArray decks = new JsonArray();
        decks.add(deck.deepCopy());
        patch.add("decks", decks);
        return sync(username, patch);
    }

    public JsonObject deleteDeck(String username, String deckId, long deletedAt) {
        if (deckId == null || deckId.trim().isEmpty()) {
            throw new IllegalArgumentException("deckId is required");
        }
        long ts = deletedAt > 0 ? deletedAt : System.currentTimeMillis();
        JsonObject patch = new JsonObject();
        JsonObject tombstones = new JsonObject();
        tombstones.addProperty(deckId.trim(), ts);
        patch.add("deletedDeckIds", tombstones);
        return sync(username, patch);
    }

    public JsonObject addMatch(String username, JsonObject match) {
        if (match == null) {
            throw new IllegalArgumentException("match is required");
        }
        JsonObject patch = new JsonObject();
        JsonArray matches = new JsonArray();
        matches.add(match.deepCopy());
        patch.add("matches", matches);
        return sync(username, patch);
    }

    public JsonObject clearMatches(String username, long clearedAt) {
        long ts = clearedAt > 0 ? clearedAt : System.currentTimeMillis();
        JsonObject patch = new JsonObject();
        patch.addProperty("statsClearedAt", ts);
        return sync(username, patch);
    }

    public JsonObject leaderboard() {
        synchronized (lock) {
            List<JsonObject> profiles = new ArrayList<>();
            for (JsonObject doc : listAllLocked()) {
                profiles.add(summarize(doc));
            }
            profiles.sort(new Comparator<JsonObject>() {
                @Override
                public int compare(JsonObject a, JsonObject b) {
                    int w = Integer.compare(getInt(b, "wins", 0), getInt(a, "wins", 0));
                    if (w != 0) {
                        return w;
                    }
                    int r = Double.compare(getDouble(b, "winRate", 0.0), getDouble(a, "winRate", 0.0));
                    if (r != 0) {
                        return r;
                    }
                    int g = Integer.compare(getInt(b, "games", 0), getInt(a, "games", 0));
                    if (g != 0) {
                        return g;
                    }
                    return getString(a, "username", "").compareToIgnoreCase(getString(b, "username", ""));
                }
            });
            JsonArray arr = new JsonArray();
            for (JsonObject p : profiles) {
                arr.add(p);
            }
            JsonObject out = new JsonObject();
            out.add("profiles", arr);
            out.addProperty("updatedAt", System.currentTimeMillis());
            return out;
        }
    }

    private JsonObject summarize(JsonObject doc) {
        String username = getString(doc, "username", "");
        String displayName = getString(doc, "displayName", username);
        JsonObject profile = doc.has("profile") && doc.get("profile").isJsonObject()
                ? doc.getAsJsonObject("profile") : new JsonObject();
        JsonArray decks = doc.has("decks") && doc.get("decks").isJsonArray()
                ? doc.getAsJsonArray("decks") : new JsonArray();
        JsonArray matches = doc.has("matches") && doc.get("matches").isJsonArray()
                ? doc.getAsJsonArray("matches") : new JsonArray();

        int wins = 0;
        int losses = 0;
        long lastPlayedAt = 0L;
        for (JsonElement el : matches) {
            if (!el.isJsonObject()) {
                continue;
            }
            JsonObject m = el.getAsJsonObject();
            String res = getString(m, "result", "");
            if ("win".equals(res)) {
                wins++;
            } else if ("loss".equals(res)) {
                losses++;
            }
            long ended = getLong(m, "endedAt", 0L);
            if (ended > lastPlayedAt) {
                lastPlayedAt = ended;
            }
        }
        int games = wins + losses;
        double winRate = games > 0 ? (double) wins / (double) games : 0.0;

        JsonObject summary = new JsonObject();
        summary.addProperty("username", username);
        summary.addProperty("displayName", displayName);
        if (profile.has("flagName") && profile.get("flagName").isJsonPrimitive()) {
            summary.addProperty("flagName", profile.get("flagName").getAsString());
        }
        if (profile.has("avatarId") && profile.get("avatarId").isJsonPrimitive()) {
            summary.addProperty("avatarId", profile.get("avatarId").getAsInt());
        }
        summary.addProperty("games", games);
        summary.addProperty("wins", wins);
        summary.addProperty("losses", losses);
        summary.addProperty("winRate", winRate);
        summary.addProperty("deckCount", decks.size());
        summary.addProperty("lastPlayedAt", lastPlayedAt);
        return summary;
    }

    private static JsonObject emptyProfile(String normalizedUsername, String displayName, long now) {
        JsonObject doc = new JsonObject();
        doc.addProperty("schema", SCHEMA_VERSION);
        doc.addProperty("username", normalizedUsername);
        doc.addProperty("displayName", displayName);
        doc.addProperty("updatedAt", now);
        doc.add("profile", new JsonObject());
        doc.add("decks", new JsonArray());
        doc.add("deletedDeckIds", new JsonObject());
        doc.add("matches", new JsonArray());
        JsonObject stats = new JsonObject();
        stats.addProperty("wins", 0);
        stats.addProperty("losses", 0);
        stats.addProperty("gamesPlayed", 0);
        doc.add("stats", stats);
        doc.addProperty("statsClearedAt", 0L);
        return doc;
    }

    private JsonObject loadLocked(String key, String displayName) {
        if (dir == null) {
            JsonObject existing = memoryStore.get(key);
            if (existing != null) {
                return existing.deepCopy();
            }
            return emptyProfile(key, displayName, 0L);
        }
        File target = new File(dir, safeFilename(key));
        if (!target.isFile()) {
            return emptyProfile(key, displayName, 0L);
        }
        try {
            String raw = new String(Files.readAllBytes(target.toPath()), StandardCharsets.UTF_8);
            JsonObject parsed = JsonParser.parseString(raw).getAsJsonObject();
            if (!parsed.has("username")) {
                parsed.addProperty("username", key);
            }
            if (!parsed.has("displayName")) {
                parsed.addProperty("displayName", displayName);
            }
            return parsed;
        } catch (Exception ex) {
            logger.log(Level.WARNING, "Failed to read profile " + target.getName() + ", returning empty", ex);
            return emptyProfile(key, displayName, 0L);
        }
    }

    private List<JsonObject> listAllLocked() {
        List<JsonObject> list = new ArrayList<>();
        if (dir == null) {
            list.addAll(memoryStore.values());
            return list;
        }
        File[] files = dir.listFiles();
        if (files == null) {
            return list;
        }
        for (File f : files) {
            if (!f.isFile() || !f.getName().endsWith(".json") || f.getName().startsWith(".")) {
                continue;
            }
            try {
                String raw = new String(Files.readAllBytes(f.toPath()), StandardCharsets.UTF_8);
                JsonElement el = JsonParser.parseString(raw);
                if (el != null && el.isJsonObject()) {
                    list.add(el.getAsJsonObject());
                }
            } catch (Exception ex) {
                logger.log(Level.FINE, "Skipping unreadable profile file " + f.getName(), ex);
            }
        }
        return list;
    }

    private void saveLocked(String key, JsonObject doc) {
        if (dir == null) {
            memoryStore.put(key, doc.deepCopy());
            return;
        }
        if (!dir.exists()) {
            dir.mkdirs();
        }
        Path base = dir.toPath();
        Path target = base.resolve(safeFilename(key));
        Path tmp = null;
        try {
            tmp = Files.createTempFile(base, ".profile-", ".tmp");
            try {
                if (FileSystems.getDefault().supportedFileAttributeViews().contains("posix")) {
                    Files.setPosixFilePermissions(tmp, PosixFilePermissions.fromString("rw-------"));
                }
            } catch (Exception ignored) {
            }
            Files.write(tmp, doc.toString().getBytes(StandardCharsets.UTF_8));
            try {
                Files.move(tmp, target, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
            } catch (AtomicMoveNotSupportedException ignored) {
                Files.move(tmp, target, StandardCopyOption.REPLACE_EXISTING);
            }
        } catch (IOException ex) {
            logger.log(Level.WARNING, "Failed to persist profile for " + key, ex);
            if (tmp != null) {
                try {
                    Files.deleteIfExists(tmp);
                } catch (IOException ignored) {
                }
            }
        }
    }

    static JsonObject mergeProfile(JsonObject current, String displayName, JsonObject patch, long now) {
        JsonObject out = emptyProfile(
                getString(current, "username", displayName.toLowerCase(Locale.ROOT)),
                displayName.isEmpty() ? getString(current, "displayName", "") : displayName,
                now
        );

        // 1. Merge profile appearance
        JsonObject mergedProfile = new JsonObject();
        copyProfileFields(current.has("profile") && current.get("profile").isJsonObject()
                ? current.getAsJsonObject("profile") : null, mergedProfile);
        if (patch != null && patch.has("profile") && patch.get("profile").isJsonObject()) {
            copyProfileFields(patch.getAsJsonObject("profile"), mergedProfile);
        }
        out.add("profile", mergedProfile);

        // 2. Merge deletedDeckIds tombstones
        Map<String, Long> tombstones = new LinkedHashMap<>();
        collectTombstones(current, tombstones);
        if (patch != null) {
            collectTombstones(patch, tombstones);
        }

        // 3. Merge decks by id, respecting tombstones & keeping newest updatedAt
        Map<String, JsonObject> deckMap = new LinkedHashMap<>();
        collectDecks(current, deckMap);
        if (patch != null) {
            collectDecks(patch, deckMap);
        }

        List<JsonObject> finalDecks = new ArrayList<>();
        for (Map.Entry<String, JsonObject> entry : deckMap.entrySet()) {
            String deckId = entry.getKey();
            JsonObject deck = entry.getValue();
            long deckUpdated = getLong(deck, "updatedAt", 0L);
            Long deletedAt = tombstones.get(deckId);
            if (deletedAt != null && deletedAt.longValue() >= deckUpdated) {
                continue;
            }
            if (deletedAt != null && deckUpdated > deletedAt.longValue()) {
                tombstones.remove(deckId);
            }
            finalDecks.add(deck);
        }
        finalDecks.sort(new Comparator<JsonObject>() {
            @Override
            public int compare(JsonObject a, JsonObject b) {
                return Long.compare(getLong(b, "updatedAt", 0L), getLong(a, "updatedAt", 0L));
            }
        });
        if (finalDecks.size() > MAX_DECKS) {
            finalDecks = new ArrayList<>(finalDecks.subList(0, MAX_DECKS));
        }

        JsonArray decksOut = new JsonArray();
        for (JsonObject d : finalDecks) {
            decksOut.add(d);
        }
        out.add("decks", decksOut);

        List<Map.Entry<String, Long>> sortedTombs = new ArrayList<>(tombstones.entrySet());
        sortedTombs.sort(new Comparator<Map.Entry<String, Long>>() {
            @Override
            public int compare(Map.Entry<String, Long> a, Map.Entry<String, Long> b) {
                return Long.compare(b.getValue(), a.getValue());
            }
        });
        JsonObject tombsOut = new JsonObject();
        for (int i = 0; i < sortedTombs.size() && i < MAX_TOMBSTONES; i++) {
            Map.Entry<String, Long> e = sortedTombs.get(i);
            tombsOut.addProperty(e.getKey(), e.getValue());
        }
        out.add("deletedDeckIds", tombsOut);

        // 4. Merge matches & statsClearedAt
        long clearedAt = getLong(current, "statsClearedAt", 0L);
        if (patch != null) {
            clearedAt = Math.max(clearedAt, getLong(patch, "statsClearedAt", 0L));
        }
        out.addProperty("statsClearedAt", clearedAt);

        Map<String, JsonObject> byMatchId = new LinkedHashMap<>();
        Set<String> seenGameIds = new HashSet<>();
        collectMatches(current, clearedAt, byMatchId, seenGameIds);
        if (patch != null) {
            collectMatches(patch, clearedAt, byMatchId, seenGameIds);
        }
        List<JsonObject> finalMatches = new ArrayList<>(byMatchId.values());
        finalMatches.sort(new Comparator<JsonObject>() {
            @Override
            public int compare(JsonObject a, JsonObject b) {
                return Long.compare(getLong(b, "endedAt", 0L), getLong(a, "endedAt", 0L));
            }
        });
        if (finalMatches.size() > MAX_MATCHES) {
            finalMatches = new ArrayList<>(finalMatches.subList(0, MAX_MATCHES));
        }
        JsonArray matchesOut = new JsonArray();
        int wins = 0;
        int losses = 0;
        for (JsonObject m : finalMatches) {
            matchesOut.add(m);
            String res = getString(m, "result", "");
            if ("win".equals(res)) {
                wins++;
            } else if ("loss".equals(res)) {
                losses++;
            }
        }
        out.add("matches", matchesOut);
        JsonObject statsOut = new JsonObject();
        statsOut.addProperty("wins", wins);
        statsOut.addProperty("losses", losses);
        statsOut.addProperty("gamesPlayed", wins + losses);
        out.add("stats", statsOut);
        return out;
    }

    private static void copyProfileFields(JsonObject src, JsonObject dst) {
        if (src == null) {
            return;
        }
        if (src.has("flagName") && src.get("flagName").isJsonPrimitive()) {
            String flag = src.get("flagName").getAsString().trim();
            if (!flag.isEmpty()) {
                dst.addProperty("flagName", flag);
            }
        }
        if (src.has("avatarId") && src.get("avatarId").isJsonPrimitive()) {
            try {
                int avatar = src.get("avatarId").getAsInt();
                if (avatar >= 0) {
                    dst.addProperty("avatarId", avatar);
                }
            } catch (NumberFormatException ignored) {
            }
        }
    }

    private static void collectTombstones(JsonObject source, Map<String, Long> out) {
        if (source == null || !source.has("deletedDeckIds") || !source.get("deletedDeckIds").isJsonObject()) {
            return;
        }
        JsonObject obj = source.getAsJsonObject("deletedDeckIds");
        for (Map.Entry<String, JsonElement> e : obj.entrySet()) {
            if (!e.getValue().isJsonPrimitive()) {
                continue;
            }
            try {
                long ts = e.getValue().getAsLong();
                Long prev = out.get(e.getKey());
                if (prev == null || ts > prev.longValue()) {
                    out.put(e.getKey(), ts);
                }
            } catch (NumberFormatException ignored) {
            }
        }
    }

    private static void collectDecks(JsonObject source, Map<String, JsonObject> byId) {
        if (source == null || !source.has("decks") || !source.get("decks").isJsonArray()) {
            return;
        }
        for (JsonElement el : source.getAsJsonArray("decks")) {
            if (!el.isJsonObject()) {
                continue;
            }
            JsonObject deck = el.getAsJsonObject();
            String id = getString(deck, "id", "");
            if (id.isEmpty()) {
                continue;
            }
            JsonObject prev = byId.get(id);
            if (prev == null || getLong(deck, "updatedAt", 0L) >= getLong(prev, "updatedAt", 0L)) {
                byId.put(id, deck.deepCopy());
            }
        }
    }

    private static void collectMatches(JsonObject source, long clearedAt,
                                       Map<String, JsonObject> byId, Set<String> seenGameIds) {
        if (source == null || !source.has("matches") || !source.get("matches").isJsonArray()) {
            return;
        }
        for (JsonElement el : source.getAsJsonArray("matches")) {
            if (!el.isJsonObject()) {
                continue;
            }
            JsonObject match = el.getAsJsonObject();
            long endedAt = getLong(match, "endedAt", 0L);
            if (endedAt <= 0L || endedAt <= clearedAt) {
                continue;
            }
            String gameId = getString(match, "gameId", "");
            String id = getString(match, "id", "");
            if (id.isEmpty()) {
                String shortGame = gameId.isEmpty() ? "nogame" : gameId.substring(0, Math.min(8, gameId.length()));
                id = endedAt + "_" + shortGame;
            }
            String shortGame = gameId.isEmpty() ? "" : gameId.substring(0, Math.min(8, gameId.length()));
            if (!shortGame.isEmpty() && seenGameIds.contains(shortGame)) {
                continue;
            }
            if (byId.containsKey(id)) {
                continue;
            }
            JsonObject copy = match.deepCopy();
            copy.addProperty("id", id);
            byId.put(id, copy);
            if (!shortGame.isEmpty()) {
                seenGameIds.add(shortGame);
            }
        }
    }

    private static String getString(JsonObject obj, String key, String fallback) {
        if (obj == null || !obj.has(key) || !obj.get(key).isJsonPrimitive()) {
            return fallback;
        }
        return obj.get(key).getAsString();
    }

    private static int getInt(JsonObject obj, String key, int fallback) {
        if (obj == null || !obj.has(key) || !obj.get(key).isJsonPrimitive()) {
            return fallback;
        }
        try {
            return obj.get(key).getAsInt();
        } catch (NumberFormatException ex) {
            return fallback;
        }
    }

    private static long getLong(JsonObject obj, String key, long fallback) {
        if (obj == null || !obj.has(key) || !obj.get(key).isJsonPrimitive()) {
            return fallback;
        }
        try {
            return obj.get(key).getAsLong();
        } catch (NumberFormatException ex) {
            return fallback;
        }
    }

    private static double getDouble(JsonObject obj, String key, double fallback) {
        if (obj == null || !obj.has(key) || !obj.get(key).isJsonPrimitive()) {
            return fallback;
        }
        try {
            return obj.get(key).getAsDouble();
        } catch (NumberFormatException ex) {
            return fallback;
        }
    }
}
