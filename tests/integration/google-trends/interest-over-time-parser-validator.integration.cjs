const assert = require(
  'node:assert/strict',
);
const {
  createHash,
} = require(
  'node:crypto',
);
const fs = require(
  'node:fs',
);
const path = require(
  'node:path',
);

const [
  buildRoot,
  fixturePath,
  dailyFixturePath,
  weeklyBoundaryFixturePath,
] = process.argv.slice(2);

if (
  !buildRoot ||
  !fixturePath ||
  !dailyFixturePath ||
  !weeklyBoundaryFixturePath
) {
  throw new Error(
    'Expected compiled build root plus real weekly, daily, and weekly-boundary Google Trends fixture paths.',
  );
}

const dailyFixtureBytes =
  fs.readFileSync(
    dailyFixturePath,
  );

const weeklyBoundaryFixtureBytes =
  fs.readFileSync(
    weeklyBoundaryFixturePath,
  );

const {
  GoogleTrendsCsvParseError,
  parseGoogleTrendsInterestOverTimeCsv,
} = require(
  path.join(
    buildRoot,
    'main',
    'sources',
    'google-trends',
    'google-trends-interest-over-time-parser.js',
  ),
);

const {
  validateGoogleTrendsInterestOverTimeCsv,
} = require(
  path.join(
    buildRoot,
    'main',
    'sources',
    'google-trends',
    'google-trends-interest-over-time-validator.js',
  ),
);

const EXPECTED_QUERIES = [
  'canlı bitki',
  'online bitki',
  'bitki satın al',
  'bitki siparişi',
  'saksılı bitki',
];

const EXPECTED_SHA256 =
  '9bd0f03d00dd803932f8207e2c74326619874af05b5509cf6aeefc2369aad883';

const EXPECTED_DAY_SHA256 =
  '2416979c25a062ab603275aa6e6aba2990ed080bb5457f87d80325bb8c3a7d08';

const EXPECTED_12M_WEEK_SHA256 =
  '8afc603fe77ab7f2f43152c83071da71c0c954573ff309b202323022f47a55a5';

const sha256 = (
  bytes,
) =>
  createHash('sha256')
    .update(bytes)
    .digest('hex');

const validate = (
  bytes,
  overrides = {},
) =>
  validateGoogleTrendsInterestOverTimeCsv({
    bytes,
    expected_queries:
      EXPECTED_QUERIES,
    requested_date_start:
      '2024-08-18',
    requested_date_end:
      '2026-08-17',
    expected_category_label:
      'All categories',
    expected_geography_label:
      'Türkiye',
    ...overrides,
  });

const reorderSeries = (
  bytes,
) => {
  const lines =
    bytes
      .toString('utf8')
      .split('\n');

  const order = [
    0,
    2,
    1,
    3,
    4,
    5,
  ];

  for (
    let index = 2;
    index < lines.length;
    index += 1
  ) {
    if (
      lines[index].length === 0
    ) {
      continue;
    }

    const columns =
      lines[index].split(',');

    assert.equal(
      columns.length,
      6,
    );

    lines[index] =
      order
        .map(
          (columnIndex) =>
            columns[
              columnIndex
            ],
        )
        .join(',');
  }

  return Buffer.from(
    lines.join('\n'),
    'utf8',
  );
};

const removeLastSeries = (
  bytes,
) => {
  const lines =
    bytes
      .toString('utf8')
      .split('\n');

  for (
    let index = 2;
    index < lines.length;
    index += 1
  ) {
    if (
      lines[index].length === 0
    ) {
      continue;
    }

    const columns =
      lines[index].split(',');

    columns.pop();

    lines[index] =
      columns.join(',');
  }

  return Buffer.from(
    lines.join('\n'),
    'utf8',
  );
};

const duplicateFirstDataRow = (
  bytes,
) => {
  const lines =
    bytes
      .toString('utf8')
      .split('\n');

  lines.splice(
    4,
    0,
    lines[3],
  );

  return Buffer.from(
    lines.join('\n'),
    'utf8',
  );
};

