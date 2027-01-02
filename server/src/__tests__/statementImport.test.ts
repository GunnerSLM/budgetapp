import { describe, expect, it } from 'vitest';
import {
  advanceDueDate,
  advanceMatchedDueDates,
  matchRuleCandidates,
  previewStatement,
  sortRules,
  type CsvColumnMapping,
  type RecurringCadence,
} from '@budgetapp/shared';

type StatementImportContext = Parameters<typeof previewStatement>[1];
type MatchableRule = StatementImportContext['activeRules'][number];

function rule(overrides: Partial<MatchableRule> & { id: string }): MatchableRule {
  return {
    matchField: 'payee',
    matchType: 'contains',
    pattern: 'coffee',
    assignCategoryId: null,
    renamePayee: null,
    priority: 0,
    ...overrides,
  };
}

describe('Shared categorization rule matching', () => {
  it.each<{ name: string; rule: Partial<MatchableRule>; payee: string; notes?: string; matches: boolean }>([
    { name: 'contains, ignoring case', rule: { pattern: 'Blue Bottle' }, payee: 'SQ *BLUE BOTTLE #4', matches: true },
    { name: 'exact, ignoring case and outer spaces', rule: { matchType: 'exact', pattern: 'spotify' }, payee: '  SPOTIFY ', matches: true },
    { name: 'exact rejects extra text', rule: { matchType: 'exact', pattern: 'spotify' }, payee: 'Spotify USA', matches: false },
    { name: 'starts_with', rule: { matchType: 'starts_with', pattern: 'amzn' }, payee: 'AMZN MKTP', matches: true },
    { name: 'starts_with rejects later text', rule: { matchType: 'starts_with', pattern: 'mktp' }, payee: 'AMZN MKTP', matches: false },
    { name: 'regex, ignoring case', rule: { matchType: 'regex', pattern: '^uber\\s+eats' }, payee: 'UBER  EATS 99', matches: true },
    { name: 'notes field', rule: { matchField: 'notes', matchType: 'regex', pattern: 'invoice\\s+#\\d+' }, payee: 'Wire', notes: 'Paid Invoice #402', matches: true },
    { name: 'notes field ignores the payee', rule: { matchField: 'notes', pattern: 'wire' }, payee: 'Wire', matches: false },
    { name: 'unsafe regex is skipped', rule: { matchType: 'regex', pattern: '(a+)+$' }, payee: 'aaaa', matches: false },
    { name: 'malformed regex is skipped', rule: { matchType: 'regex', pattern: '[unclosed' }, payee: '[unclosed', matches: false },
  ])('$name', ({ rule: overrides, payee, notes, matches }) => {
    const [result] = matchRuleCandidates(
      [rule({ id: 'r', assignCategoryId: 'cat', ...overrides })],
      [{ payee, notes: notes ?? null }],
    );
    expect(result).toEqual({
      payee,
      categoryId: matches ? 'cat' : null,
      matchedRuleId: matches ? 'r' : null,
    });
  });

  it('applies only the first match by priority, then by pattern code point', () => {
    const rules = [
      rule({ id: 'late', pattern: 'shop', priority: 2, renamePayee: 'Late' }),
      rule({ id: 'lower', pattern: 'coffee', priority: 1, renamePayee: 'Lower' }),
      rule({ id: 'upper', pattern: 'SHOP', priority: 1, renamePayee: ' Upper ' }),
    ];
    // "SHOP" sorts before "coffee" by code point, and after it in a locale-aware sort
    expect(matchRuleCandidates(rules, [{ payee: 'Coffee Shop', notes: null }])).toEqual([
      { payee: 'Upper', categoryId: null, matchedRuleId: 'upper' },
    ]);
    // U+1F600 sorts after U+FF21 by code point, and before it by UTF-16 code unit
    expect(
      sortRules([
        rule({ id: 'emoji', pattern: '\u{1F600}' }),
        rule({ id: 'wide', pattern: '\uFF21' }),
        rule({ id: 'longer', pattern: 'ab' }),
        rule({ id: 'prefix', pattern: 'a' }),
      ]).map((r) => r.id),
    ).toEqual(['prefix', 'longer', 'wide', 'emoji']);
  });

  it('leaves candidates unchanged when nothing matches', () => {
    expect(matchRuleCandidates([], [{ payee: 'Bakery', notes: 'morning' }])).toEqual([
      { payee: 'Bakery', categoryId: null, matchedRuleId: null },
    ]);
  });
});

