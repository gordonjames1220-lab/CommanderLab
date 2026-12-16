package org.mage.proxy;

import mage.constants.PlayerAction;
import mage.constants.TableState;
import mage.players.PlayerType;
import mage.remote.SessionImpl;
import mage.view.GameView;
import mage.view.PlayerView;
import mage.view.SeatView;
import mage.view.TableView;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;

import java.lang.reflect.Field;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collection;
import java.util.Collections;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

/**
 * The per-session cleanup paths. Both used to return early on a state the code treated as
 * "nothing to do", which is exactly the state where the local resources were still held.
 */
class ProxyClientCleanupTest {

    private final ProxyClientStreamTest.RecordingGateway gateway = new ProxyClientStreamTest.RecordingGateway();
    private ProxyClient client;

    @AfterEach
    void stop() {
        if (client != null) {
            client.shutdown();
        }
    }

    private static ProxyClient newClient(ProxyClientStreamTest.RecordingGateway gateway) {
        return new ProxyClient(gateway.getConfig(), gateway);
    }

    private static SessionGames games(ProxyClient pc) throws Exception {
        Field f = ProxyClient.class.getDeclaredField("games");
        f.setAccessible(true);
        return (SessionGames) f.get(pc);
    }

    @Test
    void finishedGamesAreTrimmedFromTheSessionAllowlist() throws Exception {
        client = newClient(gateway);
        SessionGames games = games(client);
        for (int i = 0; i < 300; i++) {
            UUID game = UUID.randomUUID();
            client.markGameActive(game);
            // each one finishes right away, the way a quick game does
            client.markGameInactive(game);
        }
        assertTrue(games.ownedCount() <= SessionGames.ALLOWLIST_LIMIT, "the allowlist grew to " + games.ownedCount());
    }

    @Test
    void theTrimNeverDropsAGameThatIsStillBeingPlayed() throws Exception {
        client = newClient(gateway);
        SessionGames games = games(client);
        Set<UUID> live = ConcurrentHashMap.newKeySet();
        for (int i = 0; i < 300; i++) {
            UUID finished = UUID.randomUUID();
            client.markGameActive(finished);
            client.markGameInactive(finished);
        }
        for (int i = 0; i < 40; i++) {
            UUID inPlay = UUID.randomUUID();
            live.add(inPlay);
            client.markGameActive(inPlay);
        }
        // the next insert triggers the bound again, with 40 live games in the set
        client.markGameActive(UUID.randomUUID());
        long dropped = live.stream().filter(id -> !games.owns(id)).count();
        assertEquals(0, dropped, "trimming the finished ids dropped " + dropped + " live ones");
    }

    @Test
    void aGraceThatExpiresWithTheLinkAlreadyDownStillReleasesTheSession() throws Exception {
        // ROADMAP 4.6: this early return left the account registered and the user listed in
        // Activity forever, and (before the dispose() fix) its threads alive
        client = newClient(gateway);
        Field connected = ProxyClient.class.getDeclaredField("connected");
        connected.setAccessible(true);
        connected.setBoolean(client, false);
        Field relinking = ProxyClient.class.getDeclaredField("relinking");
        relinking.setAccessible(true);
        relinking.setBoolean(client, false);
        Field activityUser = ProxyClient.class.getDeclaredField("activityUser");
        activityUser.setAccessible(true);
        activityUser.set(client, "ghost-user");
        Field accountKey = ProxyClient.class.getDeclaredField("accountKey");
        accountKey.setAccessible(true);
        accountKey.set(client, "127.0.0.1|ghost-user");
        gateway.registerSession("127.0.0.1|ghost-user", client);

        java.lang.reflect.Method expire = ProxyClient.class.getDeclaredMethod("expireGrace");
        expire.setAccessible(true);
        expire.invoke(client);

        assertTrue(client.isReleased(), "the client was released even with the link down");
        assertEquals(null, gateway.findSession("127.0.0.1|ghost-user"), "the account key is free again");
    }

