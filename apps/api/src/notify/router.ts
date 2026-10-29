// Per-transport push routing (plan 26, Task 8). The dispatcher hands over messages for any device; each message goes to
// the transport its device registered with. Receipts exist for Expo only.

import type { PushMessage, PushReceipt, PushTicket, PushTransport } from './expo.js';

export class RoutingPushTransport implements PushTransport {
  constructor(private readonly routes: { expo: PushTransport; fcm?: PushTransport }) {}

  async send(msgs: PushMessage[]): Promise<PushTicket[]> {
    const out: PushTicket[] = new Array<PushTicket>(msgs.length);
    for (const kind of ['expo', 'fcm'] as const) {
      const idx = msgs.flatMap((m, i) => (m.transport === kind ? [i] : []));
      if (idx.length === 0) continue;
      const route = this.routes[kind];
      if (route === undefined) {
        for (const i of idx) out[i] = { status: 'error', code: 'transport_unconfigured' };
        continue;
      }
      const tickets = await route.send(idx.map((i) => msgs[i]!));
      if (tickets.length !== idx.length) throw new Error(`${kind} transport returned a different number of tickets than messages`);
      idx.forEach((i, k) => {
        out[i] = tickets[k]!;
      });
    }
    return out;
  }

  receipts(ids: string[]): Promise<Record<string, PushReceipt>> {
    return this.routes.expo.receipts(ids);
  }
}
