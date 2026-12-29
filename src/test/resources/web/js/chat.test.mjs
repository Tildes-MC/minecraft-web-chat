import { beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { formatMessage } from '~/messages/message_parsing.mjs';
import { directMessageManager } from '~/managers/direct_message.mjs';

const socket = { readyState: 1, send: vi.fn() };

// Returning an object from a constructor makes it the result of `new`.
function FakeWebSocket() {
    return socket;
}
FakeWebSocket.OPEN = 1;

beforeAll(async () => {
    vi.stubGlobal('WebSocket', FakeWebSocket);
    HTMLCanvasElement.prototype.getContext = () => null;
    // Connects on import, so the stubs have to be in place first.
    await import('~/chat.mjs');
});

const input = /** @type {HTMLTextAreaElement} */ (
    document.querySelector('#message-input')
);

const BOB = {
    playerId: '1',
    playerName: 'Bob',
    playerDisplayName: { text: 'Bob' },
    playerTextureUrl: 'unknown',
};

beforeEach(() => {
    socket.readyState = FakeWebSocket.OPEN;
    socket.send.mockClear();
    directMessageManager.clearPlayer();
    input.value = '';
    // Typing always fires this, which also hides the tab list.
    input.dispatchEvent(new Event('input'));
});

function sentPayloads() {
    return socket.send.mock.calls.map(([json]) => JSON.parse(json).payload);
}

/**
 * @param {KeyboardEventInit} [init]
 */
function pressEnter(init) {
    input.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', ...init }),
    );
}

/**
 * @param {string} command
 */
function clickRunCommand(command) {
    const element = /** @type {HTMLElement} */ (
        formatMessage(
            { text: 'click', click_event: { action: 'run_command', command } },
            {},
        )
    );
    element.click();
}

test('direct messages are sent as whispers', () => {
    directMessageManager.setPlayer(BOB);
    input.value = 'hi';
    pressEnter();
    expect(sentPayloads()).toEqual(['/w Bob hi']);
});

test('run_command without a slash is still a command', () => {
    clickRunCommand('me waves');
    expect(sentPayloads()).toEqual(['/me waves']);
});

test('run_command never sends unsupported commands as chat', () => {
    clickRunCommand('trigger foo');
    expect(sentPayloads()).toEqual([]);
});

test('run_command is not whispered to the direct message recipient', () => {
    directMessageManager.setPlayer(BOB);
    clickRunCommand('/me waves');
    expect(sentPayloads()).toEqual(['/me waves']);
});

test('message is only cleared from the input once sent', () => {
    input.value = 'hi';
    socket.readyState = 3; // CLOSED
    pressEnter();
    expect(sentPayloads()).toEqual([]);
    expect(input.value).toBe('hi');

    socket.readyState = FakeWebSocket.OPEN;
    pressEnter();
    expect(sentPayloads()).toEqual(['hi']);
    expect(input.value).toBe('');
});

test('enter does not send while composing text', () => {
    input.value = 'にほん';
    pressEnter({ isComposing: true });
    pressEnter({ keyCode: 229 });
    expect(sentPayloads()).toEqual([]);
    expect(input.value).toBe('にほん');
});
