const ExcelJS = require('exceljs');

const EXPORT_FORMATS = new Set(['csv', 'xlsx', 'json']);

const normalizeExportFormat = (format) => {
  const normalized = String(format || 'xlsx').trim().toLowerCase();
  return EXPORT_FORMATS.has(normalized) ? normalized : 'xlsx';
};

const getExportContentType = (format) => {
  if (format === 'csv') return 'text/csv; charset=utf-8';
  if (format === 'json') return 'application/json; charset=utf-8';
  return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
};

const escapeCsvValue = (value) => {
  const text = value === undefined || value === null ? '' : String(value);
  return `"${text.replace(/"/g, '""')}"`;
};

const normalizePhone = (value) => {
  const raw = String(value || '').split('@')[0].replace(/[^0-9]/g, '');
  if (raw.length < 7) return '';
  // 10+ digits: last-10 local number (existing dedupe behavior).
  // 7-9 digits: keep whole — a saved contact's number must never silently vanish from export.
  return raw.length >= 10 ? raw.slice(-10) : raw;
};

const isLikelyInvalidPhone = (phone) => {
  if (!phone || phone.length < 7 || phone.length > 10) return true;
  if (/^0+$/.test(phone)) return true;
  if (/^(\d)\1+$/.test(phone)) return true;
  return false;
};

const cleanContactName = (value) => String(value || '').replace(/\s+/g, ' ').trim();

const isUsableContactName = (value) => {
  const name = cleanContactName(value);
  if (!name) return false;
  const digits = name.replace(/[^0-9]/g, '');
  return !(digits.length >= 10 && digits === name);
};

const normalizeContactExportRows = (rows = [], { requireName = false } = {}) => {
  const byPhone = new Map();
  let invalidPhones = 0;
  let duplicatePhones = 0;
  let skippedNames = 0;
  let loggedSamples = 0;

  for (const row of rows) {
    const phone = normalizePhone(row.phone || row.Phone || row.jid);
    if (!phone) {
      invalidPhones++;
      if (loggedSamples < 3) {
        console.log('[ExportNormalize][InvalidPhone]', {
          inputPhone: row.phone || row.Phone || row.jid,
          reason: 'empty_after_normalize'
        });
        loggedSamples++;
      }
      continue;
    }
    if (isLikelyInvalidPhone(phone)) {
      invalidPhones++;
      if (loggedSamples < 3) {
        console.log('[ExportNormalize][InvalidPhone]', {
          inputPhone: row.phone || row.Phone || row.jid,
          normalizedPhone: phone,
          reason: 'isLikelyInvalidPhone'
        });
        loggedSamples++;
      }
      continue;
    }

    const name = cleanContactName(row.name || row.Name);
    if (requireName && !isUsableContactName(name)) { skippedNames++; continue; }

    const finalName = name || 'Unknown';

    if (loggedSamples < 5) {
      console.log('[ExportNormalize][Sample]', {
        inputPhone: row.phone || row.Phone || row.jid,
        normalizedPhone: phone,
        inputName: row.name || row.Name,
        normalizedName: finalName,
        source: row.group || ''
      });
      loggedSamples++;
    }

    const existing = byPhone.get(phone);
    if (existing) {
      duplicatePhones++;
      if (finalName !== 'Unknown' && (existing.name === 'Unknown' || !existing.name)) existing.name = finalName;
      if (row.group && !String(existing.group || '').split('; ').includes(row.group)) {
        existing.group = existing.group ? `${existing.group}; ${row.group}` : row.group;
      }
      const rowSource = cleanContactName(row.source || row.group || row.Group);
      if (rowSource && !String(existing.source || '').split('; ').includes(rowSource)) {
        existing.source = existing.source ? `${existing.source}; ${rowSource}` : rowSource;
      }
      if (!existing.dateAdded && (row.dateAdded || row.createdAt || row.scrapedAt)) {
        existing.dateAdded = row.dateAdded || row.createdAt || row.scrapedAt;
      }
      continue;
    }

    const rawDigits = String(row.phone || row.Phone || row.jid || '').split('@')[0].replace(/[^0-9]/g, '');
    byPhone.set(phone, {
      name: finalName,
      phone,
      // Country code: explicit prefix when the source carried >10 digits;
      // +91 for plain 10-digit local numbers; blank for short numbers.
      countryCode: rawDigits.length > 10 ? '+' + rawDigits.slice(0, rawDigits.length - 10) : (rawDigits.length === 10 ? '+91' : ''),
      source: cleanContactName(row.source || row.group || row.Group) || 'WhatsApp Contacts',
      group: cleanContactName(row.group || row.Group) || 'WhatsApp Contacts',
      dateAdded: row.dateAdded || row.createdAt || row.scrapedAt || ''
    });
  }

  const exportRows = Array.from(byPhone.values());
  const withNames = exportRows.filter(r => r.name && r.name !== 'Unknown').length;
  const withoutNames = exportRows.length - withNames;
  return {
    rows: exportRows,
    stats: {
      totalInput: rows.length,
      totalExported: exportRows.length,
      totalValid: exportRows.length,
      totalInvalid: invalidPhones,
      duplicatesRemoved: duplicatePhones,
      skippedNames,
      withNames,
      withoutNames
    }
  };
};

const toCsv = (rows) => {
  const headers = ['Serial Number', 'Contact Name', 'Phone Number', 'Country Code', 'Source', 'Date Added'];
  const lines = [headers.map(escapeCsvValue).join(',')];
  rows.forEach((row, idx) => {
    lines.push([
      escapeCsvValue(idx + 1),
      escapeCsvValue(row.name ?? ''),
      escapeCsvValue(row.phone ?? ''),
      escapeCsvValue(row.countryCode || ''),
      escapeCsvValue(row.source || row.group || 'WhatsApp Contacts'),
      escapeCsvValue(row.dateAdded ? String(row.dateAdded).slice(0, 10) : '')
    ].join(','));
  });
  return '\uFEFF' + lines.join('\n');
};

