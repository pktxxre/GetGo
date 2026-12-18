// The funnel instrument (T19). The invariants that decide whether the gate is *true* — the
// nulls-not-distinct dedupe, the "can't attribute to someone else's account" check, the missing
// select policy — are pgTAP's job on 026. What's provable here is the client's half: that a
// visitor id is stable, that the upsert carries the key the server dedupes on, that a campaign
// tag is parsed safely, and above all that analytics NEVER throws into the caller.
const chain: any = {};
const mockFrom = jest.fn((..._a: any[]) => chain);
jest.mock('../lib/supabase', () => ({ supabase: { from: (...a: any[]) => mockFrom(...a) } }));

import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  getVisitorId,
  trackVisit,
  identify,
  sourceFromUrl,
  platformTag,
  __resetVisitorCache,
} from '../lib/analytics';

beforeEach(async () => {
  mockFrom.mockClear();
  chain.insert = jest.fn().mockResolvedValue({ error: null });
  chain.upsert = jest.fn().mockResolvedValue({ error: null });
  __resetVisitorCache();
  await AsyncStorage.clear();
});

describe('getVisitorId', () => {
  // Regression: trackVisit and identify fire in the same tick once the session resolves. Two
  // concurrent first-run reads used to mint two uuids, splitting one person across two visitors.
  it('gives concurrent first-run callers the same id', async () => {
    const [a, b] = await Promise.all([getVisitorId(), getVisitorId()]);
    expect(a).toBe(b);
    expect(await AsyncStorage.getItem('getgo.visitor_id')).toBe(a);
  });

  it('mints a uuid on first run and persists it', async () => {
    const id = await getVisitorId();
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
    expect(await AsyncStorage.getItem('getgo.visitor_id')).toBe(id);
  });

  it('returns the same id across cold starts — one visitor, not one per launch', async () => {
    const first = await getVisitorId();
    __resetVisitorCache(); // simulate a fresh process with storage intact
    expect(await getVisitorId()).toBe(first);
  });

  it('falls back to a fresh id when storage is unavailable, rather than throwing', async () => {
    const spy = jest
      .spyOn(AsyncStorage, 'getItem')
      .mockRejectedValueOnce(new Error('no storage'));
    await expect(getVisitorId()).resolves.toEqual(expect.any(String));
    spy.mockRestore();
  });
});

describe('sourceFromUrl', () => {
  it('reads the campaign tag so one bad video is not averaged into a good one', () => {
    expect(sourceFromUrl('https://getgo.app/?s=tiktok-3')).toBe('tiktok-3');
    expect(sourceFromUrl('https://getgo.app/quest/1?foo=1&s=ig-story#x')).toBe('ig-story');
  });

  it('is null when there is no tag, and never throws on junk', () => {
    expect(sourceFromUrl('https://getgo.app/')).toBeNull();
    expect(sourceFromUrl(null)).toBeNull();
    expect(sourceFromUrl('')).toBeNull();
    expect(sourceFromUrl('not a url at all')).toBeNull();
    expect(sourceFromUrl('https://getgo.app/?s=')).toBeNull();
  });

  it('trims an over-long tag to the column width instead of failing the whole insert', () => {
    expect(sourceFromUrl(`https://getgo.app/?s=${'x'.repeat(200)}`)).toHaveLength(60);
  });
});

describe('trackVisit', () => {
  it('inserts a visit with a null user_id — a cold visitor has no account', async () => {
    await trackVisit();
    expect(mockFrom).toHaveBeenCalledWith('analytics_events');
    const [row] = chain.insert.mock.calls[0];
    expect(row).toEqual(
      expect.objectContaining({ kind: 'visit', user_id: null, platform: platformTag() }),
    );
    expect(row.visitor_id).toEqual(expect.any(String));
  });

  // Not an upsert: PostgREST compiles upserts into UPDATE-capable statements, which would need an
  // UPDATE policy on an append-only table (see 026). The unique index rejects the repeat instead.
  it('uses a plain insert, so the client never needs UPDATE on the table', async () => {
    await trackVisit();
    expect(chain.upsert).not.toHaveBeenCalled();
    expect(chain.insert).toHaveBeenCalledTimes(1);
  });
});

describe('identify', () => {
  it('links the visitor to the account — the join that makes a conversion measurable', async () => {
    await identify('user-1');
    const [row] = chain.insert.mock.calls[0];
    expect(row).toEqual(expect.objectContaining({ kind: 'identify', user_id: 'user-1' }));
  });

  it('reuses the same visitor id as the visit, or the funnel cannot connect them', async () => {
    await trackVisit();
    await identify('user-1');
    const visitId = chain.insert.mock.calls[0][0].visitor_id;
    const identifyId = chain.insert.mock.calls[1][0].visitor_id;
    expect(identifyId).toBe(visitId);
  });
});

describe('failure is always swallowed', () => {
  // The load-bearing one: a visitor who can't be counted is a measurement problem; breaking
  // their session over it would be a far worse one.
  it('a rejected write never surfaces to the caller', async () => {
    chain.insert = jest.fn().mockRejectedValue(new Error('network down'));
    await expect(trackVisit()).resolves.toBeUndefined();
    await expect(identify('user-1')).resolves.toBeUndefined();
  });

  // The expected everyday case now that duplicates are not pre-empted client-side: the second
  // launch in a day gets a 23505 back and must be as silent as a success.
  it('the same-day duplicate (23505) is as silent as a success', async () => {
    chain.insert = jest.fn().mockResolvedValue({
      error: { code: '23505', message: 'duplicate key value violates unique constraint' },
    });
    await expect(trackVisit()).resolves.toBeUndefined();
  });
});
