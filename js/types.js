// What each kind of holding asks for. Field kinds: text, money, num, pct, date, select, check, textarea.
// `inst` is the label used for the institution field (bank, AMC, post office...).

const owner = { k: 'owner', label: 'Belongs to', kind: 'text', list: 'owners', ph: 'Self', hint: 'Track family members separately, e.g. Self, Spouse, Mother.' };
const notes = { k: 'notes', label: 'Notes', kind: 'textarea', ph: 'Nominee, branch, anything useful' };
const asOf = { k: 'asOf', label: 'Balance as of', kind: 'date', def: 'today' };
// The full number, so a holding can always be traced with the bank. Kept only inside the encrypted vault.
const number = (label, ph) => ({ k: 'accountNo', label, kind: 'text', mono: true, ph, hint: 'The full number, so you can trace it with the bank if anything goes wrong. Kept only in your encrypted vault.' });
// Receipts and certificates: Gmail messages, Drive files, bank pages. https links only.
const links = { k: 'links', label: 'Document links', kind: 'links', ph: 'https://mail.google.com/mail/u/0/#inbox/…', hint: 'A Gmail message, Drive file or bank page with the receipt or certificate. One link per line.' };

export const TYPES = {
  bank: {
    label: 'Bank account', plural: 'Bank accounts', short: 'Bank', icon: 'bank',
    fields: [
      { k: 'institution', label: 'Bank', kind: 'text', req: true, list: 'banks', ph: 'HDFC Bank' },
      { k: 'name', label: 'Account', kind: 'text', ph: 'Salary account' },
      { k: 'acctType', label: 'Type', kind: 'select', opts: [['savings', 'Savings'], ['current', 'Current'], ['salary', 'Salary'], ['nre', 'NRE / NRO']], def: 'savings' },
      number('Account number', '50100123456789'),
      { k: 'balance', label: 'Balance', kind: 'money', req: true },
      asOf,
      { k: 'rate', label: 'Interest rate', kind: 'pct', ph: '2.70', hint: 'Optional. Savings interest is worked out daily and credited later; Tijori estimates what has built up since the last credit.' },
      { k: 'credit', label: 'Interest credited', kind: 'select', opts: [['quarterly', 'Quarterly (Mar, Jun, Sep, Dec)'], ['monthly', 'Monthly']], def: 'quarterly' },
      links, owner, notes,
    ],
  },
  fd: {
    label: 'Fixed deposit', plural: 'Fixed deposits', short: 'FD', icon: 'fd',
    fields: [
      { k: 'institution', label: 'Bank', kind: 'text', req: true, list: 'banks', ph: 'SBI' },
      number('FD number', '50300123456789'),
      { k: 'name', label: 'Label', kind: 'text', ph: 'Tax saver 2025' },
      { k: 'principal', label: 'Amount deposited', kind: 'money', req: true },
      { k: 'rate', label: 'Interest rate', kind: 'pct', req: true, ph: '7.10' },
      { k: 'startDate', label: 'Start date', kind: 'date', req: true },
      { k: 'maturityDate', label: 'Maturity date', kind: 'date', req: true, tenure: 'startDate' },
      { k: 'payout', label: 'Interest', kind: 'select', opts: [['cumulative', 'Reinvested (cumulative)'], ['quarterly', 'Paid out quarterly'], ['monthly', 'Paid out monthly']], def: 'cumulative' },
      { k: 'method', label: 'Interest worked out', kind: 'select', opts: [['', 'Automatic for this bank'], ['rate', 'Rate ÷ 4 each quarter (ICICI, SBI, most banks)'], ['days', 'Actual days each quarter (HDFC Bank)']], def: '', hint: 'Pick the one whose maturity amount matches your bank’s.' },
      { k: 'autoRenew', label: 'Auto-renews on maturity', kind: 'check' },
      links, owner, notes,
    ],
  },
  rd: {
    label: 'Recurring deposit', plural: 'Recurring deposits', short: 'RD', icon: 'rd',
    fields: [
      { k: 'institution', label: 'Bank', kind: 'text', req: true, list: 'banks', ph: 'ICICI Bank' },
      number('RD account number'),
      { k: 'name', label: 'Label', kind: 'text' },
      { k: 'installment', label: 'Monthly instalment', kind: 'money', req: true },
      { k: 'rate', label: 'Interest rate', kind: 'pct', req: true, ph: '6.90' },
      { k: 'startDate', label: 'First instalment date', kind: 'date', req: true, hint: 'Instalments fall on this day each month.' },
      { k: 'months', label: 'Tenure (months)', kind: 'num', req: true, ph: '24' },
      { k: 'autoDebit', label: 'Auto-debited from savings', kind: 'check', def: true },
      links, owner, notes,
    ],
  },
  mf: {
    label: 'Mutual fund', plural: 'Mutual funds', short: 'MF', icon: 'mf',
    fields: [
      { k: 'name', label: 'Scheme', kind: 'text', req: true, ph: 'Parag Parikh Flexi Cap – Direct Growth', scheme: true },
      { k: 'institution', label: 'AMC or platform', kind: 'text', list: 'banks', ph: 'Kuvera / PPFAS' },
      { k: 'folio', label: 'Folio', kind: 'text' },
      { k: 'units', label: 'Units', kind: 'num', req: true, step: 'any' },
      { k: 'nav', label: 'Current NAV (₹)', kind: 'num', req: true, step: 'any' },
      { k: 'invested', label: 'Amount invested', kind: 'money' },
      { k: 'schemeCode', label: 'AMFI scheme code', kind: 'text', hint: 'Optional. Lets Tijori fetch the latest NAV if you turn that on in Settings.' },
      { k: 'sipAmount', label: 'SIP amount', kind: 'money' },
      { k: 'sipDay', label: 'SIP day of month', kind: 'num', ph: '5', min: 1, max: 31, hint: 'Instalments after the "as of" date are added at cost until you update units and NAV.' },
      asOf, links, owner, notes,
    ],
  },
  epf: {
    label: 'EPF', plural: 'Provident fund (EPF)', short: 'EPF', icon: 'epf',
    fields: [
      { k: 'institution', label: 'Held with', kind: 'text', def: 'EPFO' },
      { k: 'name', label: 'Employer / label', kind: 'text', ph: 'Current employer' },
      number('UAN or member ID'),
      { k: 'balance', label: 'Balance (employee + employer)', kind: 'money', req: true },
      asOf,
      { k: 'monthly', label: 'Monthly contribution (both shares)', kind: 'money', hint: 'Each month’s credit after the balance date is added for you.' },
      { k: 'creditDay', label: 'Credited around day', kind: 'num', min: 1, max: 31, def: '15', hint: 'Employers deposit by the 15th of the next month.' },
      links, owner, notes,
    ],
  },
  ppf: {
    label: 'PPF', plural: 'Public provident fund', short: 'PPF', icon: 'ppf',
    fields: [
      { k: 'institution', label: 'Bank / post office', kind: 'text', req: true, list: 'banks', ph: 'SBI' },
      number('PPF account number'),
      { k: 'name', label: 'Label', kind: 'text' },
      { k: 'openDate', label: 'Account opened on', kind: 'date', req: true, hint: 'Maturity is worked out from this.' },
      { k: 'balance', label: 'Current balance', kind: 'money', req: true },
      { k: 'invested', label: 'Total deposited so far', kind: 'money' },
      asOf,
      { k: 'siAmount', label: 'Standing instruction, each month', kind: 'money', ph: '1000', hint: 'If your bank moves money into this PPF automatically. Deposits after the balance date are added for you.' },
      { k: 'siDay', label: 'On day of month', kind: 'num', min: 1, max: 31, ph: '2', hint: 'By the 5th earns that month’s interest.' },
      { k: 'yearly', label: 'Extra yearly deposit (lump sum)', kind: 'money', ph: '50000', hint: 'Optional. Shown on 31 March in the calendar.' },
      links, owner, notes,
    ],
  },
  nsc: {
    label: 'NSC', plural: 'National savings certificates', short: 'NSC', icon: 'nsc',
    fields: [
      { k: 'institution', label: 'Post office', kind: 'text', def: 'India Post', list: 'banks' },
      number('Certificate number'),
      { k: 'name', label: 'Label', kind: 'text' },
      { k: 'amount', label: 'Amount', kind: 'money', req: true },
      { k: 'purchaseDate', label: 'Purchase date', kind: 'date', req: true },
      { k: 'rate', label: 'Interest rate', kind: 'pct', req: true, def: '7.7', hint: 'The rate on the day you bought it stays for all 5 years.' },
      links, owner, notes,
    ],
  },
  sgb: {
    label: 'Sovereign gold bond', plural: 'Sovereign gold bonds', short: 'SGB', icon: 'sgb',
    fields: [
      { k: 'name', label: 'Series', kind: 'text', req: true, ph: 'SGB 2021-22 Series VIII' },
      { k: 'institution', label: 'Held via', kind: 'text', list: 'banks', ph: 'RBI / Zerodha / HDFC Bank' },
      number('Holding or certificate number'),
      { k: 'grams', label: 'Grams (units)', kind: 'num', req: true, step: 'any' },
      { k: 'issuePrice', label: 'Issue price per gram', kind: 'money', req: true },
      { k: 'issueDate', label: 'Issue date', kind: 'date', req: true, hint: 'Interest is paid every 6 months from this date.' },
      links, owner, notes,
    ],
  },
  other: {
    label: 'Other', plural: 'Other holdings', short: 'Other', icon: 'other',
    fields: [
      { k: 'name', label: 'Name', kind: 'text', req: true, ph: 'Stocks (Zerodha), LIC policy, cash…' },
      { k: 'institution', label: 'Held with', kind: 'text', list: 'banks' },
      number('Account or policy number'),
      { k: 'value', label: 'Current value', kind: 'money', req: true },
      { k: 'invested', label: 'Amount invested', kind: 'money' },
      asOf, links, owner, notes,
    ],
  },
};

