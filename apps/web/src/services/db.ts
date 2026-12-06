import { openDB, type DBSchema } from 'idb';
import type { MatchRecord } from '@arena/shared';

interface ArenaDB extends DBSchema {
  matches: { key: string; value: MatchRecord; indexes: { 'by-date': number } };
}

const dbp = openDB<ArenaDB>('ai-chess-arena', 1, {
  upgrade(db) {
    db.createObjectStore('matches', { keyPath: 'id' }).createIndex('by-date', 'startedAt');
  },
});

/** Match records only: configuration, moves, PGN, timings, events. Never credentials. */
export const matchStore = {
  async save(r: MatchRecord) { await (await dbp).put('matches', r); },
  async all(): Promise<MatchRecord[]> { return (await (await dbp).getAllFromIndex('matches', 'by-date')).reverse(); },
  async remove(id: string) { await (await dbp).delete('matches', id); },
  async clear() { await (await dbp).clear('matches'); },
};
