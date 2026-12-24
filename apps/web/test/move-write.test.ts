import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';

import { optimistic } from '../src/routes/board/board-data.js';
import type { BoardCard } from '../src/tasks/card-model.js';

describe('the order written when a drag ends', () => {
  it('[web-502] is there before anything is awaited, with a fetch still in flight', async () => {
    const queryClient = new QueryClient();
    const key = ['tasks'];
    const [first, second] = ['a', 'b'].map((title) => ({ title }) as BoardCard);
    queryClient.setQueryData(key, [first, second]);
    void queryClient
      .fetchQuery({ queryKey: key, queryFn: () => new Promise<never>(() => undefined) })
      .catch(() => undefined);

    const written = optimistic(queryClient, key, (cards) => cards.toReversed());

    expect(queryClient.getQueryData(key)).toEqual([second, first]);
    await expect(written).resolves.toEqual([first, second]);
    expect(queryClient.getQueryData(key)).toEqual([second, first]);
  });
});
