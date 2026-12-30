// @ts-check
'use strict';

import { querySelectorWithAssertion, formatTimestamp } from '../utils.mjs';
import {
    assertIsComponent,
    ComponentError,
    formatMessage,
} from '../messages/message_parsing.mjs';

/**
 * @typedef {import('../messages/message_types.mjs').ChatMessage} ChatMessage
 * @typedef {import('../messages/message_types.mjs').HistoryMetaData} HistoryMetaData
 */

/**
 * Sends a history request to the server.
 * @callback RequestHistoryFromServer
 * @param {number} limit - Number of messages to fetch.
 * @param {number} [before] - Timestamp of the message to fetch history before.
 * @param {string} [beforeId] - ID of the message to fetch history before.
 * @returns {boolean} Whether the request was actually sent (false when there is
 *     no server to request from).
 */

// Number of messages fetched per history request.
const HISTORY_LIMIT = 50;

// How close (in pixels) to the bottom counts as "at the bottom" for the purpose
// of auto scrolling when a new message arrives.
const BOTTOM_THRESHOLD = 35;

// How far (in pixels) the user must scroll up before the skip-to-present button
// appears.
const SKIP_BUTTON_THRESHOLD = 200;

// How close (in pixels) to the top triggers loading more history.
const HISTORY_LOAD_THRESHOLD = 300;

/**
 * Owns the chat message list: rendering messages, managing scroll position, and
 * paging older history in as the user scrolls up. The actual history request is
 * delegated to a callback so this stays free of any websocket/server concern.
 */
class MessageList {
    /** @type {HTMLElement} */
    #messagesElement;
    /** @type {HTMLDivElement} */
    #historyLoaderElement;
    /** @type {HTMLButtonElement} */
    #skipToPresentButton;
    /** @type {HTMLDivElement} */
    #lastReadMarkerElement;

    // Whether messages arrived that the reader has not caught up with yet.
    #hasUnread = false;

    // Tracks messages already shown, to prevent duplication on server join.
    /** @type {Set<string>} */
    #displayedIds = new Set();

    #isLoadingHistory = false;

    // Cursor for the next "load older" request, null when no more remains.
    /** @type {{ timestamp: number, id: string | undefined } | null} */
    #oldestMessage = null;

    // When loading the most recent history (no `before` cursor) we want to end
    // up pinned to the newest message. When loading older history triggered by
    // scrolling up we instead keep the viewport stable.
    #pinToBottomOnHistory = false;

    /** @type {RequestHistoryFromServer | null} */
    #requestHistoryFromServer = null;

    /** @type {number | null} */
    #scrollDebounceTimer = null;