export const TYPE_ORDER = ['bank', 'fd', 'rd', 'mf', 'epf', 'ppf', 'nsc', 'sgb', 'other'];

// 24px line icons, stroke = currentColor
export const ICONS = {
  bank: '<path d="M3 9.5 12 4l9 5.5M5 10v8M9.5 10v8M14.5 10v8M19 10v8M3.5 20h17"/>',
  fd: '<rect x="4" y="5" width="16" height="14" rx="2.5"/><path d="M8 12h8M12 8v8"/>',
  rd: '<path d="M4 17a8 8 0 1 1 3 2.5"/><path d="M4 21v-4h4M12 8v4l3 2"/>',
  mf: '<path d="M3.5 18.5 9 12l4 3.5 7.5-9"/><path d="M15.5 6.5h5v5"/>',
  epf: '<path d="M5 20V9l7-5 7 5v11"/><path d="M9.5 20v-5.5h5V20"/>',
  ppf: '<path d="M12 21V11M12 11c0-4 3-6.5 7-6.5 0 4-3 6.5-7 6.5zM12 14c0-3-2.3-5-5.5-5 0 3 2.3 5 5.5 5z"/>',
  nsc: '<path d="M6 3.5h9l3.5 3.5v13.5H6z"/><path d="M14.5 3.5V7h4M9 12h6M9 15.5h6"/>',
  sgb: '<path d="M4 17.5 6.5 12h5l2.5 5.5zM10 17.5 12.5 12h5L20 17.5z"/><path d="M7.5 12 10 6.5h4L16.5 12"/>',
  clip: '<path d="M20 11.5 12.3 19.2a4.6 4.6 0 0 1-6.5-6.5l7.6-7.6a3.1 3.1 0 0 1 4.4 4.4l-7.5 7.6a1.5 1.5 0 0 1-2.2-2.2l7-7"/>',
  other: '<circle cx="6.5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="17.5" cy="12" r="1.6"/>',
};