const buildContactMap = (contacts = []) => {
  const map = new Map();
  for (const contact of contacts) {
    if (!contact?.phone) continue;
    if (!map.has(contact.phone) || contact.name) {
      map.set(contact.phone, contact);
    }
  }
  return map;
};

const buildGroupScrapeRows = (scrapes = [], contacts = []) => {
  const contactMap = buildContactMap(contacts);
  const rowsByPhone = new Map();

  for (const scrape of scrapes) {
    const groupName = scrape.groupName || scrape.groupSubject || '';
    const groupJid = scrape.groupJid || '';

    for (const member of scrape.participants || []) {
      const rawPhone = member.phone || (member.jid ? member.jid.split('@')[0] : '');
      const phone = normalizePhone(rawPhone);
      const jid = String(member.jid || '').trim();
      const rowKey = phone || jid;
      if (!rowKey) continue;

      const savedContact = phone ? contactMap.get(phone) : null;
      const existing = rowsByPhone.get(rowKey);
      if (existing) {
        if (groupName && !existing.group.split('; ').includes(groupName)) {
          existing.group = existing.group ? `${existing.group}; ${groupName}` : groupName;
        }
        continue;
      }

      rowsByPhone.set(rowKey, {
        name: (savedContact?.name || member.name || '').trim(),
        phone,
        group: groupName,
        source: groupName || 'Group Scrape',
        dateAdded: scrape.createdAt || savedContact?.createdAt || ''
      });
    }
  }

  return Array.from(rowsByPhone.values());
};

const sendContactExport = async (res, rows, { format = 'xlsx', filenameBase = 'contacts', requireName = false } = {}) => {
  const normalizedFormat = normalizeExportFormat(format);
  const filename = `${filenameBase}.${normalizedFormat}`;
  const { rows: exportRows, stats } = normalizeContactExportRows(rows, { requireName });

  console.log('[ExportStats]', JSON.stringify({
    filenameBase,
    format: normalizedFormat,
    totalInput: stats.totalInput,
    totalExported: stats.totalExported,
    totalValid: stats.totalValid,
    totalInvalid: stats.totalInvalid,
    duplicatesRemoved: stats.duplicatesRemoved,
    withNames: stats.withNames,
    withoutNames: stats.withoutNames
  }, null, 2));

  res.setHeader('Content-Type', getExportContentType(normalizedFormat));
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  // Never serve a stale cached export: every download must reflect the contacts saved right now.
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.setHeader('X-Export-Count', String(stats.totalExported));
  res.setHeader('X-Export-Total-Input', String(stats.totalInput));

  const finalRows = exportRows.map((r, i) => ({
    serialNumber: i + 1,
    name: r.name || 'Unknown',
    phone: r.phone,
    countryCode: r.countryCode || '',
    source: r.source || r.group || 'WhatsApp Contacts',
    dateAdded: r.dateAdded ? new Date(r.dateAdded).toISOString().slice(0, 10) : '',
    group: r.group || ''
  }));

  try {
    if (normalizedFormat === 'json') {
      return res.send(JSON.stringify({ success: true, ...stats, contacts: finalRows }, null, 2));
    }

    if (normalizedFormat === 'csv') {
      return res.send(toCsv(finalRows));
    }

    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Contacts');

    const summarySheet = wb.addWorksheet('Summary');
    summarySheet.columns = [
      { header: 'Metric', key: 'metric', width: 30 },
      { header: 'Value', key: 'value', width: 20 }
    ];
    summarySheet.getRow(1).font = { bold: true };
    summarySheet.addRow({ metric: 'Total Contacts Found', value: stats.totalInput });
    summarySheet.addRow({ metric: 'Total Valid Contacts', value: stats.totalValid });
    summarySheet.addRow({ metric: 'Total Invalid Contacts', value: stats.totalInvalid });
    summarySheet.addRow({ metric: 'Total Duplicates Removed', value: stats.duplicatesRemoved });
    summarySheet.addRow({ metric: 'Contacts With Names', value: stats.withNames || 0 });
    summarySheet.addRow({ metric: 'Contacts Without Names', value: stats.withoutNames || 0 });
    summarySheet.addRow({ metric: 'Generated At', value: new Date().toISOString() });

    ws.columns = [
      { header: 'Serial Number', key: 'serialNumber', width: 14 },
      { header: 'Contact Name', key: 'name', width: 30 },
      { header: 'Phone Number', key: 'phone', width: 20 },
      { header: 'Country Code', key: 'countryCode', width: 14 },
      { header: 'Source', key: 'source', width: 24 },
      { header: 'Date Added', key: 'dateAdded', width: 14 }
    ];
    ws.getRow(1).font = { bold: true };
    ws.addRows(finalRows);

    await wb.xlsx.write(res);
    return res.end();
  } catch (err) {
    console.error('[sendContactExport] Error generating export', {
      format: normalizedFormat,
      rowCount: exportRows.length,
      error: err.message,
      stack: err.stack
    });
    if (!res.headersSent) {
      res.status(500).json({ success: false, message: `Export generation failed: ${err.message}` });
    }
  }
};

module.exports = {
  buildGroupScrapeRows,
  cleanContactName,
  isUsableContactName,
  normalizeContactExportRows,
  normalizePhone,
  normalizeExportFormat,
  sendContactExport
};
