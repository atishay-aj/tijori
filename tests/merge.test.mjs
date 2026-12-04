import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeData } from '../js/merge.js';

const base = { v: 1, createdAt: '2026-01-01T00:00:00Z', settings: { autoLock: 5, goldPrice: 0 }, done: {}, notified: {}, history: [], deleted: {} };

test('edits on both devices combine; newer edit of the same item wins', () => {
  const local = { ...base, updatedAt: '2026-12-05T10:00:00Z',
    holdings: [{ id: 'a', balance: 100, updatedAt: '2026-12-05T09:00:00Z' }, { id: 'b', balance: 5, updatedAt: '2026-12-01T00:00:00Z' }], reminders: [] };
  const remote = { ...base, updatedAt: '2026-12-05T11:00:00Z',
    holdings: [{ id: 'a', balance: 90, updatedAt: '2026-12-05T08:00:00Z' }, { id: 'b', balance: 7, updatedAt: '2026-12-04T00:00:00Z' }, { id: 'c', balance: 1, updatedAt: '2026-12-05T00:00:00Z' }], reminders: [] };
  const m = mergeData(local, remote, '2026-12-05T12:00:00Z');
  const by = Object.fromEntries(m.holdings.map((h) => [h.id, h.balance]));
  assert.deepEqual(by, { a: 100, b: 7, c: 1 });
});

test('a deletion on one device is not undone by the other', () => {
  const local = { ...base, updatedAt: '2026-12-05T10:00:00Z', holdings: [], reminders: [], deleted: { a: '2026-12-05T10:00:00Z' } };
  const remote = { ...base, updatedAt: '2026-12-05T09:00:00Z', holdings: [{ id: 'a', updatedAt: '2026-12-04T00:00:00Z' }], reminders: [{ id: 'r', updatedAt: '2026-12-01T00:00:00Z' }] };
  const m = mergeData(local, remote, '2026-12-05T12:00:00Z');
  assert.equal(m.holdings.length, 0);
  assert.equal(m.reminders.length, 1);
  assert.ok(m.deleted.a);
});

test('an item edited after it was deleted elsewhere survives', () => {
  const local = { ...base, updatedAt: 'x', holdings: [{ id: 'a', updatedAt: '2026-12-06T00:00:00Z' }], reminders: [] };
  const remote = { ...base, updatedAt: 'y', holdings: [], reminders: [], deleted: { a: '2026-12-05T00:00:00Z' } };
  assert.equal(mergeData(local, remote, '2026-12-06T01:00:00Z').holdings.length, 1);
});

test('done marks, history, backup date and settings merge sensibly', () => {
  const local = { ...base, updatedAt: '2026-12-05T10:00:00Z', holdings: [], reminders: [], done: { k1: '2026-12-01' }, history: [{ d: '2026-12-04', v: 1 }, { d: '2026-12-05', v: 2 }], lastBackup: '2026-11-01', settings: { autoLock: 1, goldPrice: 0 } };
  const remote = { ...base, updatedAt: '2026-12-05T11:00:00Z', holdings: [], reminders: [], done: { k2: '2026-12-02' }, history: [{ d: '2026-12-03', v: 9 }, { d: '2026-12-05', v: 3 }], lastBackup: '2026-12-01', settings: { autoLock: 15, goldPrice: 13000 } };
  const m = mergeData(local, remote, '2026-12-05T12:00:00Z');
  assert.deepEqual(Object.keys(m.done).sort(), ['k1', 'k2']);
  assert.deepEqual(m.history.map((p) => [p.d, p.v]), [['2026-12-03', 9], ['2026-12-04', 1], ['2026-12-05', 2]]);
  assert.equal(m.lastBackup, '2026-12-01');
  assert.deepEqual(m.settings, { autoLock: 15, goldPrice: 13000 }, 'settings from the newer copy');
});

test('tombstones older than a year are pruned', () => {
  const m = mergeData({ ...base, holdings: [], reminders: [], deleted: { old: '2025-01-01T00:00:00Z', fresh: '2026-12-01T00:00:00Z' } }, { ...base, holdings: [], reminders: [] }, '2026-12-05T00:00:00Z');
  assert.deepEqual(Object.keys(m.deleted), ['fresh']);
});