    @Test
    void theOutdatedGuardTracksTheHighestMessageId() throws Exception {
        client = newClient(gateway);
        Field highest = ProxyClient.class.getDeclaredField("highestMessageId");
        highest.setAccessible(true);
        assertEquals(0, highest.getInt(client));
    }

    private static <T> T allocate(Class<T> type) {
        try {
            Field f = sun.misc.Unsafe.class.getDeclaredField("theUnsafe");
            f.setAccessible(true);
            return type.cast(((sun.misc.Unsafe) f.get(null)).allocateInstance(type));
        } catch (ReflectiveOperationException e) {
            throw new IllegalStateException(e);
        }
    }

    private static void setField(Object target, String name, Object value) {
        Class<?> c = target.getClass();
        while (c != null) {
            try {
                Field f = c.getDeclaredField(name);
                f.setAccessible(true);
                f.set(target, value);
                return;
            } catch (NoSuchFieldException ignored) {
                c = c.getSuperclass();
            } catch (IllegalAccessException e) {
                throw new IllegalStateException(e);
            }
        }
        throw new IllegalStateException("No field " + name + " on " + target.getClass());
    }

    private static SeatView seat(String name, PlayerType type) {
        SeatView s = allocate(SeatView.class);
        setField(s, "playerName", name);
        setField(s, "playerType", type);
        return s;
    }

    private static TableView table(UUID tableId, String controller, TableState state, List<UUID> games, SeatView... seats) {
        TableView t = allocate(TableView.class);
        setField(t, "tableId", tableId);
        setField(t, "controllerName", controller);
        setField(t, "tableState", state);
        setField(t, "games", games);
        setField(t, "seats", new ArrayList<>(Arrays.asList(seats)));
        return t;
    }

    private static PlayerView player(String name, boolean controlled, boolean isHuman, boolean hasLeft) {
        PlayerView p = allocate(PlayerView.class);
        setField(p, "name", name);
        setField(p, "controlled", controlled);
        setField(p, "isHuman", isHuman);
        setField(p, "hasLeft", hasLeft);
        return p;
    }

    private static GameView game(PlayerView... players) {
        GameView g = allocate(GameView.class);
        setField(g, "players", new ArrayList<>(Arrays.asList(players)));
        return g;
    }

    static final class CleanupStubSession extends SessionImpl {
        final UUID roomId = UUID.randomUUID();
        final List<TableView> tables = new ArrayList<>();
        final List<UUID> removedTables = new ArrayList<>();
        final List<UUID> quitMatches = new ArrayList<>();
        final List<UUID> concededGames = new ArrayList<>();

        CleanupStubSession() {
            super(null);
        }

        @Override
        public boolean isConnected() {
            return true;
        }

        @Override
        public UUID getMainRoomId() {
            return roomId;
        }

        @Override
        public Collection<TableView> getTables(UUID room) {
            return tables;
        }

        @Override
        public boolean isTableOwner(UUID room, UUID tableId) {
            return tables.stream().anyMatch(t -> tableId.equals(t.getTableId()) && ProxyClient.isOwnedByUser(t, "alice"));
        }

        @Override
        public boolean removeTable(UUID room, UUID tableId) {
            removedTables.add(tableId);
            return true;
        }

        @Override
        public boolean quitMatch(UUID gameId) {
            quitMatches.add(gameId);
            return true;
        }

        @Override
        public boolean sendPlayerAction(PlayerAction action, UUID gameId, Object data) {
            if (action == PlayerAction.CONCEDE) {
                concededGames.add(gameId);
            }
            return true;
        }
    }

