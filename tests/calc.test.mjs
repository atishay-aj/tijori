import test from 'node:test';
import assert from 'node:assert/strict';
import * as K from '../js/calc.js';

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ''} expected ${b}±${tol}, got ${a}`);

test('date helpers', () => {
  assert.equal(K.addMonths('2026-01-31', 1), '2026-02-28');
  assert.equal(K.addMonths('2028-01-31', 1), '2028-02-29');
  assert.equal(K.addMonths('2026-11-15', 3), '2027-02-15');
  assert.equal(K.addYears('2024-02-29', 1), '2025-02-28');
  assert.equal(K.days('2026-12-01', '2026-12-31'), 30);
  assert.equal(K.addDays('2026-12-31', 1), '2027-01-01');
});

test('FD: bank method (quarters from the start date, simple interest for the days since)', () => {
  const fd = { principal: 100000, rate: 7.1, startDate: '2026-03-10', maturityDate: '2027-03-10', payout: 'cumulative' };
  near(K.fd(fd, '2026-08-25').value - 100000, 3279.6, 0.01, '2 quarters + 76 days');
  near(K.fd(fd, '2026-09-01').value - 100000, 3418.18, 0.01, '2 quarters + 83 days');
  near(K.fd(fd, '2026-09-01').maturityValue, 107291.28, 0.01, 'maturity value');
  const fd1y = { principal: 100000, rate: 7, startDate: '2025-01-01', maturityDate: '2026-01-01', payout: 'cumulative' };
  near(K.fd(fd1y, '2026-06-01').maturityValue, 107186, 1, '1y @7%');
  near(K.fd(fd1y, '2026-06-01').value, 107186, 1, 'value capped at maturity');
  assert.equal(K.fd(fd1y, '2026-06-01').matured, true);
  near(K.fd(fd1y, '2025-01-01').value, 100000, 0.01);
  const short = { ...fd1y, maturityDate: '2025-04-02' };
  near(K.fd(short, '2025-06-01').maturityValue, 100000 * (1 + 0.07 * 91 / 365), 0.01, 'simple interest under 6 months');
  assert.equal(K.fd({ ...fd1y, payout: 'quarterly' }, '2025-07-01').value, 100000);
  const odd = { principal: 200000, rate: 7.75, startDate: '2026-01-15', maturityDate: '2027-04-04', payout: 'cumulative' };
  near(K.fd(odd, '2028-01-01').maturityValue, 200000 * Math.pow(1 + 0.0775 / 4, 4) * (1 + 0.0775 * 79 / 365), 0.01, '444-day FD: 4 quarters + 79 days');
});

test('savings interest: estimated since the last quarter-end (or month-end) credit', () => {
  assert.equal(K.lastCredit('2026-12-05', false), '2026-09-30');
  assert.equal(K.lastCredit('2026-10-01', false), '2026-09-30');
  assert.equal(K.lastCredit('2026-09-30', false), '2026-06-30');
  assert.equal(K.lastCredit('2026-12-05', true), '2026-11-30');
  assert.equal(K.lastCredit('2027-01-10', false), '2026-12-31');
  const acc = { type: 'bank', balance: 100000, rate: 3, asOf: '2026-12-02', credit: 'quarterly' };
  const v = K.savings(acc, '2026-12-05');
  near(v.accrued, 100000 * 0.03 * 66 / 365, 0.01, '30 Sep to 5 Dec');
  near(v.value, 100000 + v.accrued, 0.001);
  assert.equal(v.invested, 100000);
  assert.equal(K.savings({ ...acc, rate: '' }, '2026-12-05').value, 100000, 'no rate: just the balance');
  near(K.savings({ ...acc, credit: 'monthly' }, '2026-12-05').accrued, 100000 * 0.03 * 5 / 365, 0.01, 'monthly credit: since 30 Nov');
});

test('RD: matches bank calculators', () => {
  const rd = { installment: 1000, rate: 7, startDate: '2025-01-10', months: 12 };
  near(K.rd(rd, '2025-01-10').maturityValue, 12464, 15, '1000 x 12 @7%');
  const mid = K.rd(rd, '2025-04-10');
  assert.equal(mid.paid, 4);
  assert.equal(mid.invested, 4000);
  assert.equal(mid.maturityDate, '2026-01-10');
});

test('NSC: 5 years, yearly compounding', () => {
  const v = K.nsc({ amount: 1000, purchaseDate: '2024-04-01', rate: 7.7 }, '2026-01-01');
  near(v.maturityValue, 1449, 1);
  near(v.value, 1000 * 1.077 * (1 + 0.077 * 275 / 365), 0.01, '1 full year + 275 days simple');
  assert.equal(v.maturityDate, '2029-04-01');
});

test('PPF maturity: 15 full financial years after the opening FY', () => {
  assert.equal(K.ppfMaturity('2016-07-14'), '2032-04-01');
  assert.equal(K.ppfMaturity('2016-02-10'), '2031-04-01');
  assert.equal(K.ppfMaturity('2016-04-01'), '2032-04-01');
});

test('SGB: valued at gold price, half-yearly coupon on issue price, 8-year term', () => {
  const h = { grams: 10, issuePrice: 5000, issueDate: '2021-01-19' };
  const v = K.sgb(h, '2026-12-05', { goldPrice: 9000 });
  assert.equal(v.value, 90000);
  assert.equal(v.invested, 50000);
  assert.equal(v.coupon, 625);
  assert.equal(v.maturityDate, '2029-01-19');
  assert.equal(v.exitFrom, '2026-01-19');
  assert.equal(K.sgb(h, '2026-12-05', {}).value, 50000, 'falls back to issue price');
});

test('summarize groups by type, institution and owner', () => {
  const s = K.summarize([
    { type: 'bank', institution: 'SBI', balance: 1000 },
    { type: 'bank', institution: 'HDFC Bank', balance: 500, owner: 'Spouse' },
    { type: 'mf', institution: 'SBI', units: 10, nav: 20, invested: 150 },
  ], '2026-12-05', {});
  assert.equal(s.total, 1700);
  assert.equal(s.invested, 1650);
  assert.deepEqual(s.byType.map((g) => [g.key, g.value]), [['bank', 1500], ['mf', 200]]);
  assert.deepEqual(s.byInstitution.map((g) => [g.key, g.value]), [['SBI', 1200], ['HDFC Bank', 500]]);
  assert.deepEqual(s.byOwner.map((g) => g.key).sort(), ['Self', 'Spouse']);
});

test('reminders: maturities, RD instalments, PPF deposit, stale balances, custom repeats, done', () => {
  const today = '2026-12-05';
  const data = {
    createdAt: '2026-12-01T00:00:00Z',
    holdings: [
      { id: 'f1', type: 'fd', institution: 'SBI', principal: 100000, rate: 7, startDate: '2025-12-20', maturityDate: '2026-12-15', payout: 'cumulative' },
      { id: 'r1', type: 'rd', institution: 'ICICI', installment: 5000, rate: 7, startDate: '2026-06-10', months: 12 },
      { id: 'p1', type: 'ppf', institution: 'SBI', openDate: '2016-07-14', balance: 1 },
      { id: 'b1', type: 'bank', institution: 'HDFC', balance: 1, asOf: '2026-09-01' },
    ],
    reminders: [{ id: 'c1', title: 'Insurance premium', date: '2026-01-15', repeat: 'yearly' }],
    done: { 'r1:inst:2026-12-10': '2026-12-05' },
  };
  const list = K.reminders(data, today);
  const byKey = Object.fromEntries(list.map((r) => [r.key, r]));
  assert.ok(byKey['f1:mat:2026-12-15'], 'FD maturity');
  assert.equal(byKey['f1:mat:2026-12-15'].inDays, 10);
  assert.ok(byKey['r1:inst:2027-01-10'], 'next RD instalment');
  assert.equal(byKey['r1:inst:2026-12-10'].done, true, 'done is remembered');
  assert.ok(byKey['p1:ppfdep:2027'], 'PPF yearly deposit');
  assert.ok(list.some((r) => r.kind === 'stale' && r.holdingId === 'b1'), 'stale bank balance');
  assert.ok(byKey['c:c1:2027-01-15'], 'yearly custom reminder rolls forward');
  const b = K.bucket(list, today);
  assert.ok(b.due.some((r) => r.key === 'f1:mat:2026-12-15'), 'FD within 14-day lead is due');
  assert.ok(!b.due.concat(b.soon).some((r) => r.done));
});

test('ICS export: private titles hide details, valid structure', () => {
  const list = [{ key: 'f1:mat:2026-12-20', date: '2026-12-20', title: 'FD matures', sub: 'SBI', amount: 107186 }];
  const priv = K.toICS(list, { privateTitles: true, stamp: new Date('2026-12-05T00:00:00Z') });
  assert.ok(priv.startsWith('BEGIN:VCALENDAR\r\n') && priv.trim().endsWith('END:VCALENDAR'));
  assert.ok(priv.includes('DTSTART;VALUE=DATE:20261220') && priv.includes('DTEND;VALUE=DATE:20261221'));
  assert.ok(!priv.includes('SBI') && !priv.includes('107'));
  const open = K.toICS(list, { privateTitles: false });
  assert.ok(open.includes('FD matures') && open.includes('SBI'));
});

test('INR formatting', () => {
  assert.equal(K.fmtINR(4872350), '₹48,72,350');
  assert.equal(K.fmtShort(4872350), '₹48.72L');
  assert.equal(K.fmtShort(12500000), '₹1.25Cr');
  assert.equal(K.fmtDate('2026-12-05'), '5 Dec 2026');
});

test('payout FD: valued at the deposit; monthly payout is the bank-discounted rate', () => {
  const m = K.fd({ principal: 120000, rate: 6, startDate: '2026-01-01', maturityDate: '2027-01-01', payout: 'monthly' }, '2026-07-02');
  assert.equal(m.value, 120000);
  assert.equal(m.maturityValue, 120000);
  assert.equal(m.payoutEach, Math.round(120000 * (Math.pow(1.015, 1 / 3) - 1)), 'P x ((1 + r/4)^(1/3) - 1)');
  assert.equal(m.payoutEach, 597, 'not the simple 600');
  assert.equal(m.paidSoFar, 6 * 597, 'six monthly payouts by 2 Jul');
  assert.equal(m.payoutTotal, 12 * 597);
  const q = K.fd({ principal: 120000, rate: 6, startDate: '2026-01-01', maturityDate: '2027-01-01', payout: 'quarterly' }, '2026-07-02');
  assert.equal(q.payoutEach, 1800);
  assert.equal(q.paidSoFar, 3600);
});

test('cash-flow calendar: payouts, instalments, SIPs, maturities, savings interest, money reminders', () => {
  const data = {
    settings: {},
    holdings: [
      { id: 'p', type: 'fd', institution: 'Bank A', principal: 120000, rate: 6, startDate: '2026-01-02', maturityDate: '2027-01-02', payout: 'monthly' },
      { id: 'c', type: 'fd', institution: 'Bank A', principal: 100000, rate: 7.1, startDate: '2026-03-10', maturityDate: '2026-09-10', payout: 'cumulative' },
      { id: 'r', type: 'rd', institution: 'Bank B', installment: 5000, rate: 7, startDate: '2026-01-15', months: 12 },
      { id: 'm', type: 'mf', name: 'Index fund', units: 1, nav: 1, sipAmount: 3000, sipDay: 7 },
      { id: 's', type: 'bank', institution: 'Bank C', balance: 100000, rate: 3, asOf: '2026-08-01', credit: 'quarterly' },
    ],
    reminders: [
      { id: 'x', title: 'Insurance premium', date: '2026-09-20', repeat: 'yearly', amount: 24000, flow: 'out' },
      { id: 'y', title: 'Rent received', date: '2026-01-05', repeat: 'monthly', amount: 15000, flow: 'in' },
      { id: 'z', title: 'No money attached', date: '2026-09-21', repeat: 'none' },
    ],
  };
  const sep = K.cashflows(data, '2026-09-01', '2026-09-30');
  const by = (kind) => sep.filter((e) => e.kind === kind);
  assert.deepEqual(by('payout').map((e) => [e.date, e.amount, e.dir]), [['2026-09-02', 597, 'in']], 'monthly FD payout on the 2nd');
  assert.deepEqual(by('installment').map((e) => [e.date, e.amount, e.dir]), [['2026-09-15', 5000, 'out']]);
  assert.deepEqual(by('sip').map((e) => [e.date, e.dir]), [['2026-09-07', 'out']]);
  const mat = by('maturity');
  assert.equal(mat.length, 1);
  assert.equal(mat[0].date, '2026-09-10');
  near(mat[0].amount, K.fd(data.holdings[1], '2026-09-10').maturityValue, 0.001);
  const int = by('interest');
  assert.equal(int.length, 1);
  assert.equal(int[0].date, '2026-09-30');
  near(int[0].amount, 100000 * 0.03 * 92 / 365, 0.01, 'interest for Jul–Sep');
  assert.ok(int[0].est);
  assert.deepEqual(sep.filter((e) => e.kind === 'custom').map((e) => [e.title, e.dir]), [['Rent received', 'in'], ['Insurance premium', 'out']]);
  assert.ok(!sep.some((e) => e.title === 'No money attached'), 'reminders without money stay off the calendar');
  const t = K.flowTotals(sep);
  near(t.in, 597 + mat[0].amount + int[0].amount + 15000, 0.01);
  near(t.out, 5000 + 3000 + 24000, 0.01);
  near(t.net, t.in - t.out, 0.001);
  const year = K.cashflows(data, '2026-01-01', '2026-12-31');
  assert.equal(year.filter((e) => e.kind === 'payout').length, 11, 'first payout a month after the start: Feb..Dec');
  assert.equal(year.filter((e) => e.kind === 'installment').length, 12);
  assert.equal(year.filter((e) => e.kind === 'interest').length, 4, 'savings interest at all four quarter ends');
});

test('PPF standing instruction: deposits since the balance date, calendar debits, reminders', () => {
  const h = { id: 'p', type: 'ppf', institution: 'Bank D', openDate: '2018-05-10', balance: 200000, invested: 150000, asOf: '2026-09-20', siAmount: 2500, siDay: 3 };
  const v = K.ppf(h, '2026-12-05');
  assert.equal(v.siSince, 3 * 2500, '3 Oct, 3 Nov, 3 Dec');
  assert.equal(v.value, 207500);
  assert.equal(v.invested, 157500);
  assert.equal(K.ppf({ ...h, siAmount: '' }, '2026-12-05').value, 200000, 'no instruction: just the balance');
  assert.deepEqual(K.siDates(3, '2026-09-20', '2026-12-05', '2034-04-01'), ['2026-10-03', '2026-11-03', '2026-12-03']);
  assert.deepEqual(K.siDates(3, '2033-12-01', '2034-06-30', '2034-04-01'), ['2033-12-03', '2034-01-03', '2034-02-03', '2034-03-03'], 'stops at maturity');

  const dec = K.cashflows({ holdings: [h], reminders: [] }, '2026-12-01', '2026-12-31');
  assert.deepEqual(dec.map((e) => [e.date, e.amount, e.dir, e.kind]), [['2026-12-03', 2500, 'out', 'si']]);

  const rem = K.reminders({ holdings: [h], createdAt: '2026-12-01T00:00:00Z' }, '2026-12-05');
  assert.ok(rem.some((r) => r.kind === 'si' && r.date === '2027-01-03' && r.auto), 'upcoming instruction reminder');
  assert.ok(!rem.some((r) => r.kind === 'deposit'), 'no "minimum ₹500 by 31 March" to-do when the instruction covers it');
  const noSi = K.reminders({ holdings: [{ ...h, siAmount: '' }], createdAt: '2026-12-01T00:00:00Z' }, '2026-12-05');
  assert.ok(noSi.some((r) => r.kind === 'deposit'), 'without an instruction the yearly minimum reminder stays');
});

test('monthly debits on the 29th–31st fall on the last day of shorter months', () => {
  assert.deepEqual(K.siDates(30, '2027-01-15', '2027-04-30'), ['2027-01-30', '2027-02-28', '2027-03-30', '2027-04-30']);
  assert.deepEqual(K.siDates(31, '2028-01-31', '2028-04-30'), ['2028-02-29', '2028-03-31', '2028-04-30'], 'leap February; strictly after the start');
  assert.deepEqual(K.siDates(29, '2026-12-01', '2026-12-31'), ['2026-12-29']);
});

test('SIP: calendar debit on the SIP day, and instalments since the last update counted at cost', () => {
  const h = { id: 'm', type: 'mf', name: 'Fund X', units: 100, nav: 50, invested: 4800, asOf: '2026-10-05', sipAmount: 1500, sipDay: 29 };
  const v = K.mf(h, '2026-12-05');
  assert.equal(v.sipSince, 2 * 1500, '29 Oct and 29 Nov');
  assert.equal(v.value, 5000 + 3000);
  assert.equal(v.invested, 4800 + 3000);
  assert.equal(K.valueOf(h, '2026-12-05', {}).value, 8000, 'valueOf passes the date through');
  assert.equal(K.mf({ ...h, sipAmount: '' }, '2026-12-05').value, 5000);
  const feb = K.cashflows({ holdings: [h], reminders: [] }, '2027-02-01', '2027-02-28');
  assert.deepEqual(feb.map((e) => [e.date, e.amount, e.dir]), [['2027-02-28', 1500, 'out']]);
  const rem = K.reminders({ holdings: [h], createdAt: '2026-12-01T00:00:00Z' }, '2026-12-05');
  assert.ok(rem.some((r) => r.kind === 'sip' && r.date === '2026-12-29'));
});

test('EPF: monthly contributions credited after the balance date are added', () => {
  const h = { type: 'epf', institution: 'EPFO', balance: 400000, monthly: 9000, creditDay: 15, asOf: '2026-09-01' };
  const v = K.epf(h, '2026-12-05');
  assert.equal(v.contribSince, 3 * 9000, '15 Sep, 15 Oct, 15 Nov');
  assert.equal(v.value, 427000);
  assert.equal(K.valueOf(h, '2026-12-05', {}).value, 427000);
  assert.equal(K.epf({ ...h, creditDay: '' }, '2026-12-05').contribSince, 27000, 'defaults to the 15th');
  assert.equal(K.epf({ ...h, monthly: '' }, '2026-12-05').value, 400000);
});

test('FD interest method: actual days each quarter with leap years (HDFC) vs rate ÷ 4 (others)', () => {
  assert.equal(K.yearFraction('2027-01-01', '2028-01-01'), 1);
  assert.equal(K.yearFraction('2028-01-01', '2029-01-01'), 1, 'a leap year is still one year');
  near(K.yearFraction('2027-12-01', '2028-02-01'), 31 / 365 + 31 / 366, 1e-12);
  const fd = { principal: 40000, rate: 7, startDate: '2027-01-10', maturityDate: '2028-07-25', payout: 'cumulative' };
  near(K.fd({ ...fd, institution: 'HDFC Bank' }, '2027-11-01').value, 42308.7648, 0.001, 'HDFC picked automatically');
  near(K.fd({ ...fd, institution: 'HDFC Bank' }, '2029-01-01').maturityValue, 44506.8616, 0.001, 'spans the 2028 leap year');
  near(K.fd({ ...fd, institution: 'Bank A', method: 'days' }, '2029-01-01').maturityValue, 44506.8616, 0.001, 'chosen by hand');
  const rate = K.fd({ ...fd, institution: 'Bank A' }, '2029-01-01').maturityValue;
  near(rate, 40000 * Math.pow(1 + 0.07 / 4, 6) * (1 + 0.07 * 15 / 365), 0.001, 'others: rate ÷ 4, then simple days');
  near(K.fd({ ...fd, institution: 'HDFC Bank', method: 'rate' }, '2029-01-01').maturityValue, rate, 0.001, 'a manual choice wins');
});