export const icon = (name, cls = 'ic') => `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name] || UI_ICONS[name] || ''}</svg>`;

export const UI_ICONS = {
  home: '<path d="M4 11 12 4l8 7v9h-5.5v-6h-5v6H4z"/>',
  list: '<path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r="1"/><circle cx="4.5" cy="12" r="1"/><circle cx="4.5" cy="18" r="1"/>',
  bell: '<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 20.5a2.2 2.2 0 0 0 4 0"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2.8v2.4M12 18.8v2.4M21.2 12h-2.4M5.2 12H2.8M18.5 5.5l-1.7 1.7M7.2 16.8l-1.7 1.7M18.5 18.5l-1.7-1.7M7.2 7.2 5.5 5.5"/>',
  lock: '<rect x="5" y="10.5" width="14" height="10" rx="2.2"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/>',
  eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>',
  eyeoff: '<path d="M3 3l18 18M10.6 6a9.6 9.6 0 0 1 1.4-.1c6 0 9.5 6.1 9.5 6.1a17 17 0 0 1-3 3.6M6.6 6.9A16.5 16.5 0 0 0 2.5 12S6 18.5 12 18.5a9 9 0 0 0 4.3-1.1M9.9 9.9a3 3 0 0 0 4.2 4.2"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  check: '<path d="M5 12.5 10 17.5 19.5 7"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  cal: '<rect x="3.5" y="5" width="17" height="15" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
  shield: '<path d="M12 3 4.5 6v5.5c0 4.6 3.2 8.2 7.5 9.5 4.3-1.3 7.5-4.9 7.5-9.5V6z"/><path d="m8.8 12 2.3 2.3 4.2-4.6"/>',
  download: '<path d="M12 4v11M7 10.5l5 5 5-5M4.5 19.5h15"/>',
  upload: '<path d="M12 15.5v-11M7 9l5-5 5 5M4.5 19.5h15"/>',
  refresh: '<path d="M20 11a8 8 0 0 0-14.5-4.5L4 8M4 4v4h4M4 13a8 8 0 0 0 14.5 4.5L20 16M20 20v-4h-4"/>',
  chev: '<path d="m9 5.5 6.5 6.5L9 18.5"/>',
  back: '<path d="M15 5.5 8.5 12l6.5 6.5"/>',
};
