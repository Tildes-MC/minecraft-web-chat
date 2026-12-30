import { afterEach, expect, test, vi } from 'vitest';
import { NotificationManager } from '~/managers/notification_manager.mjs';

/** @type {HTMLButtonElement | null} */
let button = null;
/** @type {HTMLImageElement | null} */
let icon = null;

function createButton() {
    button = document.createElement('button');
    icon = document.createElement('img');
    icon.setAttribute('src', 'img/heroicons/bell-slash.svg');
    button.append(icon);
    document.body.append(button);
    return { button, icon };
}

/**
 * @param {'default' | 'granted' | 'denied'} [initialPermission='default']
 * @param {'default' | 'granted' | 'denied'} [resultPermission]
 */
function mockNotification(
    initialPermission = 'default',
    resultPermission = initialPermission,
) {
    /** @type {{ title: string, options: NotificationOptions }[]} */
    const notifications = [];

    class FakeNotification {
        static permission = initialPermission;
        static requestPermission = vi.fn(() => {
            FakeNotification.permission = resultPermission;
            return Promise.resolve(resultPermission);
        });

        /**
         * @param {string} title
         * @param {NotificationOptions} options
         */
        constructor(title, options) {
            notifications.push({ title, options });
        }
    }

    vi.stubGlobal('Notification', FakeNotification);
    return { FakeNotification, notifications };
}

afterEach(() => {
    button?.remove();
    button = null;
    icon = null;
    Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        value: 'visible',
    });
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

test('notifications start disabled with the bell-slash icon', () => {
    mockNotification();
    const elements = createButton();
    const manager = new NotificationManager();
    manager.setupButton(elements.button, elements.icon);

    expect(elements.icon.getAttribute('src')).toBe(
        'img/heroicons/bell-slash.svg',
    );
    expect(elements.button.getAttribute('aria-pressed')).toBe('false');
    expect(elements.button.title).toBe('Enable Notifications');
    expect(manager.isEnabled()).toBe(false);
});

test('clicking the button requests permission and shows bell-alert when granted', async () => {
    const { FakeNotification } = mockNotification('default', 'granted');
    const elements = createButton();
    const manager = new NotificationManager();
    manager.setupButton(elements.button, elements.icon);

    elements.button.click();
    await vi.waitFor(() => expect(manager.isEnabled()).toBe(true));

    expect(FakeNotification.requestPermission).toHaveBeenCalledTimes(1);
    expect(elements.icon.getAttribute('src')).toBe(
        'img/heroicons/bell-alert.svg',
    );
    expect(elements.button.getAttribute('aria-pressed')).toBe('true');
    expect(elements.button.title).toBe('Notify on Ping');
});

test('denied permission leaves notifications disabled', async () => {
    const { FakeNotification } = mockNotification('default', 'denied');
    const elements = createButton();
    const manager = new NotificationManager();
    manager.setupButton(elements.button, elements.icon);

    expect(await manager.enableNotifications()).toBe(false);

    expect(FakeNotification.requestPermission).toHaveBeenCalledTimes(1);
    expect(elements.icon.getAttribute('src')).toBe(
        'img/heroicons/bell-slash.svg',
    );
    expect(manager.isEnabled()).toBe(false);
});

test('clicking an enabled button disables notifications again', async () => {
    mockNotification('default', 'granted');
    const elements = createButton();
    const manager = new NotificationManager();
    manager.setupButton(elements.button, elements.icon);
    await manager.enableNotifications();

    elements.button.click();

    expect(manager.isEnabled()).toBe(false);
    expect(elements.icon.getAttribute('src')).toBe(
        'img/heroicons/bell-slash.svg',
    );
});

test('notifications are sent only for an enabled, unfocused tab', async () => {
    const { FakeNotification, notifications } = mockNotification(
        'default',
        'granted',
    );
    const elements = createButton();
    const manager = new NotificationManager();
    manager.setupButton(elements.button, elements.icon);

    manager.sendNotification('Not enabled');
    expect(notifications).toHaveLength(0);

    await manager.enableNotifications();
    manager.sendNotification('Visible tab');
    expect(notifications).toHaveLength(0);

    Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        value: 'hidden',
    });
    manager.sendNotification('Hidden tab');

    expect(notifications).toHaveLength(1);
    expect(notifications[0]).toEqual({
        title: 'Minecraft WebChat',
        options: { body: 'Hidden tab', icon: '/img/icon_32.png' },
    });
    expect(FakeNotification.requestPermission).toHaveBeenCalledTimes(1);
});

test('the button is disabled when the Notifications API is unavailable', () => {
    vi.stubGlobal('Notification', undefined);
    const elements = createButton();
    const manager = new NotificationManager();
    manager.setupButton(elements.button, elements.icon);

    expect(elements.button.disabled).toBe(true);
    expect(elements.icon.getAttribute('src')).toBe(
        'img/heroicons/bell-slash.svg',
    );
});