    /**
     * @param {HTMLElement} messagesElement
     * @param {HTMLDivElement} historyLoaderElement
     * @param {HTMLButtonElement} skipToPresentButton
     * @param {HTMLDivElement} lastReadMarkerElement
     */
    constructor(
        messagesElement,
        historyLoaderElement,
        skipToPresentButton,
        lastReadMarkerElement,
    ) {
        this.#messagesElement = messagesElement;
        this.#historyLoaderElement = historyLoaderElement;
        this.#skipToPresentButton = skipToPresentButton;
        this.#lastReadMarkerElement = lastReadMarkerElement;

        this.#messagesElement.addEventListener('scroll', () =>
            this.#handleScroll(),
        );
        this.#skipToPresentButton.addEventListener('click', () =>
            this.#scrollToBottom(),
        );
        // Whatever was on screen when the page gets hidden has been read.
        document.addEventListener('visibilitychange', () => {
            if (document.hidden) {
                this.#markReadIfCaughtUp();
            }
        });
    }

    /**
     * Wire up how history requests are sent to the server. Must be called once
     * during setup before any history can be loaded.
     * @param {RequestHistoryFromServer} requestHistoryFromServer
     */
    init(requestHistoryFromServer) {
        this.#requestHistoryFromServer = requestHistoryFromServer;
    }

    /**
     * Load the most recent history and land on the newest message. Used when
     * (re)joining a server.
     */
    requestRecentHistory() {
        this.#requestHistory();
    }

    /**
     * Display a chat message, ignoring duplicates and the web chat's own URL
     * announcement.
     * @param {ChatMessage} message
     * @returns {boolean} Whether the message was newly displayed (false if it
     *     was a duplicate).
     */
    addMessage(message) {
        if (this.#displayedIds.has(message.payload.uuid)) {
            return false;
        }
        this.#displayedIds.add(message.payload.uuid);

        // Animation frames are paused while the page is hidden, so by the time
        // the message is inserted the page is visible again.
        const arrivedWhileHidden = document.hidden;

        requestAnimationFrame(() => {
            const messageElement = this.#buildMessageElement(message);
            if (messageElement === null) {
                return;
            }

            if (message.payload.history) {
                this.#insertHistoryMessage(messageElement);
            } else {
                this.#insertLiveMessage(messageElement, arrivedWhileHidden);
            }
        });

        return true;
    }

    /**
     * Jump to the newest message and drop the last read marker. Used when the
     * user sends a message, as they are then taking part in the present.
     */
    returnToPresent() {
        this.#clearLastReadMarker();
        this.#scrollToBottom();
    }

    /**
     * Update the history loading state from server metadata. Stores the cursor
     * for the next "load older" request, or clears it when no more remains.
     * @param {HistoryMetaData} message
     */
    handleHistoryMetaData(message) {
        this.#isLoadingHistory = false;
        this.#historyLoaderElement.style.display = 'none';
        this.#oldestMessage = message.payload.moreHistoryAvailable
            ? {
                  timestamp: message.payload.oldestMessageTimestamp,
                  id: message.payload.oldestMessageId,
              }
            : null;
    }

    /**
     * Remove all displayed messages, leaving the history loader in place and
     * resetting the loading state. Used when switching servers.
     */
    clear() {
        console.log('clearing history.');
        this.#displayedIds.clear();
        // The response to a pending request may never arrive, e.g. when the
        // connection was lost.
        this.#isLoadingHistory = false;
        this.#historyLoaderElement.style.display = 'none';
        this.#oldestMessage = null;
        this.#clearLastReadMarker();

        this.#messagesElement
            .querySelectorAll('.message')
            .forEach((element) => element.remove());
    }

    /**
     * Request a page of history. Without a `before` cursor this fetches the
     * newest messages and pins to the bottom; with one it loads older messages
     * while keeping the viewport stable.
     * @param {{ timestamp: number, id: string | undefined }} [before]
     */
    #requestHistory(before) {
        if (this.#isLoadingHistory) {
            console.log('Already loading history, skipping request.');
            return;
        }

        // The send (serverId lookup + websocket) lives with the owner. It
        // returns false when there is no server, in which case we stay idle.
        const sent =
            this.#requestHistoryFromServer?.(
                HISTORY_LIMIT,
                before?.timestamp,
                before?.id,
            ) ?? false;
        if (!sent) {
            return;
        }

        this.#pinToBottomOnHistory = before === undefined;
        this.#isLoadingHistory = true;
        this.#historyLoaderElement.style.display = 'flex';
    }

    #handleScroll() {
        this.#skipToPresentButton.style.display =
            this.#distanceFromBottom() > SKIP_BUTTON_THRESHOLD
                ? 'block'
                : 'none';

        if (!document.hidden) {
            this.#markReadIfCaughtUp();
        }

        if (this.#scrollDebounceTimer) {
            clearTimeout(this.#scrollDebounceTimer);
        }
        this.#scrollDebounceTimer = setTimeout(
            () => this.#checkScrollAndLoadHistory(),
            100,
        );
    }

    /**
     * Load more history if the user has scrolled near the top and more remains.
     */
    #checkScrollAndLoadHistory() {
        if (this.#isLoadingHistory || this.#oldestMessage === null) {
            return;
        }

        if (this.#messagesElement.scrollTop <= HISTORY_LOAD_THRESHOLD) {
            this.#requestHistory(this.#oldestMessage);
        }
    }

    /**
     * Distance in pixels between the current scroll position and the bottom of
     * the list. Zero means scrolled all the way down to the newest message.
     * @returns {number}
     */
    #distanceFromBottom() {
        return (
            this.#messagesElement.scrollHeight -
            this.#messagesElement.clientHeight -
            this.#messagesElement.scrollTop
        );
    }

    /**
     * @returns {boolean} Whether the user is at (or very close to) the newest
     *     message.
     */
    #isPinnedToBottom() {
        return this.#distanceFromBottom() <= BOTTOM_THRESHOLD;
    }

    #scrollToBottom() {
        this.#messagesElement.scrollTop = this.#messagesElement.scrollHeight;
    }

    #clearLastReadMarker() {
        this.#hasUnread = false;
        this.#lastReadMarkerElement.classList.remove('visible');
    }

    /**
     * Treat everything as read once the newest message is on screen. The
     * divider stays where it is, so the reader can still see what was new,
     * until the next unread message moves it.
     */
    #markReadIfCaughtUp() {
        if (this.#isPinnedToBottom()) {
            this.#hasUnread = false;
        }
    }

    /**
     * Build the <time> element shown alongside a message.
     * @param {number} timestamp
     * @returns {HTMLTimeElement}
     */
    #buildTimestampElement(timestamp) {
        const { timeString, fullDateTime } = formatTimestamp(timestamp);
        const timeElement = document.createElement('time');
        timeElement.dateTime = new Date(timestamp).toISOString();
        timeElement.textContent = timeString;
        timeElement.title = fullDateTime;
        timeElement.className = 'message-time';
        return timeElement;
    }

    /**
     * Format a message payload into a content node, falling back to a visible
     * error node when the payload can't be parsed.
     * @param {ChatMessage} message
     * @returns {Element | Text}
     */
    #buildMessageContent(message) {
        try {
            assertIsComponent(message.payload.component);
            return formatMessage(
                message.payload.component,
                message.payload.translations,
            );
        } catch (e) {
            console.error(message);
            if (e instanceof ComponentError) {
                console.error('Invalid component:', e.toString());
                return formatMessage(
                    {
                        text: 'Invalid message received from server',
                        color: 'red',
                    },
                    {},
                );
            }

            console.error('Error parsing message:', e);
            return formatMessage(
                { text: 'Error parsing message', color: 'red' },
                {},
            );
        }
    }

    /**
     * Build the <article> element for a chat message, or null when the message
     * should be ignored (the web chat announcing its own URL in chat).
     * @param {ChatMessage} message
     * @returns {HTMLElement | null}
     */
    #buildMessageElement(message) {
        const content = this.#buildMessageContent(message);
        if (content.textContent?.startsWith('Web chat: http://')) {
            return null;
        }

        const messageElement = document.createElement('article');
        messageElement.classList.add('message');
        if (message.payload.isPing) {
            messageElement.classList.add('ping');
        }
        messageElement.appendChild(
            this.#buildTimestampElement(message.timestamp),
        );
        messageElement.appendChild(content);
        return messageElement;
    }

    /**
     * Insert an older (history) message at the top, just after the loader.
     * History arrives newest-first, so prepending each one leaves the batch
     * oldest-at-top, newest-at-bottom. Adding content above the viewport would
     * push everything down, so we restore the user's position unless this is
     * the initial load.
     * @param {HTMLElement} messageElement
     */
    #insertHistoryMessage(messageElement) {
        const previousScrollHeight = this.#messagesElement.scrollHeight;
        const previousScrollTop = this.#messagesElement.scrollTop;

        this.#historyLoaderElement.after(messageElement);

        if (this.#pinToBottomOnHistory) {
            this.#scrollToBottom();
        } else {
            this.#messagesElement.scrollTop =
                previousScrollTop +
                (this.#messagesElement.scrollHeight - previousScrollHeight);
        }
    }

    /**
     * Append a new live message to the bottom, following it only when the user
     * is already there so that reading history isn't interrupted. The first
     * message the user doesn't get to see is preceded by the last read marker.
     * @param {HTMLElement} messageElement
     * @param {boolean} arrivedWhileHidden
     */
    #insertLiveMessage(messageElement, arrivedWhileHidden) {
        const wasPinnedToBottom = this.#isPinnedToBottom();
        const isUnread = arrivedWhileHidden || !wasPinnedToBottom;
        if (isUnread && !this.#hasUnread) {
            this.#hasUnread = true;
            this.#messagesElement.appendChild(this.#lastReadMarkerElement);
            this.#lastReadMarkerElement.classList.add('visible');
        }
        this.#messagesElement.appendChild(messageElement);
        if (wasPinnedToBottom) {
            this.#scrollToBottom();
        }
    }
}

// Create and export a singleton instance.
const messagesElement = /** @type {HTMLElement} */ (
    querySelectorWithAssertion('#messages')
);
const historyLoaderElement = /** @type {HTMLDivElement} */ (
    querySelectorWithAssertion('#history-loader')
);
const skipToPresentButton = /** @type {HTMLButtonElement} */ (
    querySelectorWithAssertion('#skip-to-present')
);
const lastReadMarkerElement = /** @type {HTMLDivElement} */ (
    querySelectorWithAssertion('#last-read-marker')
);

export const messageList = new MessageList(
    messagesElement,
    historyLoaderElement,
    skipToPresentButton,
    lastReadMarkerElement,
);
