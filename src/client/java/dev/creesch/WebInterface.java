package dev.creesch;

import com.google.gson.Gson;
import dev.creesch.config.ModConfig;
import dev.creesch.model.IncomingWebsocketJsonMessage;
import dev.creesch.model.IncomingWebsocketJsonMessage.HistoryPayload;
import dev.creesch.model.WebsocketJsonMessage;
import dev.creesch.model.WebsocketMessageBuilder;
import dev.creesch.storage.ChatMessageRepository;
import dev.creesch.util.LocalNetworkAddressResolver;
import dev.creesch.util.NamedLogger;
import io.javalin.Javalin;
import io.javalin.http.BadRequestResponse;
import io.javalin.http.UnauthorizedResponse;
import io.javalin.http.staticfiles.Location;
import io.javalin.websocket.WsCloseStatus;
import io.javalin.websocket.WsContext;
import io.javalin.websocket.WsMessageContext;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.regex.Pattern;
import lombok.Getter;
import net.minecraft.client.Minecraft;
import net.minecraft.client.player.LocalPlayer;

public class WebInterface {

    // Server related things
    @Getter
    private final Javalin server;

    // Whether the server was started open to the local network. Stored so a
    // later config change can be detected and trigger a restart.
    @Getter
    private final boolean lanEnabled;

    private final Gson gson = new Gson();
    private final Set<WsContext> connections = Collections.newSetFromMap(
        new ConcurrentHashMap<>()
    );

    private static final NamedLogger LOGGER = new NamedLogger("web-chat");
    private static final ModConfig config = ModConfig.HANDLER.instance();
    private final ChatMessageRepository messageRepository;
    private static final Pattern ILLEGAL_CHARACTERS = Pattern.compile(
        "[\\n\\r§\u00A7\\u0000-\\u001F\\u200B-\\u200F\\u2028-\\u202F]"
    );
    private static final Pattern MULTIPLE_SPACES = Pattern.compile("\\s{2,}");
    // Hosts a browser can reach a loopback-bound server through: "localhost" or an IP literal.
    private static final Pattern LOOPBACK_HOST = Pattern.compile(
        "^(localhost|127\\.\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}|\\[::1\\])(:\\d+)?$",
        Pattern.CASE_INSENSITIVE
    );
    private static final Pattern SUPPORTED_COMMANDS = Pattern.compile(
        "^/(msg|tell|w|me)(\\s.*|$)",
        Pattern.CASE_INSENSITIVE
    );

    private String staticFilesPath = "";
    private final AtomicBoolean shutdownInitiated = new AtomicBoolean(false);
    private final AtomicBoolean isServerRunning = new AtomicBoolean(false);

    public WebInterface(ChatMessageRepository messageRepository) {
        if (messageRepository == null) {
            LOGGER.error(
                "WebInterface cannot be initialized, ChatMessageRepository cannot be null"
            );
            this.messageRepository = null;
            this.server = null;
            this.lanEnabled = false;
            return;
        }
        this.messageRepository = messageRepository;
        this.lanEnabled = WebInterface.config.openChatToLan;
        server = createServer();
        setupWebSocket();
        setupHttpRoutes();

        try {
            if (lanEnabled) {
                // Bind to all interfaces so other devices on the network can connect.
                server.start(WebInterface.config.httpPortNumber);
            } else {
                // Bind to loopback only so the chat is reachable from this machine alone.
                server.start("localhost", WebInterface.config.httpPortNumber);
            }
            isServerRunning.getAndSet(true);
            LOGGER.info(
                "Web interface started on port {} (open to LAN: {})",
                WebInterface.config.httpPortNumber,
                lanEnabled
            );
        } catch (Exception e) {
            LOGGER.error(
                "Failed to start web interface on port {}",
                WebInterface.config.httpPortNumber,
                e
            );
        }
    }

