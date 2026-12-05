// Pure portfolio maths, dates and reminders. No DOM, so it runs in Node tests too.
// Dates are 'YYYY-MM-DD' strings throughout; arithmetic happens in UTC so time zones never shift a day.

const DAY = 86400000;
export const toD = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
export const iso = (d) => d.toISOString().slice(0, 10);
export const todayISO = (now = new Date()) =>
  `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
export const days = (a, b) => Math.round((toD(b) - toD(a)) / DAY); // b - a
export const addDays = (s, n) => iso(new Date(toD(s).getTime() + n * DAY));
export function addMonths(s, n) {
  const d = toD(s);
  const day = d.getUTCDate();
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  t.setUTCDate(Math.min(day, last));
  return iso(t);
}
export const addYears = (s, n) => addMonths(s, 12 * n);
const years = (a, b) => Math.max(0, days(a, b)) / 365;
const num = (v) => (v === '' || v == null || Number.isNaN(+v) ? 0 : +v);
const validDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);

/* ---------- per-instrument maths (Indian conventions) ---------- */

/** Bank FD. Cumulative FDs compound quarterly; under 6 months banks pay simple interest. Payout FDs stay at principal. */
/**
 * The way Indian banks grow a deposit: interest is added to the balance every `months` counted from the start date,
 * and the days since the last addition earn simple interest (actual/365). Matches bank calculators to the rupee.
 */
export function bankGrowth(P, r, start, at, months, method = 'rate') {
  let k = 0;
  while (addMonths(start, (k + 1) * months) <= at && k < 2000) k++;
  const lastStep = addMonths(start, k * months);
  if (method === 'days') {
    // Each period earns interest for its actual days, each day counted against its own year (366 in a leap year).
    // This is how HDFC Bank computes deposits.
    let bal = P;
    for (let i = 0; i < k; i++) bal *= 1 + r * yearFraction(addMonths(start, i * months), addMonths(start, (i + 1) * months));
    return bal * (1 + r * yearFraction(lastStep, at));
  }
  return P * Math.pow(1 + (r * months) / 12, k) * (1 + (r * Math.max(0, days(lastStep, at))) / 365);
}

/** Years between two dates, actual/actual: days in a leap year count as 1/366. */
export function yearFraction(a, b) {
  let f = 0;
  for (let d = a; d < b;) {
    const y = +d.slice(0, 4), next = `${y + 1}-01-01`, e = b < next ? b : next;
    f += days(d, e) / ((y % 4 === 0 && y % 100 !== 0) || y % 400 === 0 ? 366 : 365);
    d = e;
  }
  return f;
}

/** How a bank works out quarterly FD interest: HDFC charges actual days; most others take the rate ÷ 4. */
export const fdMethod = (h) => h.method || (/hdfc/i.test(h.institution || '') ? 'days' : 'rate');

export function fd(h, asOf) {
  const P = num(h.principal), r = num(h.rate) / 100;
  const start = h.startDate, end = h.maturityDate;
  if (!P || !validDate(start) || !validDate(end)) return { value: P, invested: P };
  const short = days(start, end) < 182; // under 6 months banks pay simple interest
  const grow = (at) => (h.payout && h.payout !== 'cumulative') ? P
    : short ? P * (1 + (r * Math.max(0, days(start, at))) / 365) : bankGrowth(P, r, start, at, 3, fdMethod(h));
  const at = asOf < end ? asOf : end;
  const out = { value: grow(at), invested: P, maturityDate: end, maturityValue: grow(end), matured: asOf >= end };
  if (h.payout && h.payout !== 'cumulative') {
    // Interest goes to your account instead of growing the FD. Quarterly payout = rate / 4. Monthly payout is
    // discounted so three of them compounded equal one quarter's interest: P x ((1 + r/4)^(1/3) - 1).
    // Each payout is rounded to the rupee, as banks credit it.
    const months = h.payout === 'monthly' ? 1 : 3;
    const each = Math.round(months === 1 ? P * (Math.pow(1 + r / 4, 1 / 3) - 1) : (P * r) / 4);
    const paid = (to) => { let k = 0; while (addMonths(start, (k + 1) * months) <= to && k < 1000) k++; return k; };
    out.payoutEach = each;
    out.payoutEvery = months === 1 ? 'month' : 'quarter';
    out.paidSoFar = paid(at) * each;
    const full = paid(end);
    out.payoutTotal = full * each + (P * r * Math.max(0, days(addMonths(start, full * months), end))) / 365;
  }
  return out;
}

/** Recurring deposit: monthly instalments, each compounded quarterly until maturity (standard bank formula). */
export function rd(h, asOf) {
  const R = num(h.installment), r = num(h.rate) / 100, N = Math.round(num(h.months));
  if (!R || !N || !validDate(h.startDate)) return { value: 0, invested: 0 };
  const end = addMonths(h.startDate, N);
  const at = asOf < end ? asOf : end;
  let paid = 0, value = 0;
  for (let i = 0; i < N; i++) {
    const due = addMonths(h.startDate, i);
    if (due > at) break;
    paid++;
    value += R * Math.pow(1 + r / 4, 4 * years(due, at));
  }
  let maturityValue = 0;
  for (let m = 1; m <= N; m++) maturityValue += R * Math.pow(1 + r / 4, m / 3);
  return { value, invested: R * paid, maturityDate: end, maturityValue, matured: asOf >= end, paid, total: N };
}

/** NSC VIII: 5 years, compounded yearly, paid at maturity. */
export function nsc(h, asOf) {
  const P = num(h.amount), r = num(h.rate) / 100;
  if (!P || !validDate(h.purchaseDate)) return { value: P, invested: P };
  const end = addYears(h.purchaseDate, 5);
  const at = asOf < end ? asOf : end;
  return { value: bankGrowth(P, r, h.purchaseDate, at, 12), invested: P, maturityDate: end, maturityValue: bankGrowth(P, r, h.purchaseDate, end, 12), matured: asOf >= end };
}

/** PPF matures 15 full financial years after the end of the FY in which it was opened. */
export function ppfMaturity(openDate) {
  if (!validDate(openDate)) return null;
  const [y, m] = openDate.split('-').map(Number);
  const fyEnd = m >= 4 ? y + 1 : y;
  return `${fyEnd + 15}-04-01`;
}
/**
 * Dates of a monthly debit on `day` (1–31) after `after` and up to `to`, stopping before `end`.
 * In shorter months a 29th–31st falls on the last day (e.g. 28 Feb), as banks and AMCs do.
 */
export function siDates(day, after, to, end) {
  const out = [];
  day = Math.min(31, Math.round(+day));
  if (!(day >= 1) || !validDate(after) || !validDate(to)) return out;
  let [y, m] = after.split('-').map(Number);
  for (let i = 0; i < 600; i++) {
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const d = `${y}-${String(m).padStart(2, '0')}-${String(Math.min(day, last)).padStart(2, '0')}`;
    if (d > to || (end && d >= end)) break;
    if (d > after) out.push(d);
    m++; if (m === 13) { m = 1; y++; }
  }
  return out;
}

export function ppf(h, asOf) {
  const bal = num(h.balance);
  const maturityDate = ppfMaturity(h.openDate);
  const out = { value: bal, invested: num(h.invested) || bal, maturityDate, matured: maturityDate ? asOf >= maturityDate : false };
  const si = num(h.siAmount);
  if (si > 0 && validDate(h.asOf)) {
    // standing-instruction deposits made since the balance you entered
    const n = siDates(h.siDay, h.asOf, asOf, maturityDate).length;
    out.siSince = n * si;
    out.value += out.siSince;
    out.invested += out.siSince;
  }
  return out;
}

/** Sovereign Gold Bond: value = grams x today's gold price; 2.5% a year on the issue price, paid half-yearly; 8-year term, exit allowed from year 5. */
export function sgb(h, asOf, ctx = {}) {
  const g = num(h.grams), issue = num(h.issuePrice);
  const price = num(ctx.goldPrice) || issue;
  const out = { value: g * price, invested: g * issue, priced: !!num(ctx.goldPrice) };
  if (validDate(h.issueDate)) {
    out.maturityDate = addYears(h.issueDate, 8);
    out.exitFrom = addYears(h.issueDate, 5);
    out.coupon = (g * issue * num(h.couponRate || 2.5)) / 200;
    out.matured = asOf >= out.maturityDate;
  }
  return out;
}

/** Last interest-credit date strictly before `d`: month ends (monthly) or quarter ends Mar/Jun/Sep/Dec (quarterly). */
export function lastCredit(d, monthly) {
  let [y, m] = d.split('-').map(Number);
  for (let i = 0; i < 24; i++) {
    const end = iso(new Date(Date.UTC(y, m, 0))); // last day of month m
    if (end < d && (monthly || m % 3 === 0)) return end;
    m--; if (m === 0) { m = 12; y--; }
  }
  return d;
}

/**
 * Savings account. Interest is worked out daily and credited quarterly (most banks) or monthly, so the balance you typed
 * doesn't include interest earned since the last credit. Estimated here on that balance and added to the value.
 */
export function savings(h, asOf) {
  const bal = num(h.balance), r = num(h.rate) / 100;
  if (!r || !validDate(h.asOf)) return { value: bal, invested: bal };
  const from = lastCredit(h.asOf, h.credit === 'monthly');
  const accrued = asOf > from ? (bal * r * days(from, asOf)) / 365 : 0;
  return { value: bal + accrued, invested: bal, accrued, accruedFrom: from, yearly: bal * r };
}

/** EPF: balance, plus each monthly contribution credited after the balance date (interest is credited yearly). */
export function epf(h, asOf) {
  const bal = num(h.balance);
  const out = { value: bal, invested: bal };
  const m = num(h.monthly);
  if (m > 0 && asOf && validDate(h.asOf)) {
    out.contribSince = siDates(+h.creditDay || 15, h.asOf, asOf).length * m;
    out.value += out.contribSince;
    out.invested += out.contribSince;
  }
  return out;
}

export function mf(h, asOf) {
  const units = num(h.units), nav = num(h.nav);
  const out = { value: units * nav, invested: num(h.invested) || units * nav };
  const sip = num(h.sipAmount);
  if (sip > 0 && asOf && validDate(h.asOf)) {
    // SIP instalments since units and NAV were last updated: counted at cost until you update them
    out.sipSince = siDates(h.sipDay, h.asOf, asOf).length * sip;
    out.value += out.sipSince;
    out.invested += out.sipSince;
  }
  return out;
}

export function valueOf(h, asOf, ctx) {
  switch (h.type) {
    case 'fd': return fd(h, asOf);
    case 'rd': return rd(h, asOf);
    case 'nsc': return nsc(h, asOf);
    case 'ppf': return ppf(h, asOf);
    case 'sgb': return sgb(h, asOf, ctx);
    case 'mf': return mf(h, asOf);
    case 'bank': return savings(h, asOf);
    case 'epf': return epf(h, asOf);
    default: return { value: num(h.value), invested: num(h.invested) || num(h.value) };
  }
}

export function summarize(holdings, asOf, ctx) {
  const rows = holdings.map((h) => ({ h, ...valueOf(h, asOf, ctx) }));
  const total = rows.reduce((s, r) => s + r.value, 0);
  const invested = rows.reduce((s, r) => s + r.invested, 0);
  const group = (keyFn) => {
    const m = new Map();
    for (const r of rows) {
      const k = keyFn(r.h) || '—';
      const g = m.get(k) || { key: k, value: 0, count: 0 };
      g.value += r.value; g.count++;
      m.set(k, g);
    }
    return [...m.values()].sort((a, b) => b.value - a.value);
  };
  return {
    rows, total, invested, gain: total - invested,
    byType: group((h) => h.type),
    byInstitution: group((h) => (h.institution || '').trim()),
    byOwner: group((h) => (h.owner || '').trim() || 'Self'),
  };
}

/* ---------- reminders ---------- */

// lead = days ahead a reminder counts as "due" (shown at top, badged and notified)
const LEAD = { maturity: 14, deposit: 21, installment: 2, sip: 2, si: 2, coupon: 3, exit: 30, stale: 0, backup: 0, custom: 1 };
const STALE_DAYS = { bank: 45, mf: 45, epf: 400, ppf: 400, other: 120 };

function monthlyDates(anchor, from, to, endBefore) {
  const out = [];
  if (!validDate(anchor)) return out;
  let i = Math.max(0, Math.floor(days(anchor, from) / 31) - 1);
  for (let guard = 0; guard < 600; guard++, i++) {
    const d = addMonths(anchor, i);
    if (d > to || (endBefore && d >= endBefore)) break;
    if (d >= from) out.push(d);
  }
  return out;
}

/**
 * Every reminder that falls in [from, to]. Each has a stable key per occurrence so "done" can be remembered.
 * data: { holdings, reminders (custom), done: {key: date}, settings, lastBackup }
 */
export function reminders(data, today, { from = addDays(today, -60), to = addDays(today, 400) } = {}) {
  const out = [];
  const ctx = data.settings || {};
  const push = (r) => { if (r.date >= from && r.date <= to) out.push({ lead: LEAD[r.kind] ?? 1, ...r }); };
  const label = (h) => [h.institution, h.name].filter(Boolean).join(', ');

  for (const h of data.holdings || []) {
    const v = valueOf(h, today, ctx);
    const base = { holdingId: h.id, sub: label(h), owner: h.owner };
    const T = { fd: 'FD', rd: 'RD', nsc: 'NSC', ppf: 'PPF', sgb: 'Gold bond' }[h.type];
    if (v.maturityDate && ['fd', 'rd', 'nsc', 'ppf', 'sgb'].includes(h.type)) {
      push({ ...base, key: `${h.id}:mat:${v.maturityDate}`, kind: 'maturity', date: v.maturityDate,
        title: `${T} matures${h.type === 'fd' && h.autoRenew ? ' (auto-renews)' : ''}`, amount: v.maturityValue ?? v.value });
    }
    if (h.type === 'rd') {
      const end = v.maturityDate;
      for (const d of monthlyDates(h.startDate, today > from ? addDays(today, -40) : from, to, end)) {
        push({ ...base, key: `${h.id}:inst:${d}`, kind: 'installment', date: d, title: 'RD instalment', amount: +h.installment, auto: !!h.autoDebit });
      }
    }
    if (h.type === 'mf' && +h.sipAmount > 0 && +h.sipDay >= 1) {
      for (const d of siDates(h.sipDay, addDays(today, -41), to)) {
        push({ ...base, key: `${h.id}:sip:${d}`, kind: 'sip', date: d, title: 'SIP debit due', amount: +h.sipAmount, auto: true });
      }
    }
    if (h.type === 'ppf' && v.maturityDate) {
      const si = num(h.siAmount);
      for (const d of siDates(h.siDay, addDays(today, -41), to, v.maturityDate)) {
        push({ ...base, key: `${h.id}:si:${d}`, kind: 'si', date: d, title: 'PPF standing instruction, keep balance ready', amount: si, auto: true });
      }
      // the yearly minimum (₹500 by 31 March) is only a to-do when no standing instruction covers it
      if (si * 12 < 500 || +h.yearly > 0) {
        for (let y = +today.slice(0, 4) - 1; y <= +to.slice(0, 4); y++) {
          const d = `${y}-03-31`;
          if (d < v.maturityDate) push({ ...base, key: `${h.id}:ppfdep:${y}`, kind: 'deposit', date: d,
            title: si * 12 >= 500 ? 'PPF extra yearly deposit' : 'PPF yearly deposit (min ₹500; deposit by the 5th to earn that month’s interest)', amount: +h.yearly || 0 });
        }
      }
    }
    if (h.type === 'sgb' && validDate(h.issueDate)) {
      for (let k = 1; k <= 16; k++) {
        const d = addMonths(h.issueDate, 6 * k);
        push({ ...base, key: `${h.id}:cpn:${d}`, kind: 'coupon', date: d, title: k === 16 ? 'Gold bond final interest' : 'Gold bond interest credit', amount: v.coupon, info: true });
        if (k >= 10 && k < 16) push({ ...base, key: `${h.id}:exit:${d}`, kind: 'exit', date: d, title: 'Gold bond early-exit window (redeem on this interest date if you want out)', info: true });
      }
    }
    const stale = STALE_DAYS[h.type];
    const asOf = h.asOf || h.updatedAt?.slice(0, 10);
    if (stale && asOf && validDate(asOf)) {
      const d = addDays(asOf, stale);
      if (d <= addDays(today, 7)) push({ ...base, key: `${h.id}:stale:${asOf}`, kind: 'stale', date: d < from ? today : d,
        title: `Update ${h.type === 'mf' ? 'units & NAV' : 'balance'} (last set ${fmtDate(asOf)})` });
    }
  }

  for (const r of data.reminders || []) {
    if (!validDate(r.date)) continue;
    const step = { monthly: 1, quarterly: 3, halfyearly: 6, yearly: 12 }[r.repeat];
    if (!step) { push({ key: `c:${r.id}:${r.date}`, kind: 'custom', customId: r.id, date: r.date, title: r.title, sub: r.note, amount: +r.amount || 0, lead: r.lead ?? 1 }); continue; }
    for (let i = 0, guard = 0; guard < 400; i++, guard++) {
      const d = addMonths(r.date, step * i);
      if (d > to || (r.until && d > r.until)) break;
      push({ key: `c:${r.id}:${d}`, kind: 'custom', customId: r.id, date: d, title: r.title, sub: r.note, amount: +r.amount || 0, lead: r.lead ?? 1 });
    }
  }

  if ((data.holdings || []).length) {
    const last = data.lastBackup || data.createdAt?.slice(0, 10) || today;
    const d = addDays(last, 30);
    push({ key: `backup:${last}`, kind: 'backup', date: d < from ? today : d, title: 'Save an encrypted backup of your vault' });
  }

  const done = data.done || {};
  return out
    .map((r) => ({ ...r, done: !!done[r.key], inDays: days(today, r.date) }))
    .sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title));
}

/* ---------- cash-flow calendar ---------- */

/**
 * Every expected credit (+) and debit (−) between `from` and `to`, from your holdings and money reminders.
 * Each event: { date, amount, dir: 'in' | 'out', title, sub, holdingId, kind, est } — `est` marks estimates.
 */
export function cashflows(data, from, to) {
  const out = [];
  const ctx = data.settings || {};
  const add = (e) => { if (e.date >= from && e.date <= to && e.amount > 0) out.push(e); };
  const label = (h) => [h.institution, h.name].filter(Boolean).join(', ');
  for (const h of data.holdings || []) {
    const base = { holdingId: h.id, sub: label(h), owner: (h.owner || '').trim() || 'Self', type: h.type };
    if (h.type === 'fd' && validDate(h.startDate) && validDate(h.maturityDate)) {
      const v = fd(h, h.maturityDate);
      if (v.payoutEach) {
        const months = h.payout === 'monthly' ? 1 : 3;
        for (let k = 1; k < 1000; k++) {
          const d = addMonths(h.startDate, k * months);
          if (d > h.maturityDate || d > to) break;
          add({ ...base, kind: 'payout', date: d, amount: v.payoutEach, dir: 'in', title: 'FD interest payout' });
        }
      }
      add({ ...base, kind: 'maturity', date: h.maturityDate, amount: v.maturityValue, dir: 'in', title: h.autoRenew ? 'FD matures (auto-renews)' : 'FD matures' });
    }
    if (h.type === 'rd' && validDate(h.startDate) && +h.months > 0) {
      const v = rd(h, h.startDate);
      for (let i = 0; i < +h.months; i++) add({ ...base, kind: 'installment', date: addMonths(h.startDate, i), amount: num(h.installment), dir: 'out', title: 'RD instalment' });
      add({ ...base, kind: 'maturity', date: v.maturityDate, amount: v.maturityValue, dir: 'in', title: 'RD matures' });
    }
    if (h.type === 'mf' && num(h.sipAmount) > 0 && +h.sipDay >= 1) {
      for (const d of siDates(h.sipDay, addDays(from, -1), to)) add({ ...base, kind: 'sip', date: d, amount: num(h.sipAmount), dir: 'out', title: 'SIP debit' });
    }
    if (h.type === 'nsc' && validDate(h.purchaseDate)) {
      const v = nsc(h, h.purchaseDate);
      add({ ...base, kind: 'maturity', date: v.maturityDate, amount: v.maturityValue, dir: 'in', title: 'NSC matures' });
    }
    if (h.type === 'ppf' && validDate(h.openDate)) {
      const end = ppfMaturity(h.openDate);
      for (const d of siDates(h.siDay, addDays(from, -1), to, end)) add({ ...base, kind: 'si', date: d, amount: num(h.siAmount), dir: 'out', title: 'PPF standing instruction' });
      for (let y = +from.slice(0, 4); y <= +to.slice(0, 4); y++) {
        if (`${y}-03-31` < end) add({ ...base, kind: 'deposit', date: `${y}-03-31`, amount: num(h.yearly), dir: 'out', title: 'PPF extra yearly deposit (planned)', est: true });
      }
      add({ ...base, kind: 'maturity', date: end, amount: num(h.balance), dir: 'in', title: 'PPF matures (at today’s balance)', est: true });
    }
    if (h.type === 'sgb' && validDate(h.issueDate)) {
      const v = sgb(h, h.issueDate, ctx);
      for (let k = 1; k <= 16; k++) add({ ...base, kind: 'coupon', date: addMonths(h.issueDate, 6 * k), amount: v.coupon, dir: 'in', title: 'Gold bond interest' });
      add({ ...base, kind: 'maturity', date: v.maturityDate, amount: v.value, dir: 'in', title: 'Gold bond matures (at today’s gold price)', est: true });
    }
    if (h.type === 'bank' && num(h.rate) > 0 && num(h.balance) > 0) {
      const monthly = h.credit === 'monthly';
      for (let d = lastCredit(from, monthly), guard = 0; d <= to && guard < 400; guard++) {
        const next = nextCredit(d, monthly);
        if (next > to) break;
        add({ ...base, kind: 'interest', date: next, amount: (num(h.balance) * num(h.rate) / 100 * days(d, next)) / 365, dir: 'in', title: 'Savings interest credit', est: true });
        d = next;
      }
    }
  }
  for (const r of data.reminders || []) {
    if (!validDate(r.date) || !(+r.amount > 0) || !['in', 'out'].includes(r.flow)) continue;
    const step = { monthly: 1, quarterly: 3, halfyearly: 6, yearly: 12 }[r.repeat];
    for (let i = 0; i < 400; i++) {
      const d = step ? addMonths(r.date, step * i) : r.date;
      if (d > to || (r.until && d > r.until)) break;
      add({ kind: 'custom', customId: r.id, date: d, amount: +r.amount, dir: r.flow, title: r.title, sub: r.note || '' });
      if (!step) break;
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || (a.dir === b.dir ? b.amount - a.amount : a.dir === 'in' ? -1 : 1));
}

/** The credit date after `d`: next month end (monthly) or next quarter end (quarterly). */
function nextCredit(d, monthly) {
  let [y, m] = d.split('-').map(Number);
  for (let i = 0; i < 24; i++) {
    const end = iso(new Date(Date.UTC(y, m, 0)));
    if (end > d && (monthly || m % 3 === 0)) return end;
    m++; if (m === 13) { m = 1; y++; }
  }
  return d;
}

/** Totals for a list of cash-flow events. */
export function flowTotals(list) {
  const inn = list.filter((e) => e.dir === 'in').reduce((s, e) => s + e.amount, 0);
  const outt = list.filter((e) => e.dir === 'out').reduce((s, e) => s + e.amount, 0);
  return { in: inn, out: outt, net: inn - outt };
}

/** Split into the lists the Reminders screen shows. Past info-only items (coupons) drop off by themselves. */
export function bucket(list, today) {
  const open = list.filter((r) => !r.done);
  return {
    overdue: open.filter((r) => r.date < today && !r.info && !(r.auto && r.inDays < -3)),
    due: open.filter((r) => r.date >= today && r.inDays <= r.lead),
    soon: open.filter((r) => r.inDays > r.lead && r.inDays <= 60),
    later: open.filter((r) => r.inDays > 60),
  };
}

/* ---------- calendar export ---------- */

const icsEsc = (s) => String(s).replace(/[\\;,]/g, (c) => '\\' + c).replace(/\n/g, '\\n');
const fold = (line) => line.length <= 74 ? line : line.match(/.{1,74}/g).join('\r\n ');

/** All-day events with an alarm the day before. `privateTitles` keeps details out of the calendar provider. */
export function toICS(list, { privateTitles = true, fmt = (n) => String(Math.round(n)), stamp = new Date() } = {}) {
  const dt = stamp.toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Tijori//Reminders//EN', 'CALSCALE:GREGORIAN', 'X-WR-CALNAME:Tijori'];
  for (const r of list) {
    const d = r.date.replace(/-/g, '');
    const next = addDays(r.date, 1).replace(/-/g, '');
    const title = privateTitles ? 'Tijori: money reminder' : `${r.title}${r.amount ? ', ₹' + fmt(r.amount) : ''}`;
    lines.push('BEGIN:VEVENT', `UID:${r.key.replace(/[^\w:.-]/g, '')}@tijori.local`, `DTSTAMP:${dt}`,
      `DTSTART;VALUE=DATE:${d}`, `DTEND;VALUE=DATE:${next}`, fold(`SUMMARY:${icsEsc(title)}`));
    if (!privateTitles && r.sub) lines.push(fold(`DESCRIPTION:${icsEsc(r.sub)}`));
    lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsEsc(title)}`, 'TRIGGER:-PT15H', 'END:VALARM', 'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.join('\r\n') + '\r\n';
}