const replaceAllDataValues = (
  bytes,
  replacement,
) => {
  const lines =
    bytes
      .toString('utf8')
      .split('\n');

  for (
    let index = 3;
    index < lines.length;
    index += 1
  ) {
    if (
      !/^\d{4}-\d{2}-\d{2},/u.test(
        lines[index],
      )
    ) {
      continue;
    }

    const columns =
      lines[index].split(',');

    lines[index] = [
      columns[0],
      ...columns
        .slice(1)
        .map(
          () => replacement,
        ),
    ].join(',');
  }

  return Buffer.from(
    lines.join('\n'),
    'utf8',
  );
};

const main = () => {
  const fixtureBytes =
    fs.readFileSync(
      fixturePath,
    );

  assert.equal(
    fixtureBytes.length,
    2467,
  );

  assert.equal(
    sha256(fixtureBytes),
    EXPECTED_SHA256,
  );

  const hashBefore =
    sha256(fixtureBytes);

  const parsed =
    parseGoogleTrendsInterestOverTimeCsv(
      fixtureBytes,
    );

  assert.equal(
    sha256(fixtureBytes),
    hashBefore,
  );

  assert.equal(
    parsed.category_label,
    'All categories',
  );

  assert.equal(
    parsed.temporal_dimension,
    'Week',
  );

  assert.deepEqual(
    parsed.series.map(
      (series) =>
        series.query,
    ),
    EXPECTED_QUERIES,
  );

  assert.deepEqual(
    [
      ...new Set(
        parsed.series.map(
          (series) =>
            series.geography_label,
        ),
      ),
    ],
    ['Türkiye'],
  );

  assert.equal(
    parsed.rows.length,
    105,
  );

  assert.equal(
    parsed.rows[0]
      .period_start,
    '2024-08-18',
  );

  assert.deepEqual(
    parsed.rows[0]
      .values.map(
        (value) =>
          value.relative_interest,
      ),
    [30, 0, 0, 0, 0],
  );

  assert.equal(
    parsed.rows[
      parsed.rows.length - 1
    ].period_start,
    '2026-08-16',
  );

  const validDecision =
    validate(
      fixtureBytes,
    );

  assert.equal(
    validDecision
      .validation_status,
    'VALID',
  );

  assert.equal(
    validDecision
      .checks_failed,
    0,
  );

  const dateFinding =
    validDecision.findings.find(
      (finding) =>
        finding.check_id ===
        'GT_DATE_COVERAGE',
    );

  assert.ok(dateFinding);

  assert.equal(
    dateFinding.passed,
    true,
  );

  assert.equal(
    dateFinding.expected
      .expected_last_bucket,
    '2026-08-16',
  );

  assert.deepEqual(
    validDecision
      .validated_metadata,
    {
      actual_date_start:
        '2024-08-18',
      actual_date_end:
        '2026-08-16',
      country_name:
        null,
    },
  );

  console.log(
    'PASS GT-VAL-008: parsed weekly bucket boundaries become validated actual-date metadata without extending the provider evidence',
  );

  console.log(
    'PASS GT-PARSE-001: exact real GT01 provider fixture parses without mutating raw bytes',
  );

  const reorderedBytes =
    reorderSeries(
      fixtureBytes,
    );

  const reorderedParsed =
    parseGoogleTrendsInterestOverTimeCsv(
      reorderedBytes,
    );

  assert.deepEqual(
    reorderedParsed.series.map(
      (series) =>
        series.query,
    ),
    [
      'online bitki',
      'canlı bitki',
      'bitki satın al',
      'bitki siparişi',
      'saksılı bitki',
    ],
  );

  assert.deepEqual(
    reorderedParsed.rows[0]
      .values.map(
        (value) => [
          value.query,
          value.relative_interest,
        ],
      ),
    [
      ['online bitki', 0],
      ['canlı bitki', 30],
      ['bitki satın al', 0],
      ['bitki siparişi', 0],
      ['saksılı bitki', 0],
    ],
  );

  assert.equal(
    validate(
      reorderedBytes,
    ).validation_status,
    'VALID',
  );

  console.log(
    'PASS GT-PARSE-002: reordered provider query columns map by header identity rather than fixed position',
  );

  const missingQuery =
    validate(
      removeLastSeries(
        fixtureBytes,
      ),
    );

  assert.equal(
    missingQuery
      .validation_status,
    'QUERY_MISMATCH',
  );

  assert.equal(
    missingQuery.findings.find(
      (finding) =>
        finding.check_id ===
        'GT_EXPECTED_QUERIES',
    ).passed,
    false,
  );

  console.log(
    'PASS GT-PARSE-003: missing requested series resolves to QUERY_MISMATCH',
  );


  assert.equal(
    sha256(
      dailyFixtureBytes,
    ),
    EXPECTED_DAY_SHA256,
  );

  const dailyHashBefore =
    sha256(
      dailyFixtureBytes,
    );

  const dailyParsed =
    parseGoogleTrendsInterestOverTimeCsv(
      dailyFixtureBytes,
    );

  assert.equal(
    sha256(
      dailyFixtureBytes,
    ),
    dailyHashBefore,
  );

  assert.equal(
    dailyParsed.temporal_dimension,
    'Day',
  );

  assert.equal(
    dailyParsed.rows.length,
    7,
  );

  assert.equal(
    dailyParsed.rows[0]
      .period_start,
    '2026-08-11',
  );

  assert.equal(
    dailyParsed.rows[
      dailyParsed.rows.length - 1
    ].period_start,
    '2026-08-17',
  );

  assert.deepEqual(
    dailyParsed.rows[0]
      .values.map(
        (value) =>
          value.relative_interest,
      ),
    [100, 0, 0, 0, 0],
  );

  const dailyDecision =
    validate(
      dailyFixtureBytes,
      {
        requested_date_start:
          '2026-08-11',
        requested_date_end:
          '2026-08-17',
      },
    );

  assert.equal(
    dailyDecision.validation_status,
    'VALID',
  );

  const dailyDateFinding =
    dailyDecision.findings.find(
      (finding) =>
        finding.check_id ===
        'GT_DATE_COVERAGE',
    );

  assert.ok(
    dailyDateFinding,
  );

  assert.equal(
    dailyDateFinding.passed,
    true,
  );

  assert.equal(
    dailyDateFinding.expected
      .expected_last_bucket,
    '2026-08-17',
  );

  assert.equal(
    dailyDateFinding.expected
      .cadence_days,
    1,
  );

  assert.deepEqual(
    dailyDecision
      .validated_metadata,
    {
      actual_date_start:
        '2026-08-11',
      actual_date_end:
        '2026-08-17',
      country_name:
        null,
    },
  );

  console.log(
    'PASS GT-PARSE-005: exact real 1W provider fixture parses as Day without mutating raw bytes',
  );

  console.log(
    'PASS GT-DATE-003: observed Day buckets exactly cover the requested inclusive 1W range',
  );

  const dailyGapBytes =
    Buffer.from(
      dailyFixtureBytes
        .toString('utf8')
        .split('\n')
        .filter(
          (line) =>
            !line.startsWith(
              '2026-08-12,',
            ),
        )
        .join('\n'),
      'utf8',
    );

  assert.equal(
    validate(
      dailyGapBytes,
      {
        requested_date_start:
          '2026-08-11',
        requested_date_end:
          '2026-08-17',
      },
    ).validation_status,
    'DATE_MISMATCH',
  );

  console.log(
    'PASS GT-DATE-004: a gap in observed Day cadence fails visibly as DATE_MISMATCH',
  );


  assert.equal(
    sha256(
      weeklyBoundaryFixtureBytes,
    ),
    EXPECTED_12M_WEEK_SHA256,
  );

  const weeklyBoundaryHashBefore =
    sha256(
      weeklyBoundaryFixtureBytes,
    );

  const weeklyBoundaryParsed =
    parseGoogleTrendsInterestOverTimeCsv(
      weeklyBoundaryFixtureBytes,
    );

  assert.equal(
    sha256(
      weeklyBoundaryFixtureBytes,
    ),
    weeklyBoundaryHashBefore,
  );

  assert.equal(
    weeklyBoundaryParsed.temporal_dimension,
    'Week',
  );

  assert.equal(
    weeklyBoundaryParsed.rows.length,
    53,
  );

  assert.equal(
    weeklyBoundaryParsed.rows[0]
      .period_start,
    '2025-08-17',
  );

  assert.equal(
    weeklyBoundaryParsed.rows[
      weeklyBoundaryParsed.rows.length - 1
    ].period_start,
    '2026-08-16',
  );

  const weeklyBoundaryDecision =
    validate(
      weeklyBoundaryFixtureBytes,
      {
        requested_date_start:
          '2025-08-18',
        requested_date_end:
          '2026-08-17',
      },
    );

  assert.equal(
    weeklyBoundaryDecision
      .validation_status,
    'VALID',
  );

  const weeklyBoundaryDateFinding =
    weeklyBoundaryDecision.findings.find(
      (finding) =>
        finding.check_id ===
        'GT_DATE_COVERAGE',
    );

  assert.ok(
    weeklyBoundaryDateFinding,
  );

  assert.equal(
    weeklyBoundaryDateFinding.passed,
    true,
  );

  assert.equal(
    weeklyBoundaryDateFinding.expected
      .expected_first_bucket,
    '2025-08-17',
  );

  assert.equal(
    weeklyBoundaryDateFinding.expected
      .expected_last_bucket,
    '2026-08-16',
  );

  assert.equal(
    weeklyBoundaryDateFinding.expected
      .cadence_days,
    7,
  );

  assert.deepEqual(
    weeklyBoundaryDecision
      .validated_metadata,
    {
      actual_date_start:
        '2025-08-17',
      actual_date_end:
        '2026-08-16',
      country_name:
        null,
    },
  );

  console.log(
    'PASS GT-PARSE-006: exact real 12M provider fixture parses as Week without mutating raw bytes',
  );

  console.log(
    'PASS GT-DATE-005: weekly coverage accepts observed Sunday buckets on or before both requested boundaries',
  );

  const unknownSchema =
    Buffer.from(
      fixtureBytes
        .toString('utf8')
        .replace(
          '\nWeek,',
          '\nMonth,',
        ),
      'utf8',
    );

  assert.throws(
    () =>
      parseGoogleTrendsInterestOverTimeCsv(
        unknownSchema,
      ),
    (error) =>
      error instanceof
        GoogleTrendsCsvParseError &&
      error.check_id ===
        'GT_TEMPORAL_DIMENSION',
  );

  assert.equal(
    validate(
      unknownSchema,
    ).validation_status,
    'INVALID_SCHEMA',
  );

  console.log(
    'PASS GT-PARSE-004: unknown temporal schema fails visibly as INVALID_SCHEMA',
  );

  const htmlBytes =
    Buffer.from(
      '<!doctype html><html><body>Sign in</body></html>',
      'utf8',
    );

  assert.equal(
    validate(
      htmlBytes,
    ).validation_status,
    'ERROR_NOT_DATA',
  );

  console.log(
    'PASS GT-VAL-001: HTML masquerading as CSV resolves to ERROR_NOT_DATA',
  );

  const wrongDate =
    validate(
      fixtureBytes,
      {
        requested_date_start:
          '2024-08-25',
      },
    );

  assert.equal(
    wrongDate.validation_status,
    'DATE_MISMATCH',
  );

  assert.deepEqual(
    wrongDate.validated_metadata,
    {
      actual_date_start:
        '2024-08-18',
      actual_date_end:
        '2026-08-16',
      country_name:
        null,
    },
  );

  console.log(
    'PASS GT-DATE-001: materially wrong requested period resolves to DATE_MISMATCH',
  );

  assert.equal(
    validDecision
      .validation_status,
    'VALID',
  );

  console.log(
    'PASS GT-DATE-002: requested end 2026-08-17 accepts observed final weekly bucket 2026-08-16',
  );

  const invalidNumeric =
    Buffer.from(
      fixtureBytes
        .toString('utf8')
        .replace(
          '2024-08-18,30,0,0,0,0',
          '2024-08-18,not-a-number,0,0,0,0',
        ),
      'utf8',
    );

  const invalidNumericDecision =
    validate(
      invalidNumeric,
    );

  assert.equal(
    invalidNumericDecision
      .validation_status,
    'INVALID_SCHEMA',
  );

  assert.equal(
    invalidNumericDecision
      .findings.some(
        (finding) =>
          finding.check_id ===
            'GT_RELATIVE_INTEREST_PARSE' &&
          !finding.passed,
      ),
    true,
  );

  console.log(
    'PASS GT-VAL-002: invalid relative-interest text is rejected without zero coercion',
  );

  const outOfRange =
    Buffer.from(
      fixtureBytes
        .toString('utf8')
        .replace(
          '2024-08-18,30,0,0,0,0',
          '2024-08-18,101,0,0,0,0',
        ),
      'utf8',
    );

  const outOfRangeDecision =
    validate(
      outOfRange,
    );

  assert.equal(
    outOfRangeDecision
      .validation_status,
    'INVALID_SCHEMA',
  );

  assert.equal(
    outOfRangeDecision
      .findings.find(
        (finding) =>
          finding.check_id ===
          'GT_RELATIVE_INTEREST_RANGE',
      ).passed,
    false,
  );

  console.log(
    'PASS GT-VAL-003: values outside the Google Trends 0-100 scale are rejected',
  );

  const duplicatePeriodDecision =
    validate(
      duplicateFirstDataRow(
        fixtureBytes,
      ),
    );

  assert.equal(
    duplicatePeriodDecision
      .validation_status,
    'INVALID_SCHEMA',
  );

  assert.equal(
    duplicatePeriodDecision
      .findings.find(
        (finding) =>
          finding.check_id ===
          'GT_DUPLICATE_PERIODS',
      ).passed,
    false,
  );

  console.log(
    'PASS GT-VAL-004: duplicate weekly periods are rejected',
  );

  const wrongGeography =
    Buffer.from(
      fixtureBytes
        .toString('utf8')
        .replaceAll(
          '(Türkiye)',
          '(United States)',
        ),
      'utf8',
    );

  const wrongGeographyDecision =
    validate(
      wrongGeography,
    );

  assert.equal(
    wrongGeographyDecision
      .validation_status,
    'INVALID_SCHEMA',
  );

  assert.equal(
    wrongGeographyDecision
      .findings.find(
        (finding) =>
          finding.check_id ===
          'GT_GEOGRAPHY',
      ).passed,
    false,
  );

  assert.equal(
    wrongGeographyDecision
      .validated_metadata
      .country_name,
    null,
  );

  console.log(
    'PASS GT-VAL-005: observed provider geography-label mismatch is rejected without inventing a country-code mapping',
  );

  const wrongCategoryDecision =
    validate(
      fixtureBytes,
      {
        expected_category_label:
          'Plants',
      },
    );

  assert.equal(
    wrongCategoryDecision
      .validation_status,
    'INVALID_SCHEMA',
  );

  console.log(
    'PASS GT-VAL-006: provider category-preamble mismatch is rejected',
  );

  const missingValue =
    Buffer.from(
      fixtureBytes
        .toString('utf8')
        .replace(
          '2024-08-18,30,0,0,0,0',
          '2024-08-18,30,,0,0,0',
        ),
      'utf8',
    );

  const missingParsed =
    parseGoogleTrendsInterestOverTimeCsv(
      missingValue,
    );

  assert.equal(
    missingParsed.rows[0]
      .values[1]
      .relative_interest,
    null,
  );

  assert.notEqual(
    missingParsed.rows[0]
      .values[1]
      .relative_interest,
    0,
  );

  // GT-VAL-007b: the provider "<1" cell is a bound above zero, not a number and not missing.
  const belowOneParsed = parseGoogleTrendsInterestOverTimeCsv(Buffer.from(String(missingValue).replace('2024-08-18,30,,0,0,0', '2024-08-18,30,<1,0,0,0'), 'utf8'));
  assert.equal(belowOneParsed.rows[0].values[1].relative_interest, null);
  assert.equal(belowOneParsed.rows[0].values[1].relative_interest_bound, 'LESS_THAN_ONE');
  assert.equal(missingParsed.rows[0].values[1].relative_interest_bound, undefined);
  assert.throws(() => parseGoogleTrendsInterestOverTimeCsv(Buffer.from(String(missingValue).replace('2024-08-18,30,,0,0,0', '2024-08-18,30,<2,0,0,0'), 'utf8')), /not an integer/);
  console.log(
    'PASS GT-VAL-007: empty relative-interest cells remain null and are never coerced to zero',
  );

  const allZeroDecision =
    validate(
      replaceAllDataValues(
        fixtureBytes,
        '0',
      ),
    );

  assert.equal(
    allZeroDecision
      .validation_status,
    'LOW_DATA',
  );
  assert.equal(
    allZeroDecision
      .findings.some(
        (finding) =>
          finding.check_id ===
            'GT_ALL_ZERO' &&
          finding.severity ===
            'WARNING' &&
          !finding.passed,
      ),
    true,
  );
  assert.equal(
    allZeroDecision
      .checks_failed,
    0,
  );

  console.log(
    'PASS GT-VAL-009: structurally valid all-zero evidence resolves to visible LOW_DATA rather than silently VALID or fabricated NO_DATA',
  );

  const allMissingDecision =
    validate(
      replaceAllDataValues(
        fixtureBytes,
        '',
      ),
    );

  assert.equal(
    allMissingDecision
      .validation_status,
    'LOW_DATA',
  );
  assert.equal(
    allMissingDecision
      .findings.find(
        (finding) =>
          finding.check_id ===
          'GT_SIGNAL_DENSITY',
      ).severity,
    'WARNING',
  );
  assert.equal(
    allMissingDecision
      .findings.find(
        (finding) =>
          finding.check_id ===
          'GT_ALL_ZERO',
      ).passed,
    true,
  );

  console.log(
    'PASS GT-VAL-010: all-missing relative-interest evidence remains null and LOW_DATA without being mislabeled as all-zero or NO_DATA',
  );


  // Sanitized fixture variant: only the two observed provider labels change.
  const turkishBytes = Buffer.from(fixtureBytes.toString('utf8')
    .replace('Category: All categories', 'Kategori: Tüm kategoriler')
    .replace('\nWeek,', '\nHafta,'));
  const turkishBefore = Buffer.from(turkishBytes);
  const turkishParsed = parseGoogleTrendsInterestOverTimeCsv(turkishBytes);
  assert.equal(turkishParsed.category_label, 'Tüm kategoriler');
  assert.equal(turkishParsed.temporal_dimension, 'Week');
  assert.equal(turkishParsed.rows.length, 105);
  assert.deepEqual(turkishParsed.series.map((series) => series.query), EXPECTED_QUERIES);
  assert.ok(turkishParsed.series.every((series) => series.geography_label === 'Türkiye'));

  const expectedNativeRows = fixtureBytes.toString('utf8').trimEnd().split('\n')
    .slice(3).map((line) => {
      const [date, ...values] = line.split(',');
      return [date, ...values.map(Number)];
    });
  assert.deepEqual(turkishParsed.rows.map((row) => [row.period_start,
    ...row.values.map((value) => value.relative_interest)]), expectedNativeRows);
  const turkishValues = turkishParsed.rows.flatMap((row) => row.values);
  assert.equal(turkishValues.length, 525);
  assert.equal(turkishValues.filter((value) => value.relative_interest === 0).length, 423);
  assert.equal(turkishValues.filter((value) => value.relative_interest === null).length, 0);

  const turkishDecision = validate(turkishBytes);
  assert.equal(turkishDecision.validation_status, 'VALID');
  const categoryFinding = turkishDecision.findings.find((entry) => entry.check_id === 'GT_CATEGORY');
  assert.equal(categoryFinding.expected, 'All categories');
  assert.equal(categoryFinding.actual, 'Tüm kategoriler');
  assert.equal(categoryFinding.passed, true);
  assert.deepEqual(turkishBytes, turkishBefore);
  assert.equal(sha256(fixtureBytes), EXPECTED_SHA256);
  console.log('PASS GT-TR-001: observed Turkish weekly labels preserve native category, all 525 values/423 zeros and raw bytes');

  for (const [from, to] of [
    ['Kategori:', 'Catégorie:'],
    ['Hafta,', 'Gün,'],
    ['Hafta,', 'Semana,'],
  ]) {
    const unsupported = Buffer.from(turkishBytes.toString('utf8').replace(from, to));
    assert.throws(() => parseGoogleTrendsInterestOverTimeCsv(unsupported), GoogleTrendsCsvParseError);
    assert.equal(validate(unsupported).validation_status, 'INVALID_SCHEMA');
  }
  assert.equal(validate(turkishBytes, { expected_category_label: 'Plants' }).validation_status, 'INVALID_SCHEMA');
  for (const category of ['Bitkiler', 'Tüm Kategoriler']) {
    const otherCategory = Buffer.from(turkishBytes.toString('utf8').replace('Tüm kategoriler', category));
    assert.equal(parseGoogleTrendsInterestOverTimeCsv(otherCategory).category_label, category);
    const result = validate(otherCategory);
    assert.equal(result.validation_status, 'INVALID_SCHEMA');
    assert.equal(result.findings.find((entry) => entry.check_id === 'GT_CATEGORY').actual, category);
  }
  console.log('PASS GT-TR-002: unknown locale/schema labels and unverified categories are rejected without translation or inference');

  const wrongTurkishGeography = Buffer.from(turkishBytes.toString('utf8').replaceAll('(Türkiye)', '(TR)'));
  const wrongTurkishGeographyDecision = validate(wrongTurkishGeography);
  assert.equal(wrongTurkishGeographyDecision.validation_status, 'INVALID_SCHEMA');
  assert.equal(wrongTurkishGeographyDecision.validated_metadata.country_name, null);
  assert.equal(validate(turkishBytes, { expected_queries: ['unobserved query'] }).validation_status, 'QUERY_MISMATCH');
  assert.equal(validate(turkishBytes, { requested_date_start: '2024-08-25' }).validation_status, 'DATE_MISMATCH');
  const outOfRangeTurkish = Buffer.from(turkishBytes.toString('utf8').replace('2024-08-18,30,0,0,0,0', '2024-08-18,101,0,0,0,0'));
  assert.equal(validate(outOfRangeTurkish).validation_status, 'INVALID_SCHEMA');
  const missingTurkishValue = Buffer.from(turkishBytes.toString('utf8').replace('2024-08-18,30,0,0,0,0', '2024-08-18,30,,0,0,0'));
  const missingTurkishParsed = parseGoogleTrendsInterestOverTimeCsv(missingTurkishValue);
  assert.equal(missingTurkishParsed.rows[0].values[1].relative_interest, null);
  assert.equal(missingTurkishParsed.rows[0].values[2].relative_interest, 0);
  assert.equal(validate(missingTurkishValue).validation_status, 'VALID');
  assert.deepEqual(turkishBytes, turkishBefore);
  console.log('PASS GT-TR-003: Turkish scope/date/range mismatches remain visible and missing stays null, distinct from literal zero');
};

main();
