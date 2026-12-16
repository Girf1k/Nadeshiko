import type { InjectionKey, Ref } from 'vue';
import type { Check, HealthRow } from './cardHealth';
import type { LeechIndex } from './liveLeeches';
import type { LeechMetadata } from './leechMetadata';
import { LEECH_UNDO_TTL_MS, type LeechUndoRecord } from './leechUndoStore';

export type HealthPreferences = {
  threshold: number;
  automatic: boolean;
  disabled: Check[];
  autoplay: boolean;
  minimumLapses: number;
};
export interface HealthReport {
  scope: string;
  checkedAt: number;
  unverified?: number;
  plus?: boolean;
  checked: number | null;
  revision: number | null;
  rows: (HealthRow & { present?: boolean })[];
}
interface Sections {
  settings: HealthPreferences;
  index: LeechIndex & { scope: string; minimumLapses?: number };
  report: HealthReport;
  progress: Record<number, LeechMetadata>;
}
type Section = keyof Sections;
type Event = Pick<LeechUndoRecord, 'noteId' | 'headword' | 'updatedAt'> & {
  reverted?: boolean;
  /** The fields this rescue replaced. The server keeps the earliest per note as the original card. */
  original?: Record<string, string>;
  undo?: Pick<
    LeechUndoRecord,
    'wordId' | 'expectedDigest' | 'previousFields' | 'removedLeechTag' | 'unsuspendedCardIds' | 'segmentPublicId'
  > | null;
};
export type ClearTarget = 'analysis' | 'history' | 'originals' | 'all';
export type ResetMarker = Record<'analysis' | 'history' | 'all' | 'epoch', number>;
type ReadResult = {
  reset?: ResetMarker;
  states: { section: Section; version: number; payload: Sections[Section] }[];
  events: Event[];
  originals?: number[];
};
export type OriginalCard = { capturedAt: number; fields: Record<string, string> };
/** What the Card Health page gives the preview panel to restore a note's original card. */
export const originalCardKey: InjectionKey<{
  ids: Ref<Set<number>>;
  busy: Ref<number | null>;
  restore: (noteId: number) => Promise<boolean>;
}> = Symbol('originalCard');

export function rescueEvents(dates: Record<number, number>, undos: Record<number, LeechUndoRecord>) {
  const events = new Map<string, Event>();
  for (const [key, updatedAt] of Object.entries(dates)) {
    const noteId = Number(key);
    events.set(noteId + '-' + updatedAt, { noteId, updatedAt, headword: '' });
  }
  for (const record of Object.values(undos)) {
    let current: LeechUndoRecord | undefined = record;
    while (current) {
      const {
        noteId,
        updatedAt,
        headword,
        wordId,
        expectedDigest,
        previousFields,
        removedLeechTag,
        unsuspendedCardIds,
        segmentPublicId,
      } = current;
      events.set(noteId + '-' + updatedAt, {
        noteId,
        updatedAt,
        headword,
        ...(Object.keys(previousFields).length ? { original: previousFields } : {}),
        undo: { wordId, expectedDigest, previousFields, removedLeechTag, unsuspendedCardIds, segmentPublicId },
      });
      current = current.previousUndo;
    }
  }
  return [...events.values()];
}

export function restoreRescues(events: Event[], scope: string) {
  const dates: Record<number, number> = {};
  const words: Record<number, string> = {};
  const records: Record<number, LeechUndoRecord> = {};
  const now = Date.now();
  for (const e of events.slice().sort((a, b) => a.updatedAt - b.updatedAt)) {
    if (e.reverted) continue;
    const { noteId, updatedAt, headword } = e;
    const previousRescueAt = dates[noteId];
    dates[noteId] = updatedAt;
    words[noteId] = headword;
    if (e.undo && now - updatedAt < LEECH_UNDO_TTL_MS) {
      records[noteId] = {
        ...e.undo,
        scope,
        noteId,
        headword,
        updatedAt,
        previousRescueAt,
        previousUndo: records[noteId],
      };
    } else delete records[noteId];
  }
  return { dates, words, records };
}

