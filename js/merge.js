// Combines two copies of the decrypted portfolio when both devices changed it since the last sync.
// Per item (holding or reminder) the newer edit wins; deletions are remembered as tombstones so a deleted
// item doesn't come back from the other device. Pure function: no DOM, tested in Node.

const later = (a, b) => ((a || '') >= (b || '') ? a : b);

function mergeList(a = [], b = [], deleted) {
  const out = new Map();
  for (const item of [...a, ...b]) {
    const cur = out.get(item.id);
    if (!cur || (item.updatedAt || '') > (cur.updatedAt || '')) out.set(item.id, item);
  }
  return [...out.values()].filter((it) => !(deleted[it.id] && deleted[it.id] >= (it.updatedAt || '')));
}

function mergeStamps(a = {}, b = {}) {
  const out = { ...a };
  for (const [k, v] of Object.entries(b)) out[k] = later(out[k], v);
  return out;
}

export function mergeData(local, remote, now = new Date().toISOString()) {
  const deleted = mergeStamps(local.deleted, remote.deleted);
  const newer = (local.updatedAt || '') >= (remote.updatedAt || '') ? local : remote;
  const hist = new Map();
  for (const p of [...(remote.history || []), ...(local.history || [])]) hist.set(p.d, p); // local wins a shared day
  // keep tombstones for a year; older ones can no longer resurrect anything realistic
  const cutoff = new Date(Date.parse(now) - 365 * 86400000).toISOString();
  for (const [k, v] of Object.entries(deleted)) if (v < cutoff) delete deleted[k];
  return {
    ...remote, ...local,
    createdAt: [local.createdAt, remote.createdAt].filter(Boolean).sort()[0],
    updatedAt: now,
    holdings: mergeList(local.holdings, remote.holdings, deleted),
    reminders: mergeList(local.reminders, remote.reminders, deleted),
    deleted,
    done: mergeStamps(local.done, remote.done),
    notified: mergeStamps(local.notified, remote.notified),
    history: [...hist.values()].sort((x, y) => x.d.localeCompare(y.d)),
    lastBackup: [local.lastBackup, remote.lastBackup].filter(Boolean).sort().pop() || null,
    settings: { ...(newer === local ? remote : local).settings, ...newer.settings },
  };
}