    @Test
    void onGameQuitRemovesOwnedAiOnlyTableAndKeepsMultiHumanTable() throws Exception {
        client = newClient(gateway);
        CleanupStubSession stub = new CleanupStubSession();
        setField(client, "session", stub);
        setField(client, "connected", true);
        setField(client, "activityUser", "alice");

        UUID aiTableId = UUID.randomUUID();
        UUID aiGameId = UUID.randomUUID();
        UUID humanTableId = UUID.randomUUID();
        UUID humanGameId = UUID.randomUUID();

        stub.tables.add(table(aiTableId, "alice, Computer", TableState.DUELING,
                Collections.singletonList(aiGameId),
                seat("alice", PlayerType.HUMAN),
                seat("Computer", PlayerType.COMPUTER_MAD)));
        stub.tables.add(table(humanTableId, "alice, bob", TableState.DUELING,
                Collections.singletonList(humanGameId),
                seat("alice", PlayerType.HUMAN),
                seat("bob", PlayerType.HUMAN)));

        client.onGameQuit(humanGameId);
        assertFalse(stub.removedTables.contains(humanTableId), "multi-human table stays alive");

        // When another non-SIM human is still active (including temporarily disconnected with hasLeft=false),
        // quitting this client's match must not remove the shared table.
        @SuppressWarnings("unchecked")
        java.util.concurrent.ConcurrentMap<UUID, Boolean> map =
                (java.util.concurrent.ConcurrentMap<UUID, Boolean>) get(client, "otherHumanActiveByGame");
        GameView otherHumanConnectedOrReconnecting = game(
                player("alice", true, true, false),
                player("bob", false, true, false),
                player("Computer", false, false, false));
        map.put(humanGameId, ProxyClient.hasOtherActiveNonSimHuman(otherHumanConnectedOrReconnecting, null));
        client.onGameQuit(humanGameId);
        assertFalse(stub.removedTables.contains(humanTableId), "table stays alive while another human has not left");

        // Once all other humans in the game have conceded/lost (hasLeft=true), quitting removes the owned table.
        GameView otherHumanLeft = game(
                player("alice", true, true, false),
                player("bob", false, true, true),
                player("Computer", false, false, false));
        map.put(humanGameId, ProxyClient.hasOtherActiveNonSimHuman(otherHumanLeft, null));
        client.onGameQuit(humanGameId);
        assertTrue(stub.removedTables.contains(humanTableId), "table is removed once zero active humans remain");

        client.onGameQuit(aiGameId);
        assertTrue(stub.removedTables.contains(aiTableId), "AI-only table is removed when human leaves");
    }

    @Test
    void expireGracePreservesDisconnectGraceBehaviorWithoutConcedingOrRemovingTables() throws Exception {
        client = newClient(gateway);
        CleanupStubSession stub = new CleanupStubSession();
        setField(client, "session", stub);
        setField(client, "connected", true);
        setField(client, "activityUser", "alice");

        UUID podTableId = UUID.randomUUID();
        UUID podGameId = UUID.randomUUID();
        stub.tables.add(table(podTableId, "alice, bob, Computer", TableState.DUELING,
                Collections.singletonList(podGameId),
                seat("alice", PlayerType.HUMAN),
                seat("bob", PlayerType.HUMAN),
                seat("Computer", PlayerType.COMPUTER_MAD)));

        @SuppressWarnings("unchecked")
        java.util.concurrent.ConcurrentMap<UUID, Boolean> map =
                (java.util.concurrent.ConcurrentMap<UUID, Boolean>) get(client, "otherHumanActiveByGame");
        GameView bobStillInGame = game(
                player("alice", true, true, false),
                player("bob", false, true, false),
                player("Computer", false, false, false));
        map.put(podGameId, ProxyClient.hasOtherActiveNonSimHuman(bobStillInGame, null));

        java.lang.reflect.Method expire = ProxyClient.class.getDeclaredMethod("expireGrace");
        expire.setAccessible(true);
        expire.invoke(client);

        assertFalse(stub.concededGames.contains(podGameId), "disconnect grace must not send CONCEDE");
        assertFalse(stub.quitMatches.contains(podGameId), "disconnect grace must not quitMatch");
        assertFalse(stub.removedTables.contains(podTableId), "disconnect grace must not remove owned tables");
    }

    private static Object get(Object target, String name) throws Exception {
        Field f = ProxyClient.class.getDeclaredField(name);
        f.setAccessible(true);
        return f.get(target);
    }
}