    private Javalin createServer() {
        return Javalin.create((config) -> {
            staticFilesPath = WebInterface.config.staticFilesPath;

            if (staticFilesPath.equals("")) {
                config.staticFiles.add("/web", Location.CLASSPATH);
            } else {
                config.staticFiles.add(staticFilesPath, Location.EXTERNAL);
            }

            config.http.defaultContentType = "text/plain";
            config.startup.showJavalinBanner = false;

            config.routes.before((ctx) -> {
                // Note, most things that are set here are overkill as users are _supposed_ to only uses this on their local machine through localhost.
                // Or if we are being generous through a device on their own network.
                // But, as we can't be sure that someone doesn't (accidentally) opens this up to the internet we take the better safe than sorry route.
                String uri = ctx.path();

                // Allow access to the root directory ("/") but block subdirectories ending with "/"
                if (!uri.equals("/") && uri.endsWith("/")) {
                    LOGGER.warn(
                        "Unauthorized attempt to access subdirectory: " + uri
                    );
                    throw new UnauthorizedResponse("Unauthorized access");
                }

                // Reject requests containing `..` (path traversal attack)
                // Javelin also does this, this is just to be extra secure
                if (uri.contains("..")) {
                    LOGGER.warn("Invalid path detected: " + uri);
                    throw new BadRequestResponse("Invalid path");
                }

                // Security headers
                ctx.header(
                    "Content-Security-Policy",
                    "default-src 'self'; " +
                        "font-src 'self'; " +
                        "script-src 'self'; " +
                        "style-src 'self' 'unsafe-hashes' 'sha256-DcMq7uOucLKEgtgzoltTYR6sLdxIkuFJHJ1VyQUfKTA=' 'sha256-J2Ww7VPP1FmKdX6t3jVCoEgy6SlI1Mx3CnNaGsHsEkY='; " +
                        "img-src 'self' data: https://textures.minecraft.net; " + // Need to fetch player textures.
                        "connect-src 'self';"
                );
                ctx.header("X-Frame-Options", "DENY"); // Prevent clickjacking
                ctx.header("X-Content-Type-Options", "nosniff"); // Prevent MIME type sniffin

                // Disable caching
                ctx.header(
                    "Cache-Control",
                    "no-store, no-cache, must-revalidate, max-age=0"
                );
                ctx.header("Pragma", "no-cache");
                ctx.header("Expires", "0");
            });
        });
    }

    private void handleReceivedMessages(WsMessageContext ctx) {
        // Parse received message from json
        IncomingWebsocketJsonMessage receivedMessage = gson.fromJson(
            ctx.message(),
            IncomingWebsocketJsonMessage.class
        );

        switch (receivedMessage.getType()) {
            case CHAT -> {
                String message = gson.fromJson(
                    receivedMessage.getPayload(),
                    String.class
                );
                LOGGER.info("Received WebSocket message: {}", message);

                // Sanitize the message
                message = sanitizeMessage(message);
                if (message.trim().isEmpty()) {
                    LOGGER.warn(
                        "Received an empty message from {}",
                        ctx.session.getRemoteSocketAddress()
                    );
                    return;
                }

                // Send the sanitized message to Minecraft chat
                sendMinecraftMessage(message);
            }
            case HISTORY -> {
                HistoryPayload historyPayload = gson.fromJson(
                    receivedMessage.getPayload(),
                    HistoryPayload.class
                );
                int requestedLimit = historyPayload.getLimit();
                if (requestedLimit <= 0) {
                    LOGGER.warn(
                        "Ignoring history request with invalid limit {} from {}",
                        requestedLimit,
                        ctx.session.getRemoteSocketAddress()
                    );
                    return;
                }
                int moreHistoryRequestedLimit = requestedLimit + 1; // Used further down to determine if there are more messages available in history.
                LOGGER.info(
                    "Received history request: {}",
                    historyPayload.getServerId()
                );

                List<WebsocketJsonMessage> historyMessages;
                if (historyPayload.getBefore() != null) {
                    historyMessages = messageRepository.getMessages(
                        historyPayload.getServerId(),
                        moreHistoryRequestedLimit,
                        historyPayload.getBefore(),
                        historyPayload.getBeforeId()
                    );
                } else {
                    historyMessages = messageRepository.getMessages(
                        historyPayload.getServerId(),
                        moreHistoryRequestedLimit
                    );
                }

                // Let's build metadata
                WebsocketJsonMessage historyMetaDataMessage =
                    WebsocketMessageBuilder.createHistoryMetaDataMessage(
                        historyMessages,
                        requestedLimit
                    );

                // Send the history metadata first
                ctx.send(gson.toJson(historyMetaDataMessage));

                historyMessages.forEach((historicMessage) -> {
                    ctx.send(gson.toJson(historicMessage));
                });
            }
        }
    }

