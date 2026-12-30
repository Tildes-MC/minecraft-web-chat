// @ts-check
'use strict';

import { querySelectorWithAssertion } from '../utils.mjs';

const DISABLED_ICON = 'img/heroicons/bell-slash.svg';
const ENABLED_ICON = 'img/heroicons/bell-alert.svg';
const DISABLED_LABEL = 'Enable Notifications';
const ENABLED_LABEL = 'Notify on Ping';

/**
 * Manages the browser notification preference and the notifications shown for
 * ping messages. The preference is intentionally local to this page: the
 * browser permission alone does not opt the user into notifications.
 */
export class NotificationManager {
    /** @type {boolean} */
    #notificationsEnabled = false;

    /** @type {HTMLButtonElement | null} */
    #button = null;

    /** @type {HTMLImageElement | null} */
    #icon = null;

    /** @type {boolean} */
    #requestPending = false;

    /**
     * Connect the manager to the header button.
     * @param {HTMLButtonElement} button
     * @param {HTMLImageElement} icon
     */
    setupButton(button, icon) {
        this.#button = button;
        this.#icon = icon;

        button.addEventListener('click', () => {
            void this.#toggle();
        });

        this.#updateButton();

        if (!this.#isSupported()) {
            button.disabled = true;
            button.title = 'Notifications are not supported by this browser';
            button.setAttribute(
                'aria-label',
                'Notifications are not supported by this browser',
            );
            return;
        }
    }

    /**
     * Whether the Notifications API is available in this browser.
     * @returns {boolean}
     */
    #isSupported() {
        return (
            typeof window !== 'undefined' && typeof Notification !== 'undefined'
        );
    }

    /** Update the icon and accessible label to match the local preference. */
    #updateButton() {
        if (!this.#button || !this.#icon) {
            return;
        }

        const enabled = this.#notificationsEnabled;
        this.#icon.setAttribute('src', enabled ? ENABLED_ICON : DISABLED_ICON);
        this.#button.setAttribute('aria-pressed', String(enabled));

        const label = enabled ? ENABLED_LABEL : DISABLED_LABEL;
        this.#button.setAttribute('aria-label', label);
        this.#button.title = label;
    }

    /** Toggle the preference, requesting browser permission when enabling it. */
    async #toggle() {
        if (this.#requestPending) {
            return;
        }

        if (this.#notificationsEnabled) {
            this.#notificationsEnabled = false;
            this.#updateButton();
            return;
        }

        await this.enableNotifications();
    }

    /**
     * Ask the browser for notification permission and enable notifications if
     * permission is granted.
     * @returns {Promise<boolean>} Whether notifications are enabled
     */
    async enableNotifications() {
        if (!this.#isSupported() || this.#requestPending) {
            return false;
        }

        // A denied permission cannot be requested again from the page. The
        // browser's site settings must be used to change it.
        if (Notification.permission === 'denied') {
            this.#notificationsEnabled = false;
            this.#updateButton();
            return false;
        }

        this.#requestPending = true;
        try {
            const permission = await Notification.requestPermission();
            this.#notificationsEnabled = permission === 'granted';
        } catch (error) {
            console.warn('Unable to request notification permission:', error);
            this.#notificationsEnabled = false;
        } finally {
            this.#requestPending = false;
            this.#updateButton();
        }

        return this.#notificationsEnabled;
    }

    /**
     * Show a browser notification for a ping message. Notifications are only
     * shown while the chat tab is unfocused, matching the favicon count.
     * @param {string} text
     */
    sendNotification(text) {
        if (
            !this.#notificationsEnabled ||
            !this.#isSupported() ||
            Notification.permission !== 'granted' ||
            document.visibilityState === 'visible'
        ) {
            return;
        }

        try {
            new Notification('Minecraft WebChat', {
                body: text,
                icon: '/img/icon_32.png',
            });
        } catch (error) {
            console.error('Unable to show notification:', error);
        }
    }

    /**
     * @returns {boolean} Whether notifications are enabled for this page
     */
    isEnabled() {
        return this.#notificationsEnabled;
    }
}

// Export a singleton instance since we only need one notification manager.
export const notificationManager = new NotificationManager();

/** Set up the notification toggle in the player list header. */
export function setupNotificationButton() {
    const button = /** @type {HTMLButtonElement} */ (
        querySelectorWithAssertion('#notification-button')
    );
    const icon = /** @type {HTMLImageElement} */ (
        querySelectorWithAssertion('#notification-icon')
    );
    notificationManager.setupButton(button, icon);
}