describe('Shared recurring due dates', () => {
  it.each<[RecurringCadence, string, string]>([
    ['weekly', '2026-12-28', '2027-01-04'],
    ['biweekly', '2026-03-01', '2026-03-15'],
    ['monthly', '2026-01-31', '2026-02-28'],
    ['monthly', '2024-01-31', '2024-02-29'],
    ['monthly', '2026-12-05', '2027-01-05'],
    ['quarterly', '2026-01-31', '2026-04-30'],
    ['yearly', '2024-02-29', '2025-02-28'],
  ])('advances a %s item from %s to %s', (cadence, from, to) => {
    expect(advanceDueDate(from, cadence)).toBe(to);
  });

  it('advances linked items in date order and ignores rows outside the due window', () => {
    const items = [
      { id: 'sub', cadence: 'monthly' as const, nextDueDate: '2026-01-31' },
      { id: 'weekly', cadence: 'weekly' as const, nextDueDate: '2026-03-15' },
      { id: 'untouched', cadence: 'monthly' as const, nextDueDate: '2026-03-15' },
    ];
    const advanced = advanceMatchedDueDates(items, [
      { date: '2026-03-01', recurringItemId: 'sub' },
      { date: '2026-01-30', recurringItemId: 'sub' },
      { date: '2025-11-30', recurringItemId: 'sub' },
      { date: '2026-03-19', recurringItemId: 'weekly' },
      { date: '2026-03-15', recurringItemId: 'unknown' },
      { date: '2026-03-15', recurringItemId: null },
    ]);
    expect([...advanced]).toEqual([['sub', '2026-03-28']]);
    expect(items[0].nextDueDate).toBe('2026-01-31');
  });
});

type ExistingTransaction = ReturnType<StatementImportContext['findExistingTransactions']>[number] & {
  accountId: string;
};
type Lookup = Parameters<StatementImportContext['findExistingTransactions']>[0];

const ACCOUNT = 'checking';

function existing(overrides: Partial<ExistingTransaction>): ExistingTransaction {
  return {
    accountId: ACCOUNT,
    date: '2026-05-01',
    payee: 'Local Bakery',
    amountCents: -1200,
    importHash: null,
    externalId: null,
    ...overrides,
  };
}

/** Previews a statement against plain records. The supplied hash returns its input text. */
function preview(
  content: string | string[],
  options: Partial<Omit<StatementImportContext, 'findExistingTransactions'>> & {
    fileName?: string;
    mapping?: CsvColumnMapping;
    ledger?: ExistingTransaction[];
  } = {},
) {
  const { fileName = 'bank.csv', mapping, ledger = [], ...context } = options;
  const lookups: Lookup[] = [];
  const response = previewStatement(
    {
      accountId: ACCOUNT,
      fileName,
      content: Array.isArray(content) ? content.join('\n') : content,
      mapping,
    },
    {
      activeRules: [],
      activeRecurringItems: [],
      categoryNames: new Map(),
      hash: (text) => text,
      findExistingTransactions: (lookup) => {
        lookups.push(lookup);
        return ledger.filter(
          (t) =>
            t.accountId === lookup.accountId &&
            ((t.date >= lookup.startDate && t.date <= lookup.endDate) ||
              (t.externalId !== null && lookup.externalIds.includes(t.externalId))),
        );
      },
      ...context,
    },
  );
  return { ...response, lookups, reasons: response.rows.map((r) => r.duplicateReason) };
}

const IN_ACCOUNT = 'Already imported (external ID match)';
const IN_FILE = 'Duplicate external ID in file';
const IN_LEDGER = 'Matches existing transaction';
const REPEATED_ROW = 'Possible duplicate row in file';