    /**
     * Exposes the address other devices on the local network can use to reach
     * this machine. The web page itself is always opened through localhost, so
     * it relies on this endpoint to build things like the QR code that points a
     * phone at the LAN address.
     */
    private void setupHttpRoutes() {
        server.unsafe.routes.get("/api/network-info", (ctx) -> {
            Map<String, Object> info = new HashMap<>();
            info.put("lanEnabled", lanEnabled);

            if (lanEnabled) {
                String host =
                    LocalNetworkAddressResolver.resolveLocalNetworkHost();
                info.put(
                    "url",
                    "http://" + host + ":" + WebInterface.config.httpPortNumber
                );
            } else {
                info.put("url", null);
            }

            ctx.contentType("application/json").result(gson.toJson(info));
        });
    }

    private void setupWebSocket() {
        server.unsafe.routes.ws("/chat", (ws) -> {
            ws.onConnect((ctx) -> {
                if (!isAllowedOrigin(ctx)) {
                    LOGGER.warn(
                        "Rejected WebSocket connection from {} with disallowed origin {}",
                        ctx.session.getRemoteSocketAddress(),
                        ctx.header("Origin")
                    );
                    ctx.closeSession(
                        WsCloseStatus.POLICY_VIOLATION,
                        "Origin not allowed"
                    );
                    return;
                }

                LOGGER.info(
                    "New WebSocket connection from {}",
                    ctx.session.getRemoteSocketAddress() != null
                        ? ctx.session.getRemoteSocketAddress()
                        : "unknown remote address"
                );

                if (!addConnection(ctx)) {
                    LOGGER.warn(
                        "Failed to add connection: {}",
                        ctx.session.getRemoteSocketAddress()
                    );
                    return;
                }

                // If minecraft is connected to a server the client needs to know.
                // Client should never be null, but again better safe than sorry.
                Minecraft client = Minecraft.getInstance();
                if (client == null) {
                    return;
                }
                // The world and player list may only be read on the game thread.
                client.execute(() -> sendCurrentState(ctx, client));
            });

            ws.onClose((ctx) -> {
                LOGGER.info(
                    "WebSocket connection closed: {} with status {} and reason: {}",
                    ctx.session.getRemoteSocketAddress(),
                    ctx.status(),
                    ctx.reason()
                );
                removeConnection(ctx);
            });

            ws.onMessage((ctx) -> {
                // Closing a rejected connection isn't immediate, messages can still arrive.
                if (!connections.contains(ctx)) {
                    return;
                }

                // Client input is untrusted. An uncaught exception here makes Javalin close the session.
                try {
                    handleReceivedMessages(ctx);
                } catch (Exception e) {
                    LOGGER.warn(
                        "Ignoring malformed WebSocket message from {}",
                        ctx.session.getRemoteSocketAddress(),
                        e
                    );
                }
            });

            ws.onError((ctx) -> {
                // If a shutdown is Initiated it is expected that there will be jetty related errors.
                // Logging them on debug level should be good enough.
                if (shutdownInitiated.get()) {
                    LOGGER.debug(
                        "WebSocket error during shutdown: {}",
                        ctx.session.getRemoteSocketAddress(),
                        ctx.error()
                    );
                } else {
                    LOGGER.error("WebSocket error: ", ctx.error());
                }
                removeConnection(ctx);
            });
        });
    }

    /**
     * Sends the connection state and player list to a new connection if minecraft is connected to a server.
     * Must be called on the game thread.
     *
     * @param ctx The WebSocket context of the new connection.
     * @param client The Minecraft client instance.
     */
    private void sendCurrentState(WsContext ctx, Minecraft client) {
        if (client.level == null) {
            return;
        }

        try {
            // Got a world, use JOIN state to communicate this
            ctx.send(
                gson.toJson(
                    WebsocketMessageBuilder.createConnectionStateMessage(
                        WebsocketJsonMessage.ServerConnectionStates.JOIN
                    )
                )
            );

            // Even though the client will receive the player list shortly anyway. It will be with a noticable delay.
            // So on connect make sure the list is send immediatly.
            WebsocketJsonMessage playerListMessage =
                WebsocketMessageBuilder.createPlayerList(client);
            if (playerListMessage != null) {
                ctx.send(gson.toJson(playerListMessage));
            }
        } catch (Exception e) {
            LOGGER.warn(
                "Failed to send JOIN or PlayerList message to connection: {}",
                ctx.session.getRemoteSocketAddress(),
                e
            );
        }
    }