// Keep small requests simple. Compress large collections before the proxy's JSON limit.
export async function encode(value: unknown) {
  const json = JSON.stringify(value);
  if (json.length < 250000 || typeof CompressionStream === 'undefined') return { value };
  const stream = new Blob([json]).stream().pipeThrough(new CompressionStream('gzip'));
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 16384) binary += String.fromCharCode(...bytes.subarray(i, i + 16384));
  return { gzip: btoa(binary) };
}

export function healthSync(account: string, profile: string, active: () => boolean, failed: () => void) {
  let marker: ResetMarker = { epoch: 0, history: 0, analysis: 0, all: 0 };
  function accept(reset?: ResetMarker) {
    if (!reset || marker.epoch === reset.epoch) return;
    for (const key of Object.keys(versions) as Section[]) {
      delete versions[key];
      delete data[key];
    }
    marker = reset;
  }
  const versions: Partial<Record<Section, number>> = {};
  /** Notes whose original card the account keeps. */
  const originals = new Set<number>();
  const data: Partial<Sections> = {};
  let tail = Promise.resolve();
  const pending = new Map<Section, Sections[Section]>();
  const call = <T>(operation: object) => {
    if (!active()) throw new Error('Card Health profile changed');
    return $fetch<T>('/v1/user/vocabulary/card-health/sync', {
      method: 'POST',
      body: { profile, account, operation, ...(marker.epoch ? { epoch: marker.epoch } : {}) },
      timeout: 15000,
      retry: 0,
    });
  };
  function enqueue<T>(run: () => Promise<T>) {
    const task = tail.then(run);
    tail = task.then(
      () => {},
      () => {
        if (active()) failed();
      },
    );
    return task;
  }
  return {
    data,
    originals,
    get marker() {
      return marker;
    },
    clear: (target: ClearTarget, confirm?: string) =>
      enqueue(async () => {
        const { reset } = await call<{ reset: ResetMarker }>({ kind: 'clear', target, confirm });
        accept(reset);
        if (target === 'originals' || target === 'all') originals.clear();
        return reset;
      }),
    read: () =>
      enqueue(async () => {
        const { states, events, reset, originals: kept } = await call<ReadResult>({ kind: 'read', versions });
        accept(reset);
        originals.clear();
        for (const noteId of kept ?? []) originals.add(noteId);
        for (const { section, payload, version } of states) {
          Object.assign(data, { [section]: payload });
          versions[section] = version;
        }
        return events;
      }),
    original: (noteId: number) =>
      enqueue(async () => (await call<{ original: OriginalCard | null }>({ kind: 'original', noteId })).original),
    restore: (noteId: number) =>
      enqueue(async () => {
        await call({ kind: 'restore', noteId });
      }),
    events: (events: Event[]) => {
      const epoch = marker.epoch;
      return enqueue(async () => {
        if (epoch !== marker.epoch) throw new Error('Account reset');
        for (let i = 0; i < events.length; i += 100) {
          const result = await call<{ originals?: number[] }>({ kind: 'events', events: events.slice(i, i + 100) });
          for (const noteId of result.originals ?? []) originals.add(noteId);
        }
      });
    },
    write<K extends Section>(section: K, value: Sections[K]) {
      const epoch = marker.epoch;
      pending.set(section, value);
      void enqueue(async () => {
        if (pending.get(section) !== value) return;
        pending.delete(section);
        if (epoch !== marker.epoch) return;
        const body = await encode(value);
        const result = await call<{ version: number }>({
          kind: 'write',
          section,
          version: versions[section] ?? 0,
          ...body,
        });
        versions[section] = result.version;
        data[section] = value;
      }).catch(() => {});
    },
  };
}