describe('Shared Statement Import: duplicates', () => {
  it.each(['External ID', 'external_id', 'EXTERNAL-ID', 'ExternalId', 'FITID', 'Transaction ID', 'transaction_id', 'TransactionID'])(
    'reads external IDs from a CSV "%s" column',
    (header) => {
      const { rows, reasons } = preview(
        [`Date,Description,Amount,${header}`, '2026-05-02,New Name,-9.00, EXT-1 ', '2026-05-02,Cafe,-3.00,  '],
        // Same external ID, but the payee, amount and date all differ
        { ledger: [existing({ date: '2025-11-20', externalId: 'EXT-1' })] },
      );
      expect(rows.map((r) => r.externalId)).toEqual(['EXT-1', null]);
      expect(reasons).toEqual([IN_ACCOUNT, null]);
    },
  );

  it.each(['Reference ID', 'Transaction ID Type', 'ID'])('does not read external IDs from "%s"', (header) => {
    const { rows } = preview([`Date,Description,Amount,${header}`, '2026-05-02,Cafe,-3.00,X-1']);
    expect(rows[0].externalId).toBeNull();
  });

  it('flags an external ID repeated in the file and never matches blank ones to each other', () => {
    const { reasons } = preview([
      'Date,Description,Amount,External ID',
      '2026-05-01,Cafe,-3.00,EXT-1',
      '2026-05-02,Other,-4.00,EXT-1',
      '2026-05-03,Shop,-5.00,',
      '2026-05-04,Store,-6.00,',
    ]);
    expect(reasons).toEqual([null, IN_FILE, null, null]);
  });

  it('checks the Account, then the file, then the ledger, then repeated rows', () => {
    const { reasons } = preview(
      [
        'Date,Description,Amount,External ID',
        '2026-05-01,Local Bakery,-12.00,OLD',
        '2026-05-01,Local Bakery,-12.00,OLD',
        // New external IDs do not exempt a row from the later checks
        '2026-05-02,Cafe,-3.00,NEW-1',
        '2026-05-02,Cafe,-3.00,NEW-1',
        '2026-05-02,Cafe,-3.00,NEW-2',
        '2026-05-03,Diner,-8.00,NEW-3',
      ],
      {
        ledger: [
          existing({ externalId: 'OLD' }),
          existing({ date: '2026-05-03', payee: 'Diner', amountCents: -800 }),
        ],
      },
    );
    expect(reasons).toEqual([IN_ACCOUNT, IN_ACCOUNT, null, IN_FILE, REPEATED_ROW, IN_LEDGER]);
  });

  it('counts identical same-day rows against those already in the Account', () => {
    const row = '2026-05-01,Local Bakery,-12.00';
    const { rows, reasons } = preview(
      ['Date,Description,Amount', row, '2026-05-01,  LOCAL   bakery ,-12.00', row],
      { ledger: [existing({}), existing({})] },
    );
    expect(reasons).toEqual([IN_LEDGER, IN_LEDGER, REPEATED_ROW]);
    expect(rows.map((r) => r.importHash)).toEqual([
      'checking|2026-05-01|-1200|local bakery',
      'checking|2026-05-01|-1200|local bakery|#2',
      'checking|2026-05-01|-1200|local bakery|#3',
    ]);
  });

  it('compares both the original payee and the payee a rule renames it to', () => {
    const { rows, reasons } = preview(
      [
        'Date,Description,Amount',
        '2026-05-01,BAKERY #1,-12.00',
        '2026-05-01,BAKERY #2,-7.00',
        '2026-05-01,BAKERY #3,-5.00',
        '2026-05-01,BAKERY #4,-5.00',
      ],
      {
        activeRules: [rule({ id: 'r', pattern: 'bakery', renamePayee: 'Local Bakery' })],
        ledger: [existing({}), existing({ payee: 'Bakery #2', amountCents: -700 })],
      },
    );
    expect(rows[0]).toMatchObject({ originalPayee: 'BAKERY #1', payee: 'Local Bakery' });
    expect(reasons).toEqual([IN_LEDGER, IN_LEDGER, null, REPEATED_ROW]);
  });

  it('recognizes a stored import hash after the payee and amount were edited', () => {
    const { reasons } = preview(['Date,Description,Amount,FITID', '2026-05-01,Local Bakery,-12.00,NEW'], {
      ledger: [
        existing({ payee: 'Edited', amountCents: -1, importHash: 'checking|2026-05-01|-1200|local bakery' }),
      ],
    });
    expect(reasons).toEqual([IN_LEDGER]);
  });

  it('looks up existing transactions once, scoped to the Account, date range and external IDs', () => {
    const { lookups, reasons } = preview(
      [
        'Date,Description,Amount,External ID',
        '2026-05-09,Local Bakery,-12.00,EXT-2',
        '2026-05-01,Local Bakery,-12.00,EXT-1',
        '2026-05-04,Cafe,-3.00,EXT-1',
        '2026-05-05,Shop,-3.00,',
      ],
      { ledger: [existing({ accountId: 'savings', externalId: 'EXT-2' })] },
    );
    expect(lookups).toEqual([
      {
        accountId: ACCOUNT,
        startDate: '2026-05-01',
        endDate: '2026-05-09',
        externalIds: ['EXT-2', 'EXT-1'],
      },
    ]);
    expect(reasons).toEqual([null, null, IN_FILE, null]);
  });
});