/* ---------- formatting ---------- */

const inr = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
export const fmtINR = (n) => '₹' + inr.format(Math.round(n || 0));
export function fmtShort(n) {
  const a = Math.abs(n || 0), s = n < 0 ? '−' : '';
  if (a >= 1e7) return `${s}₹${(a / 1e7).toFixed(a >= 1e9 ? 0 : 2)}Cr`;
  if (a >= 1e5) return `${s}₹${(a / 1e5).toFixed(a >= 1e7 ? 1 : 2)}L`;
  if (a >= 1e3) return `${s}₹${(a / 1e3).toFixed(1)}K`;
  return `${s}₹${Math.round(a)}`;
}
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const fmtDate = (s) => (validDate(s) ? `${+s.slice(8)} ${MON[+s.slice(5, 7) - 1]} ${s.slice(0, 4)}` : '');
export const monShort = (s) => MON[+s.slice(5, 7) - 1];
export function fmtIn(n) {
  if (n === 0) return 'today';
  if (n === 1) return 'tomorrow';
  if (n === -1) return 'yesterday';
  const a = Math.abs(n);
  const t = a < 60 ? `${a} days` : a < 730 ? `${Math.round(a / 30.4)} months` : `${(a / 365).toFixed(1)} years`;
  return n > 0 ? `in ${t}` : `${t} ago`;
}
