import { beforeEach, expect, test, vi } from 'vitest';
import { messageList } from '~/managers/message_list.mjs';

const messagesElement = /** @type {HTMLElement} */ (
    document.querySelector('#messages')
);

const requestHistory = vi.fn(() => true);
messageList.init(requestHistory);

beforeEach(() => {
    messageList.clear();
    requestHistory.mockClear();
});

test('history can be requested again after a request went unanswered', () => {
    messageList.requestRecentHistory();
    messageList.clear();
    messageList.requestRecentHistory();
    expect(requestHistory).toHaveBeenCalledTimes(2);
});

/**
 * @param {boolean} moreHistoryAvailable
 */
function receiveMetaData(moreHistoryAvailable) {
    messageList.handleHistoryMetaData({
        type: 'historyMetaData',
        timestamp: 0,
        server: { name: 'Server', identifier: 'server' },
        minecraftVersion: '',
        modVersion: '',
        payload: {
            oldestMessageTimestamp: 5,
            oldestMessageId: 'oldest',
            moreHistoryAvailable,
        },
    });
}

async function scrollToTop() {
    messagesElement.dispatchEvent(new Event('scroll'));
    // Scroll handling is debounced.
    await new Promise((resolve) => setTimeout(resolve, 150));
}

test('scrolling to the top loads older history', async () => {
    receiveMetaData(true);
    await scrollToTop();
    expect(requestHistory).toHaveBeenCalledExactlyOnceWith(50, 5, 'oldest');
});

test('scrolling to the top does nothing without older history', async () => {
    receiveMetaData(false);
    await scrollToTop();
    expect(requestHistory).not.toHaveBeenCalled();
});
