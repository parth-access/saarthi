import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/shared/constants/outboundTimeouts', () => ({ EMAIL_API_TIMEOUT_MS: 50 }));

import { getResendClient } from './resendClient';

describe('getResendClient timeouts', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('gives up on a send Resend never answers', async () => {
    vi.stubEnv('RESEND_API_KEY', 're_test_key');
    const hangingFetch = vi.fn((_url: string, init: RequestInit) => new Promise((_resolve, reject) => {
      init.signal!.addEventListener('abort', () => reject(init.signal!.reason));
    }));
    vi.stubGlobal('fetch', hangingFetch);

    const { data, error } = await getResendClient().emails.send(
      { from: 'a@b.c', to: 'd@e.f', subject: 'x', html: 'y' },
      { idempotencyKey: 'key-1' }
    );

    expect(data).toBeNull();
    expect(error).toBeTruthy();
    const init = hangingFetch.mock.calls[0][1];
    expect(new Headers(init.headers).get('Idempotency-Key')).toBe('key-1');
  });
});
