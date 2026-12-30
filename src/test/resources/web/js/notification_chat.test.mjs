import { beforeAll, expect, test, vi } from 'vitest';
import { notificationManager } from '~/managers/notification_manager.mjs';

/** @type {{ readyState: number, send: ReturnType<typeof vi.fn>, onmessage: ((event: { data: string }) => void) | null }} */
const socket = { readyState: 1, send: vi.fn(), onmessage: null };
/** @type {{ title: string, options: NotificationOptions }[]} */
const notifications = [];

class FakeNotification {
    static permission = 'default';
    static requestPermission = vi.fn(() => {
        FakeNotification.permission = 'granted';
        return Promise.resolve('granted');
    });

    /**
     * @param {string} title
     * @param {NotificationOptions} options
     */
    constructor(title, options) {
        notifications.push({ title, options });
    }
}

function FakeWebSocket() {
    return socket;
}
FakeWebSocket.OPEN = 1;

beforeAll(async () => {
    vi.stubGlobal('Notification', FakeNotification);
    vi.stubGlobal('WebSocket', FakeWebSocket);
    HTMLCanvasElement.prototype.getContext = () => null;
    await import('~/chat.mjs');
});

/**
 * @param {string} uuid
 * @param {boolean} isPing
 * @param {boolean} [history]
 */
function chatMessage(uuid, isPing, history = false) {
    return JSON.stringify({
        type: 'chatMessage',
        timestamp: 1,
        server: { name: 'Test server', identifier: 'test' },
        minecraftVersion: 'test',
        modVersion: 'test',
        payload: {
            history,
            uuid,
            component: { text: isPing ? 'Ping message' : 'Chat message' },
            translations: {},
            isPing,
        },
    });
}

/** @param {string} data */
function receiveMessage(data) {
    const handler = socket.onmessage;
    if (!handler) {
        throw new Error('WebSocket message handler was not initialized');
    }
    handler({ data });
}

test('only new, live ping messages produce browser notifications', async () => {
    const button = /** @type {HTMLButtonElement} */ (
        document.querySelector('#notification-button')
    );
    button.click();
    await vi.waitFor(() => expect(notificationManager.isEnabled()).toBe(true));

    Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        value: 'hidden',
    });

    receiveMessage(chatMessage('ordinary', false));
    expect(notifications).toHaveLength(0);

    receiveMessage(chatMessage('ping', true));
    expect(notifications).toHaveLength(1);
    expect(notifications[0]?.options.body).toBe('Ping message');

    receiveMessage(chatMessage('history', true, true));
    receiveMessage(chatMessage('ping', true));
    expect(notifications).toHaveLength(1);
});
