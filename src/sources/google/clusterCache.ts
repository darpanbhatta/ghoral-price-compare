// Session-scoped reuse for the Google reader.
//
// Two separate concerns, both keyed off `chrome.storage.session` so they die
// with the browser session:
//   • trackReaderTab records the background tabs the reader opened, so a worker
//     that Chrome evicts mid-read leaves no orphan tab behind.
//   • readCachedCluster / cacheCluster keep a completed seller cluster for a
//     few minutes. Re-pressing Compare on the same product then answers
//     instantly instead of re-running a non-deterministic page read.

import {
  GOOGLE_CLUSTER_CACHE_KEY,
  GOOGLE_CLUSTER_CACHE_LIMIT,
  GOOGLE_CLUSTER_CACHE_TTL_MS,
  GOOGLE_READER_TAB_STORAGE_KEY,
} from './constants';
import type { GoogleClusterResponse } from './types';

interface CacheEntry {
  createdAt: number;
  response: GoogleClusterResponse;
}

export async function trackReaderTab(tabId: number | undefined, active: boolean): Promise<void> {
  if (!globalThis.chrome?.storage?.session || !Number.isInteger(tabId)) return;
  try {
    const stored = await chrome.storage.session.get(GOOGLE_READER_TAB_STORAGE_KEY);
    const tabIds = new Set<number>(
      ((stored[GOOGLE_READER_TAB_STORAGE_KEY] as number[] | undefined) ?? []).filter((id) =>
        Number.isInteger(id),
      ),
    );
    if (active) tabIds.add(tabId!);
    else tabIds.delete(tabId!);
    await chrome.storage.session.set({ [GOOGLE_READER_TAB_STORAGE_KEY]: [...tabIds] });
  } catch {
    // Tracking is recovery-only; never block a live comparison because session
    // storage is temporarily unavailable.
  }
}

export async function readCachedCluster(cacheKey: string): Promise<GoogleClusterResponse | null> {
  if (!globalThis.chrome?.storage?.session || !cacheKey) return null;
  try {
    const stored = await chrome.storage.session.get(GOOGLE_CLUSTER_CACHE_KEY);
    const entry = (stored[GOOGLE_CLUSTER_CACHE_KEY] as Record<string, CacheEntry> | undefined)?.[
      cacheKey
    ];
    if (!entry || Date.now() - entry.createdAt > GOOGLE_CLUSTER_CACHE_TTL_MS) return null;
    if (!Array.isArray(entry.response?.offers) || !entry.response.offers.length) return null;
    return entry.response;
  } catch {
    return null;
  }
}

export async function cacheCluster(
  cacheKey: string,
  response: GoogleClusterResponse,
): Promise<void> {
  if (
    !globalThis.chrome?.storage?.session ||
    !cacheKey ||
    !response?.cluster ||
    !response.offers?.length
  )
    return;
  try {
    const stored = await chrome.storage.session.get(GOOGLE_CLUSTER_CACHE_KEY);
    const entries = Object.entries(
      (stored[GOOGLE_CLUSTER_CACHE_KEY] as Record<string, CacheEntry> | undefined) ?? {},
    )
      .filter(
        ([, entry]) =>
          entry?.createdAt && Date.now() - entry.createdAt <= GOOGLE_CLUSTER_CACHE_TTL_MS,
      )
      .sort(([, a], [, b]) => b.createdAt - a.createdAt)
      .slice(0, GOOGLE_CLUSTER_CACHE_LIMIT - 1);
    const next = Object.fromEntries(entries);
    next[cacheKey] = { createdAt: Date.now(), response };
    await chrome.storage.session.set({ [GOOGLE_CLUSTER_CACHE_KEY]: next });
  } catch {
    // Cache failure must never make the primary Google reader fail.
  }
}
