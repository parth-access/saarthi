import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { config } from '@/shared/config';

vi.mock('@/shared/constants/outboundTimeouts', () => ({ RAZORPAY_TIMEOUT_MS: 100 }));

import { RazorpayGateway } from './RazorpayGateway';

/** Uses the real SDK: the timeout is set on its internals, which an upgrade could move. */
describe('RazorpayGateway timeouts', () => {
  const original = { ...config.razorpay };
  let server: Server;
  let respond = false;

  beforeAll(async () => {
    server = createServer((_req, res) => {
      if (!respond) return; // accept the connection, never answer
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { code: 'BAD_REQUEST_ERROR' } }));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    Object.assign(config.razorpay, { keyId: 'rzp_test_timeout', keySecret: 'test_secret' });
    vi.stubEnv('RAZORPAY_API_HOST', `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  });

  afterEach(() => { respond = false; });

  afterAll(async () => {
    Object.assign(config.razorpay, original);
    vi.unstubAllEnvs();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  it('gives up on a refund Razorpay never answers, and says why', async () => {
    await expect(new RazorpayGateway().refundPayment('pay_1', 1000)).rejects.toThrow(
      'Razorpay request failed: no answer within 0.1s'
    );
  });

  it('still passes on errors Razorpay does answer with', async () => {
    respond = true;
    await expect(new RazorpayGateway().refundPayment('pay_1', 1000)).rejects.toMatchObject({
      statusCode: 400,
      error: { code: 'BAD_REQUEST_ERROR' },
    });
  });
});