    /**
     * Checks the Origin header of a WebSocket upgrade request.
     *
     * Browsers do not apply any cross-origin policy to WebSockets, so without this check
     * any website open in the user's browser could connect and chat as the player
     * (cross-site WebSocket hijacking). The chat page is served by this same server,
     * so a legitimate browser origin always matches the Host header of the upgrade request.
     * When bound to loopback the Host must also be localhost itself: a DNS name that resolves
     * to 127.0.0.1 (DNS rebinding) would otherwise make a foreign origin match its own Host.
     * With LAN access enabled users may reach the server by any hostname, so only the
     * Origin/Host comparison applies there.
     * Requests without an Origin header (non-browser clients) are allowed.
     *
     * @param ctx The WebSocket context of the new connection.
     * @return True if the connection is allowed.
     */
    private boolean isAllowedOrigin(WsContext ctx) {
        String origin = ctx.header("Origin");
        if (origin == null || origin.isEmpty()) {
            return true;
        }

        String host = ctx.header("Host");
        if (host == null || host.isEmpty()) {
            return false;
        }
        if (!lanEnabled && !LOOPBACK_HOST.matcher(host).matches()) {
            return false;
        }

        return (
            origin.equalsIgnoreCase("http://" + host) ||
            origin.equalsIgnoreCase("https://" + host)
        );
    }

    /**
     * Adds a connection to the set of connections.
     *
     * @param ctx The WebSocket context to add.
     * @return True if the connection was added.
     */
    private boolean addConnection(WsContext ctx) {
        if (shutdownInitiated.get()) {
            ctx.session.disconnect();
            return false;
        }

        connections.add(ctx);

        return true;
    }

    /**
     * Removes a connection from the set of connections.
     *
     * @param ctx The WebSocket context to remove.
     */
    private void removeConnection(WsContext ctx) {
        connections.remove(ctx);
    }

    public void shutdown() {
        // If server null there is nothing to clear up.
        if (server == null) {
            return;
        }
        boolean wasInitiated = shutdownInitiated.getAndSet(true);
        if (wasInitiated) {
            return;
        }

        // Server is not running.
        if (!isServerRunning.get()) {
            return;
        }

        LOGGER.info("Shutting down web interface");
        try {
            server.stop();
        } catch (Exception e) {
            LOGGER.warn("Web interface shutdown gave an error", e);
        }
    }

    private String sanitizeMessage(String message) {
        // Replace known illegal characters like linebreaks, control characters, zero width characters, etc
        String cleanedMessage = ILLEGAL_CHARACTERS.matcher(message).replaceAll(
            ""
        );
        // Remove multiple spaces as well
        cleanedMessage = MULTIPLE_SPACES.matcher(cleanedMessage).replaceAll(
            " "
        );
        return cleanedMessage;
    }

    private void sendMinecraftMessage(String message) {
        Minecraft client = Minecraft.getInstance();
        // Probably an edge case, if even possible but client can potentially be null
        if (client == null) {
            LOGGER.warn(
                "MinecraftClient instance is null. Cannot send message."
            );
            return;
        }

        client.execute(() -> {
            LocalPlayer player = client.player;
            if (player == null) {
                LOGGER.warn("Player value is null. Cannot send message.");
                return;
            }

            int maxLength = 256;
            if (SUPPORTED_COMMANDS.matcher(message).matches()) {
                String slash = "/";
                int end = Math.min(
                    message.length(),
                    maxLength + slash.length()
                );
                // Remove the leading slash and truncate to maxLength.
                player.connection.sendCommand(
                    message.substring(slash.length(), end)
                );
                return;
            }

            if (message.length() <= maxLength) {
                player.connection.sendChat(message);
                return;
            }

            // Break long messages into smaller chunks
            for (int i = 0; i < message.length(); i += maxLength) {
                int end = Math.min(i + maxLength, message.length());
                player.connection.sendChat(message.substring(i, end));
            }
        });
    }

    public void broadcastMessage(WebsocketJsonMessage message) {
        // Builders return null when there is nothing to send (e.g. no connection yet).
        if (message == null || server == null || connections.isEmpty()) {
            return;
        }
        String jsonMessage = gson.toJson(message);
        connections.forEach((ctx) -> {
            try {
                ctx.send(jsonMessage);
            } catch (Exception e) {
                LOGGER.info(jsonMessage);
                LOGGER.warn(
                    "Failed to send message to connection: {}",
                    ctx.session.getRemoteSocketAddress(),
                    e
                );
            }
        });
    }

    public int getCurrentPort() {
        if (server == null || !isServerRunning.get()) {
            return -1;
        }
        return server.port();
    }

    public String getCurrentPath() {
        if (server == null) {
            return "";
        }
        return staticFilesPath;
    }
}