describe('Shared Statement Import: reading', () => {
  it('reads quoted fields, escaped quotes, a byte order mark, and any line ending', () => {
    const { rows, detectedHeaders } = preview(
      '\uFEFFDate,Description,Amount\r\n2026-05-01,"Blue Bottle, ""Downtown""\nSF",-5.50\r2026-05-02,Cafe,"1,200.00"\n\n',
    );
    expect(detectedHeaders).toEqual(['Date', 'Description', 'Amount']);
    expect(rows.map((r) => [r.date, r.payee, r.amountCents])).toEqual([
      ['2026-05-01', 'Blue Bottle, "Downtown"\nSF', -550],
      ['2026-05-02', 'Cafe', 120000],
    ]);
  });

  it.each([
    ['Transaction Date,Description,Amount', 'Transaction Date', 'Description', 'Amount', null, null],
    ['Posted,Merchant,Post Date,Debit,Credit', 'Post Date', 'Merchant', null, 'Credit', 'Debit'],
    ['When,Who,How Much', 'When', 'Who', 'How Much', null, null],
  ])('suggests columns for "%s"', (header, dateColumn, payeeColumn, amountColumn, inflowColumn, outflowColumn) => {
    expect(preview(header).suggestedMapping).toEqual({
      dateColumn,
      dateFormat: 'auto',
      payeeColumn,
      amountColumn,
      inflowColumn,
      outflowColumn,
      invertSign: false,
      skipRows: 0,
    });
  });

  it('uses the supplied mapping: skipped rows, inflow and outflow columns, and inverted signs', () => {
    const mapping: CsvColumnMapping = {
      dateColumn: 'Posted',
      dateFormat: 'auto',
      payeeColumn: 'Merchant',
      amountColumn: null,
      inflowColumn: 'In',
      outflowColumn: 'Out',
      invertSign: false,
      skipRows: 1,
    };
    const content = [
      'Account Summary: Checking',
      'Date,Posted,Payee,Merchant,In,Out',
      '2026-01-01,2026-05-01,Wrong,Cafe,0,5.50',
      '2026-01-01,2026-05-02,Wrong,Payroll,2500.00,',
      '2026-01-01,2026-02-31,Wrong,Impossible date,,10.00',
    ];
    const read = (overrides: Partial<CsvColumnMapping>) =>
      preview(content, { mapping: { ...mapping, ...overrides } });

    const normal = read({});
    expect(normal.rows.map((r) => [r.date, r.payee, r.amountCents])).toEqual([
      ['2026-05-01', 'Cafe', -550],
      ['2026-05-02', 'Payroll', 250000],
    ]);
    expect(normal.parseErrors).toEqual(['Row 5: could not parse date, payee, or amount.']);
    expect(read({ invertSign: true }).rows.map((r) => r.amountCents)).toEqual([550, -250000]);
    expect(read({ dateColumn: 'Missing' }).rows).toEqual([]);
  });

  it.each([
    ['2026-05-03', 'auto', '2026-05-03'],
    ['2026/5/3', 'auto', '2026-05-03'],
    ['05/03/2026', 'auto', '2026-05-03'],
    ['5-3-26', 'auto', '2026-05-03'],
    ['31/12/2026', 'auto', '2026-12-31'],
    ['05/03/2026', 'DD/MM/YYYY', '2026-03-05'],
    ['31/12/2026', 'MM/DD/YYYY', null],
    ['20260503', 'auto', '2026-05-03'],
    ['20260503', 'DD/MM/YYYY', '2026-05-03'],
    ['20260231', 'auto', null],
    ['2026-02-31', 'auto', null],
    ['soon', 'auto', null],
  ])('reads the date "%s" as %s', (raw, dateFormat, expected) => {
    const { rows, parseErrors } = preview(['Date,Payee,Amount', `${raw},Cafe,-5.00`], {
      mapping: {
        dateColumn: 'Date',
        dateFormat,
        payeeColumn: 'Payee',
        amountColumn: 'Amount',
        invertSign: false,
        skipRows: 0,
      },
    });
    expect(rows.map((r) => r.date)).toEqual(expected ? [expected] : []);
    expect(parseErrors).toHaveLength(expected ? 0 : 1);
  });

  it('reports each unreadable row by number and previews the rest', () => {
    const { rows, parseErrors } = preview([
      'Date,Payee,Amount',
      'not-a-date,Cafe,-5.00',
      '2026-05-01,,-5.00',
      '2026-05-01,Cafe,0.00',
      '2026-05-01,Cafe,abc',
      '2026-05-01,Cafe,-5.00',
    ]);
    expect(rows).toHaveLength(1);
    expect(parseErrors).toEqual(
      [2, 3, 4, 5].map((n) => `Row ${n}: could not parse date, payee, or amount.`),
    );
  });

  it('reports an empty file without looking up transactions', () => {
    expect(preview(' \n')).toEqual({
      fileType: 'csv',
      detectedHeaders: [],
      suggestedMapping: null,
      rows: [],
      parseErrors: ['CSV file appears to be empty.'],
      lookups: [],
      reasons: [],
    });
  });

  it('reads OFX and QFX statements, including unclosed SGML blocks', () => {
    const ofx = [
      '<OFX><BANKTRANLIST>',
      '<STMTTRN><DTPOSTED>20260410120000<TRNAMT>-42.50<FITID>FIT-1<NAME>Corner Market<MEMO>Groceries</STMTTRN>',
      '<STMTTRN><DTPOSTED>20260411<TRNAMT>+150.00<FITID>FIT-2<MEMO>Refund',
      '<STMTTRN><DTPOSTED>20260412<TRNAMT>-1.00<FITID>FIT-2',
      '<STMTTRN><DTPOSTED>20260231<TRNAMT>-10.00<FITID>FIT-BAD<NAME>Bad Date</STMTTRN>',
      '</BANKTRANLIST></OFX>',
    ];
    for (const fileName of ['bank.ofx', 'BANK.QFX', 'download.txt']) {
      const result = preview(ofx, { fileName, ledger: [existing({ externalId: 'FIT-1' })] });
      expect(result.fileType).toBe('ofx');
      expect(result.parseErrors).toEqual(['Skipped OFX entry #4: invalid date or amount.']);
      expect(result.rows.map((r) => [r.date, r.payee, r.notes, r.amountCents, r.externalId])).toEqual([
        ['2026-04-10', 'Corner Market', 'Groceries', -4250, 'FIT-1'],
        ['2026-04-11', 'Refund', null, 15000, 'FIT-2'],
        ['2026-04-12', 'Unknown Payee', null, -100, 'FIT-2'],
      ]);
      expect(result.reasons).toEqual([IN_ACCOUNT, null, IN_FILE]);
    }
    expect(preview('Date,Payee', { fileName: 'bank.qfx' }).parseErrors).toEqual([
      'No <STMTTRN> transaction blocks found in OFX/QFX file.',
    ]);
  });
});

