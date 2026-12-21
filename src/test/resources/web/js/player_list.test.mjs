import { beforeEach, expect, test } from 'vitest';
import { playerList } from '~/managers/player_list.mjs';
import { directMessageManager } from '~/managers/direct_message.mjs';

const input = /** @type {HTMLTextAreaElement} */ (
    document.querySelector('#message-input')
);

/**
 * @param {string} name
 * @param {string} [displayName]
 */
function player(name, displayName = name) {
    return {
        playerId: `id-${name}`,
        playerName: name,
        playerDisplayName: { text: displayName },
        playerTextureUrl: `https://textures.minecraft.net/texture/${name}`,
    };
}

beforeEach(() => {
    playerList.clearAll();
    directMessageManager.clearPlayer();
    input.value = '';
});

test('recipient is cleared when the player list is cleared', () => {
    playerList.updatePlayerList([player('Bob')]);
    directMessageManager.setPlayer(player('Bob'));
    playerList.clearAll();
    expect(directMessageManager.getPlayer()).toBeNull();
    expect(input.value).toBe('');
});

test('recipient is only cleared when that player leaves', () => {
    playerList.updatePlayerList([player('Bob'), player('Alice')]);
    directMessageManager.setPlayer(player('Bob'));
    playerList.updatePlayerList([player('Bob')]);
    expect(directMessageManager.getPlayer()?.playerName).toBe('Bob');
    playerList.updatePlayerList([]);
    expect(directMessageManager.getPlayer()).toBeNull();
});

test('unsent draft stays a whisper when the recipient leaves', () => {
    playerList.updatePlayerList([player('Bob')]);
    directMessageManager.setPlayer(player('Bob'));
    input.value = 'secret';
    playerList.updatePlayerList([]);
    expect(input.value).toBe('/w Bob secret');
});

test('changed display name is shown immediately', () => {
    playerList.updatePlayerList([player('Bob')]);
    playerList.updatePlayerList([player('Bob', '[AFK] Bob')]);
    expect(document.querySelector('.player-name')?.textContent).toBe(
        '[AFK] Bob',
    );
});

test('unchanged players are not redrawn', () => {
    playerList.updatePlayerList([player('Bob')]);
    const name = document.querySelector('.player-name')?.firstChild;
    playerList.updatePlayerList([player('Bob')]);
    expect(document.querySelector('.player-name')?.firstChild).toBe(name);
});
