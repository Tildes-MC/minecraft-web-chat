import { afterEach, expect, test } from 'vitest';
import { formatMessage } from '~/messages/message_parsing.mjs';
import { modalManager } from '~/managers/modal_manager.mjs';

/**
 * @typedef {import('~/messages/message_parsing.mjs').Component} Component
 */

afterEach(() => {
    modalManager.close();
});

/**
 * Render a component and click its innermost element.
 * @param {Component} component
 * @returns {MouseEvent}
 */
function clickInnermost(component) {
    /** @type {Element} */
    let target = /** @type {Element} */ (formatMessage(component, {}));
    document.body.append(target);
    while (target.firstElementChild) {
        target = target.firstElementChild;
    }

    const event = new MouseEvent('click', { bubbles: true, cancelable: true });
    target.dispatchEvent(event);
    return event;
}

function modalIsOpen() {
    const container = /** @type {HTMLElement} */ (
        document.querySelector('#modal-container')
    );
    return container.style.display === 'block';
}

/** @type {Component['click_event']} */
const OPEN_EVIL = { action: 'open_url', url: 'https://evil.example' };

/** @type {[string, Component][]} */
const MISLEADING_LINKS = [
    ['plain text', { text: 'https://good.example', click_event: OPEN_EVIL }],
    [
        'nested component',
        {
            text: '',
            extra: [{ text: 'https://good.example' }],
            click_event: OPEN_EVIL,
        },
    ],
    [
        'formatting codes',
        { text: '§9https://good.example', click_event: OPEN_EVIL },
    ],
];

for (const [name, component] of MISLEADING_LINKS) {
    test(`misleading link asks for confirmation: ${name}`, () => {
        const event = clickInnermost(component);
        expect(event.defaultPrevented).toBe(true);
        expect(modalIsOpen()).toBe(true);
    });
}

test('link showing its own url opens directly', () => {
    const event = clickInnermost({
        text: '',
        extra: [{ text: 'https://evil.example' }],
        click_event: OPEN_EVIL,
    });
    expect(event.defaultPrevented).toBe(false);
    expect(modalIsOpen()).toBe(false);
});
