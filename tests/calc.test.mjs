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

test('FD: quarterly compounding, simple interest under 6 months, payout FDs stay at principal', () => {
  const fd = { principal: 100000, rate: 7, startDate: '2025-01-01', maturityDate: '2026-01-01', payout: 'cumulative' };
  near(K.fd(fd, '2026-06-01').maturityValue, 107186, 1, '1y @7%');
  near(K.fd(fd, '2026-06-01').value, 107186, 1, 'value capped at maturity');
  assert.equal(K.fd(fd, '2026-06-01').matured, true);
  near(K.fd(fd, '2025-01-01').value, 100000, 0.01);
  const short = { ...fd, maturityDate: '2025-04-02' };
  near(K.fd(short, '2025-06-01').maturityValue, 100000 * (1 + 0.07 * 91 / 365), 1, 'simple interest');
  assert.equal(K.fd({ ...fd, payout: 'quarterly' }, '2025-07-01').value, 100000);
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
