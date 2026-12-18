import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { supabase } from './supabase';
import { uuidv4 } from './posts';

/**
 * T19 — the Validation Gate instrument (see 026_analytics.sql for the schema and the reasoning).
 *
 * This module reports exactly two things, and they are the only two the client alone knows:
 *   · `trackVisit()`  — an anonymous browser/app session exists.
 *   · `identify()`    — that session is now signed in as this account.
 *
 * It does NOT report saves or posts. Those are counted server-side from the real `saves` and
 * `posts` rows, so the conversion numbers can't drift from the truth (or be flattered by a client
 * that lies). Keep it that way: the moment a "saved!" event is added here, the gate starts
 * measuring the client instead of the product.
 *
 * Everything here is fire-and-forget and swallows its errors. Analytics must never block a render,
 * fail a save, or surface a message — a visitor who can't be counted is a measurement problem, and
 * breaking their session over it would be a far worse one.
 */

const VISITOR_KEY = 'getgo.visitor_id';

// Expo prerenders web routes in Node, where AsyncStorage reaches for localStorage and throws.
// Same guard as lib/supabase.ts: isolate *web* SSR specifically so real devices still persist.
const isWebSSR = Platform.OS === 'web' && typeof window === 'undefined';

/** In-memory cache so a session's events share one id without re-reading storage each time. */
let pendingVisitorId: Promise<string> | null = null;

/**
 * The anonymous visitor id — a random uuid, generated once and kept. Not a device id, not a
 * fingerprint, derived from nothing about the person (026 documents why that matters for the
 * App Store privacy labels).
 *
 * A storage failure falls back to a fresh uuid rather than throwing: that visitor is counted as
 * new more often than they should be, which inflates the denominator and makes conversion look
 * *worse*. Degrading toward a pessimistic number is the only safe direction for a kill/continue
 * gate — it can never manufacture a pass.
 */
export function getVisitorId(): Promise<string> {
  // Memoize the promise, not just the value: `trackVisit` and `identify` fire in the same tick
  // once the session resolves, and two concurrent first-run reads would each mint their own uuid,
  // splitting one person's visit and sign-in across two visitor ids.
  pendingVisitorId ??= loadVisitorId();
  return pendingVisitorId;
}

async function loadVisitorId(): Promise<string> {
  try {
    const stored = await AsyncStorage.getItem(VISITOR_KEY);
    if (stored) return stored;
    const fresh = uuidv4();
    await AsyncStorage.setItem(VISITOR_KEY, fresh);
    return fresh;
  } catch {
    return uuidv4();
  }
}

/** 'web' | 'ios' | 'android' — web is the funnel, native is sequenced behind the gate. */
export function platformTag(): string {
  return Platform.OS;
}

/**
 * The campaign tag off a landing URL (`https://getgo.app/?s=tiktok-3` → `tiktok-3`), so one bad
 * video isn't averaged into a good one. Pure, and tolerant of anything that isn't a URL — this
 * runs on a stranger's first paint and must not be the thing that breaks it. Over-long tags are
 * trimmed to the column's 60 so a junk query string can't fail the whole insert.
 */
export function sourceFromUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const match = /[?&]s=([^&#]*)/.exec(url);
    if (!match) return null;
    const value = decodeURIComponent(match[1]).trim();
    return value ? value.slice(0, 60) : null;
  } catch {
    return null;
  }
}

/** The landing URL on web; native has no query string to read. */
function currentUrl(): string | null {
  if (Platform.OS !== 'web' || typeof window === 'undefined') return null;
  return window.location?.href ?? null;
}

async function record(kind: 'visit' | 'identify', userId: string | null): Promise<void> {
  if (isWebSSR) return; // nothing to count during a prerender — no visitor is present
  try {
    const visitorId = await getVisitorId();
    // A plain insert, deliberately — NOT an upsert. PostgREST builds every upsert (both
    // `resolution=` modes) as an UPDATE-capable statement, so it needs an UPDATE policy, and
    // 026 grants none: the table is append-only, which is the property that stops a visitor
    // from rewriting their own trail. Letting the unique index reject the duplicate instead
    // costs one 409 on a same-day reopen — at most one per app launch — and keeps the client's
    // only privilege on this table as INSERT.
    await supabase.from('analytics_events').insert({
      visitor_id: visitorId,
      kind,
      user_id: userId,
      source: sourceFromUrl(currentUrl()),
      platform: platformTag(),
    });
    // supabase-js returns errors rather than throwing, and the expected 23505 (already counted
    // today) is indistinguishable from any other failure here — all of them are equally
    // ignorable, so the result is dropped without inspection.
  } catch {
    // Swallowed on purpose — see the module note.
  }
}

/** Record that someone opened the app. Deduped server-side to one row per visitor per day. */
export async function trackVisit(): Promise<void> {
  return record('visit', null);
}

/**
 * Link this visitor to the account they signed in as — the join that turns "a stranger arrived"
 * into "that stranger converted". Without it the funnel can count arrivals and saves but can
 * never connect the two, which is the entire measurement.
 */
export async function identify(userId: string): Promise<void> {
  return record('identify', userId);
}

/** Test seam — drops the in-memory visitor id so each test starts cold. */
export function __resetVisitorCache(): void {
  pendingVisitorId = null;
}
