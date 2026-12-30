import { afterEach, beforeEach, expect, test } from 'vitest';
import { messageList } from '~/managers/message_list.mjs';

const messagesElement = /** @type {HTMLElement} */ (
    document.querySelector('#messages')
);
const lastReadMarker = /** @type {HTMLDivElement} */ (
    document.querySelector('#last-read-marker')
);
const skipToPresentButton = /** @type {HTMLButtonElement} */ (
    document.querySelector('#skip-to-present')
);

const MESSAGE_HEIGHT = 40;
const MESSAGE_COUNT = 25;
const VIEWPORT_HEIGHT = 300;
const originalGetBoundingClientRect = messagesElement.getBoundingClientRect;

/**
 * @param {number} top
 * @param {number} height
 * @returns {DOMRect}
 */
function makeRect(top, height) {
    return {
        x: 0,
        y: top,
        top,
        bottom: top + height,
        left: 0,
        right: 800,
        width: 800,
        height,
        toJSON: () => ({}),
    };
}

function addMessages() {
    for (let index = 0; index < MESSAGE_COUNT; index++) {
        const messageElement = document.createElement('article');
        messageElement.classList.add('message');
        messageElement.textContent = `Message ${index}`;
        messagesElement.appendChild(messageElement);
    }
}

/**
 * Set up scroll metrics and geometry that jsdom does not calculate itself.
 * @param {number} scrollTop
 */
function scrollTo(scrollTop) {
    Object.defineProperty(messagesElement, 'scrollHeight', {
        configurable: true,
        value: MESSAGE_COUNT * MESSAGE_HEIGHT,
    });
    Object.defineProperty(messagesElement, 'clientHeight', {
        configurable: true,
        value: VIEWPORT_HEIGHT,
    });
    Object.defineProperty(messagesElement, 'scrollTop', {
        configurable: true,
        writable: true,
        value: scrollTop,
    });
    messagesElement.getBoundingClientRect = () => makeRect(0, VIEWPORT_HEIGHT);
    messagesElement.querySelectorAll('.message').forEach((element, index) => {
        element.getBoundingClientRect = () =>
            makeRect(
                index * MESSAGE_HEIGHT - messagesElement.scrollTop,
                MESSAGE_HEIGHT,
            );
    });
    messagesElement.dispatchEvent(new Event('scroll'));
}

beforeEach(() => {
    messageList.clear();
    addMessages();
});

afterEach(() => {
    messageList.clear();
    Reflect.deleteProperty(messagesElement, 'scrollHeight');
    Reflect.deleteProperty(messagesElement, 'clientHeight');
    Reflect.deleteProperty(messagesElement, 'scrollTop');
    messagesElement.getBoundingClientRect = originalGetBoundingClientRect;
});

test('the marker stays at the last reading position while scrolling', () => {
    scrollTo(500);

    expect(lastReadMarker.classList.contains('visible')).toBe(true);
    const markedMessage = lastReadMarker.previousElementSibling;
    expect(markedMessage?.textContent).toBe('Message 19');

    scrollTo(100);

    expect(lastReadMarker.classList.contains('visible')).toBe(true);
    expect(lastReadMarker.previousElementSibling).toBe(markedMessage);
});

test('the marker clears at the present and when skipping to it', () => {
    scrollTo(500);
    expect(lastReadMarker.classList.contains('visible')).toBe(true);

    scrollTo(700);
    expect(lastReadMarker.classList.contains('visible')).toBe(false);

    scrollTo(500);
    skipToPresentButton.click();
    expect(lastReadMarker.classList.contains('visible')).toBe(false);
    expect(messagesElement.scrollTop).toBe(MESSAGE_COUNT * MESSAGE_HEIGHT);
});

test('new messages arrive below the existing marker', async () => {
    scrollTo(500);
    const markedMessage = lastReadMarker.previousElementSibling;

    messageList.addMessage({
        type: 'chatMessage',
        timestamp: 0,
        server: { name: 'Server', identifier: 'server' },
        minecraftVersion: '',
        modVersion: '',
        payload: {
            history: false,
            component: { text: 'New message' },
            translations: {},
            uuid: 'new-message',
            isPing: false,
            notify: false,
        },
    });
    await new Promise((resolve) =>
        requestAnimationFrame(() => resolve(undefined)),
    );

    expect(lastReadMarker.classList.contains('visible')).toBe(true);
    expect(lastReadMarker.previousElementSibling).toBe(markedMessage);
    expect(messagesElement.lastElementChild?.textContent).toContain(
        'New message',
    );
});
