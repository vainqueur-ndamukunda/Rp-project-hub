import { describe, expect, it } from 'vitest';
import { parseCsv } from './csv.util';

describe('parseCsv', () => {
  const header = 'registration_number,full_name,institutional_email,academic_year_label,technology_code,qualification_level_code';

  it('parses simple rows into header maps', () => {
    const result = parseCsv(
      `${header}\nREG-001,Jane Doe,jane@example.test,2026/2027,ELT,BTECH\n`,
    );
    expect(result.rows).toEqual([
      {
        registration_number: 'REG-001',
        full_name: 'Jane Doe',
        institutional_email: 'jane@example.test',
        academic_year_label: '2026/2027',
        technology_code: 'ELT',
        qualification_level_code: 'BTECH',
      },
    ]);
  });

  it('supports quoted commas and escaped quotes', () => {
    const result = parseCsv(`${header}\nREG-002,"Doe, ""Jane""",jane@example.test,2026/2027,ELT,BTECH`);
    expect(result.rows[0]?.full_name).toBe('Doe, "Jane"');
  });

  it('rejects missing required columns and malformed quotes', () => {
    expect(() => parseCsv('registration_number,full_name\n1,A')).toThrow(/Missing required CSV column/);
    expect(() => parseCsv(`${header}\nREG-003,"unclosed,jane@example.test`)).toThrow(/Unclosed quoted/);
  });
});
