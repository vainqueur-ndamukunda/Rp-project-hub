/**
 * Minimal RFC 4180 CSV parser (quoted fields, escaped quotes "" and CRLF/LF).
 * Returns rows as header->value maps. Rejects malformed quoting.
 */
export function parseCsv(input: string): { headers: string[]; rows: Record<string, string>[] } {
  const text = input.replace(/^\uFEFF/, '');
  const records: string[][] = [];
  let field = '';
  let record: string[] = [];
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      if (field.length > 0) throw new Error('Unexpected quote inside unquoted CSV field');
      inQuotes = true;
    } else if (ch === ',') {
      record.push(field.trim());
      field = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      record.push(field.trim());
      if (!record.every((v) => v === '')) records.push(record);
      record = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (inQuotes) throw new Error('Unclosed quoted CSV field');
  record.push(field.trim());
  if (!record.every((v) => v === '')) records.push(record);

  const headerRow = records[0];
  if (!headerRow) throw new Error('CSV file is empty');
  const headers = headerRow.map((h) => h.trim().toLowerCase());
  const required = ['registration_number', 'full_name', 'institutional_email', 'academic_year_label'];
  for (const h of required) {
    if (!headers.includes(h)) throw new Error(`Missing required CSV column: ${h}`);
  }
  if (!headers.includes('academic_offering_id') && !headers.includes('technology_code') && !headers.includes('programme_code')) {
    throw new Error('CSV must include academic_offering_id, technology_code, or programme_code');
  }

  const rows = records.slice(1).map((values) => {
    if (values.length !== headers.length) {
      throw new Error(`CSV row has ${values.length} columns, expected ${headers.length}`);
    }
    const row: Record<string, string> = {};
    headers.forEach((h, idx) => {
      row[h] = values[idx] ?? '';
    });
    return row;
  });
  return { headers, rows };
}
