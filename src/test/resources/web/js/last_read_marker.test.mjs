import { afterEach, beforeEach, expect, test } from 'vitest';
import { messageList } from '~/managers/message_list.mjs';

const messagesElement = /** @type {HTMLElement} */ (
    document.querySelector('#messages')
);
const lastReadMarker = /** @type {HTMLDivElement} */ (
    document.querySelector('#last-read-marker')
);
const SCROLL_HEIGHT = 1000;
const VIEWPORT_HEIGHT = 300;
const BOTTOM = SCROLL_HEIGHT - VIEWPORT_HEIGHT;

let nextId = 0;

/**
 * Set up scroll metrics that jsdom does not calculate itself.
 * @param {number} scrollTop
 */
function scrollTo(scrollTop) {
    messagesElement.scrollTop = scrollTop;
    messagesElement.dispatchEvent(new Event('scroll'));
}

/** @param {boolean} hidden */
function setHidden(hidden) {
    Object.defineProperty(document, 'hidden', {
        configurable: true,
        value: hidden,
    });
    document.dispatchEvent(new Event('visibilitychange'));
}

/** @param {string} text */
function receiveMessage(text) {
    messageList.addMessage({
        type: 'chatMessage',
        timestamp: 0,
        server: { name: 'Server', identifier: 'server' },
        minecraftVersion: '',
        modVersion: '',
        payload: {
            history: false,
            component: { text },
            translations: {},
            uuid: `message-${nextId++}`,
            isPing: false,
            notify: false,
        },
    });
}

async function nextFrame() {
    await new Promise((resolve) =>
        requestAnimationFrame(() => resolve(undefined)),
    );
}

function isMarkerVisible() {
    return lastReadMarker.classList.contains('visible');
}

function firstUnreadText() {
    return lastReadMarker.nextElementSibling?.lastElementChild?.textContent;
}

beforeEach(async () => {
    Object.defineProperty(messagesElement, 'scrollHeight', {
        configurable: true,
        value: SCROLL_HEIGHT,
    });
    Object.defineProperty(messagesElement, 'clientHeight', {
        configurable: true,
        value: VIEWPORT_HEIGHT,
    });
    Object.defineProperty(messagesElement, 'scrollTop', {
        configurable: true,
        writable: true,
        value: BOTTOM,
    });
    messageList.clear();
    receiveMessage('Read');
    await nextFrame();
});

afterEach(() => {
    messageList.clear();
    Reflect.deleteProperty(document, 'hidden');
    Reflect.deleteProperty(messagesElement, 'scrollHeight');
    Reflect.deleteProperty(messagesElement, 'clientHeight');
    Reflect.deleteProperty(messagesElement, 'scrollTop');
});

test('scrolling up alone does not show the marker', () => {
    scrollTo(100);
    expect(isMarkerVisible()).toBe(false);
});

test('messages read as they arrive do not show the marker', async () => {
    receiveMessage('Seen');
    await nextFrame();
    expect(isMarkerVisible()).toBe(false);
});

test('the marker stays above the first message missed while scrolled up', async () => {
    scrollTo(100);
    receiveMessage('First');
    receiveMessage('Second');
    await nextFrame();

    expect(isMarkerVisible()).toBe(true);
    expect(firstUnreadText()).toBe('First');
});

test('the marker shows messages missed while the page was hidden', async () => {
    setHidden(true);
    receiveMessage('First');
    receiveMessage('Second');
    setHidden(false);
    await nextFrame();

    expect(isMarkerVisible()).toBe(true);
    expect(firstUnreadText()).toBe('First');
});

test('the marker remains after catching up and moves for the next unread message', async () => {
    scrollTo(100);
    receiveMessage('First');
    await nextFrame();

    scrollTo(BOTTOM);
    expect(isMarkerVisible()).toBe(true);
    expect(firstUnreadText()).toBe('First');

    scrollTo(100);
    receiveMessage('Second');
    await nextFrame();
    expect(firstUnreadText()).toBe('Second');
});

test('returning to the present clears the marker', async () => {
    scrollTo(100);
    receiveMessage('First');
    await nextFrame();

    messageList.returnToPresent();
    expect(isMarkerVisible()).toBe(false);
    expect(messagesElement.scrollTop).toBe(SCROLL_HEIGHT);
});