describe('Shared Statement Import: rules and recurring items', () => {
  const categoryNames = new Map([
    ['dining', 'Dining'],
    ['bills', 'Bills'],
  ]);

  const recurring = {
    id: 'internet',
    name: 'Internet',
    payeePattern: 'Comcast',
    accountId: ACCOUNT,
    categoryId: 'bills',
    amountCents: -10000,
    cadence: 'monthly' as const,
    nextDueDate: '2026-03-15',
  };

  it('applies equal-priority rules by pattern code point whatever order they are supplied in', () => {
    const rules = [
      rule({ id: 'lower', pattern: 'coffee', assignCategoryId: 'bills' }),
      rule({ id: 'upper', pattern: 'SHOP', assignCategoryId: 'dining' }),
    ];
    for (const activeRules of [rules, [...rules].reverse()]) {
      const { rows } = preview(['Date,Payee,Amount', '2026-05-01,Coffee Shop,-5.00'], {
        activeRules,
        categoryNames,
      });
      expect(rows[0]).toMatchObject({
        matchedRuleId: 'upper',
        categoryId: 'dining',
        categoryName: 'Dining',
      });
    }
  });

  it.each([
    { name: 'the last day and largest amount allowed', date: '2026-03-25', amount: '-115.00', matches: true },
    { name: 'a day past the monthly window', date: '2026-03-26', amount: '-100.00', matches: false },
    { name: 'an amount over 15% away', date: '2026-03-15', amount: '-116.00', matches: false },
    { name: 'the opposite direction', date: '2026-03-15', amount: '100.00', matches: false },
    { name: 'another Account', date: '2026-03-15', amount: '-100.00', item: { accountId: 'savings' }, matches: false },
    { name: 'another payee', date: '2026-03-15', amount: '-100.00', item: { payeePattern: 'Verizon' }, matches: false },
    { name: 'a blank payee pattern', date: '2026-03-15', amount: '-100.00', item: { payeePattern: ' ' }, matches: false },
    { name: 'weekly within 3 days', date: '2026-03-18', amount: '-100.00', item: { cadence: 'weekly' as const }, matches: true },
    { name: 'weekly past 3 days', date: '2026-03-19', amount: '-100.00', item: { cadence: 'weekly' as const }, matches: false },
    { name: 'biweekly within 6 days', date: '2026-03-09', amount: '-100.00', item: { cadence: 'biweekly' as const }, matches: true },
    { name: 'biweekly past 6 days', date: '2026-03-08', amount: '-100.00', item: { cadence: 'biweekly' as const }, matches: false },
  ])('matches recurring items: $name', ({ date, amount, item, matches }) => {
    const { rows } = preview(['Date,Payee,Amount', `${date},COMCAST CABLE #441,${amount}`], {
      activeRecurringItems: [{ ...recurring, ...item }],
      categoryNames,
    });
    expect(rows[0]).toMatchObject(
      matches
        ? { matchedRecurringId: 'internet', matchedRecurringName: 'Internet', categoryId: 'bills', categoryName: 'Bills' }
        : { matchedRecurringId: null, matchedRecurringName: null, categoryId: null, categoryName: null },
    );
  });

  it("matches recurring items on the renamed payee and prefers the rule's category", () => {
    const { rows } = preview(
      ['Date,Payee,Amount', '2026-03-15,CABLE CO,-100.00', '2026-03-15,CABLE INC,-100.00'],
      {
        activeRules: [
          rule({ id: 'both', pattern: 'cable co', renamePayee: 'Comcast', assignCategoryId: 'dining' }),
          rule({ id: 'rename', pattern: 'cable inc', renamePayee: 'Comcast' }),
        ],
        activeRecurringItems: [recurring],
        categoryNames,
      },
    );
    expect(rows.map((r) => [r.matchedRuleId, r.matchedRecurringId, r.categoryId])).toEqual([
      ['both', 'internet', 'dining'],
      ['rename', 'internet', 'bills'],
    ]);
  });
});
