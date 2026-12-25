import { matchFilter, verifyEvent } from 'nostr-tools';
import type { NostrEvent, NostrFilter } from '@nostrify/nostrify';

/** Events that share this key replace each other (profiles, and addressable kinds by d tag). */
function replaceKey(event: NostrEvent): string {
  const { kind, pubkey } = event;
  if (kind === 0 || kind === 3 || (kind >= 10000 && kind < 20000)) return `${kind}:${pubkey}`;
  if (kind >= 30000 && kind < 40000) {
    return `${kind}:${pubkey}:${event.tags.find(([name]) => name === 'd')?.[1] ?? ''}`;
  }
  return event.id;
}

/**
 * An in-memory relay for tests: nothing leaves the process.
 *
 * It keeps what a relay would keep (the newest version of replaceable and addressable
 * events, every regular event), answers filters the way a relay would, and refuses events
 * whose signature does not verify, so `accepted` only ever holds events really signed by
 * their `pubkey`.
 */
export class FakeRelay {
  /** Every event this relay acknowledged, oldest first. */
  readonly accepted: NostrEvent[] = [];
  /** Every read it was asked for, oldest first. */
  readonly reads: NostrFilter[][] = [];
  /** Runs before each read: throw to fail it, return a promise to delay it. */
  beforeQuery?: (filters: NostrFilter[]) => void | Promise<void>;
  /** Runs before each write: throw to refuse it, return a promise to delay it. */
  beforeEvent?: (event: NostrEvent, relays?: string[]) => void | Promise<void>;
  /**
   * The relays each acknowledged write was addressed to, by event id. Undefined means it was
   * left to the pool, which sends to the app's own relays.
   */
  readonly addressedTo = new Map<string, string[] | undefined>();

  /**
   * While true the relay acknowledges writes but its reads do not show them yet, like a
   * read served by a relay that has not caught up. Call `catchUp()` to make them visible.
   */
  lagging = false;

  private readonly stored = new Map<string, NostrEvent>();
  private readonly notYetVisible: NostrEvent[] = [];

  /** Put events on the relay without counting them as published by the app under test. */
  seed(...events: NostrEvent[]): void {
    for (const event of events) this.store(event);
  }

  /** What the relay holds now. */
  all(): NostrEvent[] {
    return [...this.stored.values()];
  }

  /** Acknowledged events of one kind, oldest first. */
  acceptedOfKind(kind: number): NostrEvent[] {
    return this.accepted.filter(event => event.kind === kind);
  }

  async query(filters: NostrFilter[], opts: { signal?: AbortSignal } = {}): Promise<NostrEvent[]> {
    this.reads.push(filters);
    await this.beforeQuery?.(filters);
    opts.signal?.throwIfAborted();
    const found = new Map<string, NostrEvent>();
    for (const filter of filters) {
      const matches = this.all()
        .filter(event => matchFilter(filter, event))
        .sort((a, b) => b.created_at - a.created_at || a.id.localeCompare(b.id));
      for (const event of matches.slice(0, filter.limit ?? matches.length)) found.set(event.id, event);
    }
    return [...found.values()];
  }

  async event(event: NostrEvent, opts: { relays?: string[] } = {}): Promise<void> {
    await this.beforeEvent?.(event, opts.relays);
    if (!verifyEvent(event)) throw new Error('invalid: signature does not verify');
    if (this.lagging) this.notYetVisible.push(event);
    else this.store(event);
    this.accepted.push(event);
    this.addressedTo.set(event.id, opts.relays);
  }

  /** Make the writes acknowledged while `lagging` visible to reads, and stop lagging. */
  catchUp(): void {
    this.lagging = false;
    for (const event of this.notYetVisible.splice(0)) this.store(event);
  }

  /** Remote-signer logins ask the pool for a relay group; these tests never talk to one. */
  group(): FakeRelay {
    return this;
  }

  private store(event: NostrEvent): void {
    const key = replaceKey(event);
    const current = this.stored.get(key);
    const newer = !current
      || event.created_at > current.created_at
      || (event.created_at === current.created_at && event.id < current.id);
    if (newer) this.stored.set(key, event);
  }
}
