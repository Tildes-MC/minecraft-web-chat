import { beforeEach, expect, test, vi } from 'vitest';
import { messageList } from '~/managers/message_list.mjs';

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
