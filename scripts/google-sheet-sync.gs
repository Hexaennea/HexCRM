// Set HEXCRM_IMPORT_KEY in Script properties. Run hexCrmInstallSchedule once.
const HEXCRM = {
  URL: 'https://hexcrm-nine.vercel.app/api/import/leads',
  INVALID_URL: 'https://hexcrm-nine.vercel.app/api/import/invalid-leads',
  ID_COLUMNS: ['id', 'lead_id', 'leadgen_id'], // Sheet1's stable lead id (Meta's lead id), if present
  TIME_ZONE: 'Asia/Kolkata',
  HOUR: 7,
  BATCH: 200,
  SUMMARY: 'daily lead summary',
  FIELDS: ['created_time', 'ad_name', 'full_name', 'phone_number', 'email', 'city', 'post_code']
};

function hexCrmInstallSchedule() {
  hexCrmRemoveSchedule();
  ScriptApp.newTrigger('hexCrmDailyJob').timeBased()
    .atHour(HEXCRM.HOUR).everyDays(1).inTimezone(HEXCRM.TIME_ZONE).create();
}

function hexCrmRemoveSchedule() {
  const handlers = ['exportYesterdayLeads', 'hexCrmDailyJob', 'hexCrmSync', 'hexCrmRetry'];
  for (const trigger of ScriptApp.getProjectTriggers()) {
    if (handlers.includes(trigger.getHandlerFunction()) &&
        trigger.getEventType() === ScriptApp.EventType.CLOCK) {
      ScriptApp.deleteTrigger(trigger);
    }
  }
}

// Install one daily trigger on this entry point.
function hexCrmDailyJob() {
  runLeadJob_(false);
}

function hexCrmTest() {
  runLeadJob_(true);
}

function yesterdayForLeads_() {
  const today = Utilities.formatDate(new Date(), HEXCRM.TIME_ZONE, 'yyyy-MM-dd');
  const [year, month, date] = today.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, date - 1)).toISOString().slice(0, 10);
}

function runLeadJob_(dryRun) {
  const lock = LockService.getDocumentLock();
  lock.waitLock(30000);
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const day = yesterdayForLeads_();
    const report = dryRun ? null : dailyReport_(ss, day);
    if (report && report.done && report.invalid.done) {
      console.log('Already completed for ' + day);
      return;
    }

    let data;
    try {
      data = hexCrmExportForDate_(ss, day);
      if (!data || data.day !== day || !Array.isArray(data.headers) ||
          !Array.isArray(data.proper) || !Array.isArray(data.invalid)) {
        throw new Error('Incomplete export for ' + day + '. Check hexCrmExportForDate_ in the project.');
      }
    } catch (error) {
      if (report) {
        if (!report.done) report.save(null, 'Export failed', error.message);
        if (!report.invalid.done) report.saveInvalid('Export failed', error.message);
      }
      throw error;
    }

    // Proper and invalid leads are imported independently: each keeps its own status and
    // progress, so a failure in one never makes the other run again.
    const failures = [];
    if (!report || !report.done) {
      try {
        hexCrmSync({ day, report, dryRun, data });
      } catch (error) {
        if (report) report.save(null, 'CRM failed', error.message);
        failures.push('Proper leads: ' + error.message);
      }
    }
    if (!report || !report.invalid.done) {
      try {
        hexCrmSyncInvalid_({ day, report, dryRun, data });
      } catch (error) {
        if (report) report.saveInvalid('CRM failed', error.message);
        failures.push('Invalid leads: ' + error.message);
      }
    }
    if (failures.length) throw new Error(failures.join(' | '));
  } finally {
    lock.releaseLock();
  }
}

// Manual runs of this function refresh the two tabs only.
function exportYesterdayLeads() {
  const lock = LockService.getDocumentLock();
  lock.waitLock(30000);
  try {
    return hexCrmExportForDate_(SpreadsheetApp.getActiveSpreadsheet(), yesterdayForLeads_());
  } finally {
    lock.releaseLock();
  }
}

function hexCrmSync(context) {
  if (!context || !context.data || context.data.day !== context.day) {
    throw new Error('Run hexCrmDailyJob to export and then sync.');
  }
  const { day, report, dryRun, data } = context;
  const props = PropertiesService.getScriptProperties();
  const leads = data.proper.map((row, index) => {
    const lead = { row: index + 2 };
    data.headers.forEach((field, column) => {
      lead[field] = row[column].trim();
    });
    if (data.idColumn && data.properIds && data.properIds[index]) lead.id = data.properIds[index];
    return lead;
  });

  const counts = report ? report.counts : { created: 0, duplicates: 0, skipped: 0 };
  if (report) {
    // Match the old script's sent marker during migration.
    if (props.getProperty('HEXCRM_LAST_DATE') === day && !report.started) {
      report.save(data, 'Previously sent', 'Earlier version sent this date. Counts unavailable.', true);
      return;
    }
    // Resume only if confirmed batches still correspond to the same leads.
    const identity = leads.map(lead => data.headers.slice(0, 7).map(field => lead[field]));
    const fingerprint = Utilities.base64EncodeWebSafe(
      Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, JSON.stringify(identity))
    );
    if (report.processed && report.fingerprint !== fingerprint) {
      report.save(null, 'Review required', 'Source changed after a confirmed batch. Review confirmed leads in the CRM.');
      return;
    }
    report.fingerprint = fingerprint;
    report.save(data, 'Syncing', '');
  }

  const key = (props.getProperty('HEXCRM_IMPORT_KEY') || '').trim();
  if (leads.length && !key) throw new Error('Set HEXCRM_IMPORT_KEY in Script properties.');
  const start = report ? report.processed : 0;
  for (let i = start; i < leads.length; i += HEXCRM.BATCH) {
    const batch = leads.slice(i, i + HEXCRM.BATCH);
    const result = hexCrmSend_(key, batch, dryRun);
    counts.created += result.created;
    counts.duplicates += result.duplicates;
    counts.skipped += result.skipped;
    if (report) {
      report.processed += batch.length;
      report.save(data, 'Syncing', '');
    }
  }
  const summary = 'Total ' + (leads.length + data.invalid.length) +
    ', proper ' + leads.length + ', invalid ' + data.invalid.length +
    ', created ' + counts.created + ', duplicates ' + counts.duplicates +
    ', skipped ' + counts.skipped;
  if (report) {
    report.save(data, 'Completed', '');
    props.setProperty('HEXCRM_LAST_DATE', day);
  }
  console.log((dryRun ? 'TEST - would process: ' : '') + summary);
}

function hexCrmExportForDate_(ss, day) {
  const source = ss.getSheetByName('Sheet1');
  if (!source) throw new Error('Missing Sheet1.');
  const [head, ...rows] = source.getDataRange().getDisplayValues();
  const names = head.map(value => value.trim().toLowerCase());
  const indexes = HEXCRM.FIELDS.map(field => {
    const index = names.indexOf(field);
    if (index < 0) throw new Error('Missing Sheet1 column: ' + field);
    return index;
  });
  const headers = [...HEXCRM.FIELDS, 'state'];
  const idIndex = HEXCRM.ID_COLUMNS.map(name => names.indexOf(name)).find(index => index >= 0);
  const proper = [];
  const invalid = [];
  const properIds = [];
  const invalidIds = [];
  const invalidReasons = [];
  const states = new Map();
  let skippedTimestamps = 0;
  for (const sourceRow of rows) {
    // Preserve the original calendar date even when the source includes an offset.
    const match = /^(\d{4}-\d{2}-\d{2})(?:T|\s|$)/.exec(sourceRow[indexes[0]].trim());
    if (!match) {
      if (sourceRow.some(value => value.trim())) skippedTimestamps++;
      continue;
    }
    if (match[1] !== day) continue;
    const row = indexes.map(index => sourceRow[index]);
    const phone = row[3].trim().replace(/^p:\s*/i, '').replace(/[\s()-]/g, '');
    const mobile = /^(?:\+91|0091|91|0)?([6-9]\d{9})$/.exec(phone);
    const pin = row[6].trim().replace(/^z:\s*/i, '');
    const validPin = /^[1-9]\d{5}$/.test(pin);
    if (!states.has(pin)) states.set(pin, validPin ? getStateFromPincode_(pin) : 'Invalid PIN');
    if (states.get(pin) === 'Lookup Failed') {
      throw new Error('PIN lookup failed for ' + pin + '. Retry the daily job.');
    }
    row.push(states.get(pin));
    const sourceId = sourceLeadId_(sourceRow, idIndex, indexes);
    if (mobile && validPin) {
      row[3] = '+91' + mobile[1];
      row[6] = pin;
      proper.push(row);
      properIds.push(sourceId);
    } else {
      invalid.push(row);
      invalidIds.push(sourceId);
      invalidReasons.push([
        !phone ? 'Missing phone number' : mobile ? '' : 'Invalid phone number',
        !pin ? 'Missing postcode' : validPin ? '' : 'Invalid postcode'
      ].filter(Boolean).join('; '));
    }
  }
  refreshLeadTab_(ss, 'proper lead', headers, proper);
  refreshLeadTab_(ss, 'invalid data lead', headers, invalid);
  SpreadsheetApp.flush();
  console.log('Export completed for ' + day + '. Proper: ' + proper.length +
    ', invalid: ' + invalid.length + ', source rows without a readable date: ' + skippedTimestamps);
  return { day, headers, proper, invalid, properIds, invalidIds, invalidReasons, idColumn: idIndex !== undefined };
}

// The Sheet's stable lead id: Sheet1's id column (Meta's lead id) when it has one. Without it,
// a fingerprint of the lead's original values (never the row number, which changes).
function sourceLeadId_(sourceRow, idIndex, indexes) {
  if (idIndex !== undefined && sourceRow[idIndex].trim()) return sourceRow[idIndex].trim().replace(/^l:\s*/i, '');
  const values = indexes.map(index => sourceRow[index].trim());
  return 'sheet:' + Utilities.base64EncodeWebSafe(
    Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, JSON.stringify(values))).slice(0, 32);
}

// Sends the "invalid data lead" rows to HEX CRM's Invalid Leads queue, in batches, with its
// own progress in the daily summary (columns 13-19).
function hexCrmSyncInvalid_(context) {
  const { day, report, dryRun, data } = context;
  const inv = report ? report.invalid : { processed: 0, fingerprint: '', counts: { created: 0, duplicates: 0, skipped: 0 } };
  const leads = data.invalid.map((row, index) => {
    const lead = { row: index + 2, source_id: data.invalidIds[index], reasons: data.invalidReasons[index] };
    data.headers.forEach((field, column) => {
      lead[field] = row[column]; // as received: the CRM keeps the original phone and postcode
    });
    return lead;
  });
  const fingerprint = Utilities.base64EncodeWebSafe(
    Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, JSON.stringify(data.invalidIds)));
  if (report) {
    if (inv.processed && inv.fingerprint !== fingerprint) {
      report.saveInvalid('Review required', 'Invalid rows changed after a confirmed batch. Review Invalid Leads in the CRM.');
      return;
    }
    inv.fingerprint = fingerprint;
    report.saveInvalid('Syncing', '');
  }
  const key = (PropertiesService.getScriptProperties().getProperty('HEXCRM_IMPORT_KEY') || '').trim();
  if (leads.length && !key) throw new Error('Set HEXCRM_IMPORT_KEY in Script properties.');
  for (let i = inv.processed; i < leads.length; i += HEXCRM.BATCH) {
    const batch = leads.slice(i, i + HEXCRM.BATCH);
    const result = hexCrmSend_(key, batch, dryRun, HEXCRM.INVALID_URL);
    inv.counts.created += result.created;
    inv.counts.duplicates += result.duplicates;
    inv.counts.skipped += result.skipped;
    inv.processed += batch.length;
    if (report) report.saveInvalid('Syncing', '');
  }
  if (report) report.saveInvalid('Completed', '');
  console.log((dryRun ? 'TEST - would process: ' : '') + 'Invalid leads ' + leads.length +
    ', created ' + inv.counts.created + ', duplicates ' + inv.counts.duplicates + ', skipped ' + inv.counts.skipped);
}

function getStateFromPincode_(pin) {
  const cache = CacheService.getScriptCache();
  const key = 'PIN_STATE_' + pin;
  const cached = cache.get(key);
  if (cached) return cached;
  try {
    const response = UrlFetchApp.fetch('https://api.postalpincode.in/pincode/' + pin,
      { muteHttpExceptions: true });
    if (response.getResponseCode() !== 200) return 'Lookup Failed';
    const body = JSON.parse(response.getContentText());
    const result = Array.isArray(body) ? body[0] : body;
    if (!result || result.Status !== 'Success' || !Array.isArray(result.PostOffice)) return 'Not Found';
    const states = [...new Set(result.PostOffice.map(office => office.State).filter(Boolean))];
    if (states.length !== 1) return states.length ? 'Multiple States' : 'Not Found';
    cache.put(key, states[0], 21600);
    return states[0];
  } catch (error) {
    return 'Lookup Failed';
  }
}

function hexCrmSend_(key, leads, dryRun, url) {
  const response = UrlFetchApp.fetch(url || HEXCRM.URL, {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + key },
    payload: JSON.stringify({ leads, dryRun }),
    muteHttpExceptions: true
  });
  const code = response.getResponseCode();
  if (code !== 200) throw new Error('HEX CRM returned HTTP ' + code + '. Check CRM before retrying.');
  const body = JSON.parse(response.getContentText());
  const totals = [body.created, body.duplicates, body.skipped];
  if (!totals.every(n => Number.isInteger(n) && n >= 0) ||
      body.created + body.duplicates + body.skipped !== leads.length) {
    throw new Error('Unconfirmed CRM counts. Check CRM before retrying.');
  }
  return body;
}

function dailyReport_(ss, day) {
  const sheet = ss.getSheetByName(HEXCRM.SUMMARY) || ss.insertSheet(HEXCRM.SUMMARY);
  if (sheet.getMaxColumns() < 19) sheet.insertColumnsAfter(sheet.getMaxColumns(), 19 - sheet.getMaxColumns());
  const headers = ['Lead date', 'Last run (IST)', 'Total records', 'Proper leads', 'Invalid leads',
    'App sync count', 'Duplicates', 'Skipped', 'Status', 'Details', 'Confirmed rows', 'Source fingerprint',
    'Invalid import status', 'Invalid created', 'Invalid duplicates', 'Invalid skipped', 'Invalid details',
    'Invalid confirmed rows', 'Invalid fingerprint'];
  if (!sheet.getLastRow()) {
    sheet.appendRow(headers);
    sheet.setFrozenRows(1);
    sheet.hideColumns(11, 2);
    sheet.hideColumns(18, 2);
  } else if (sheet.getLastColumn() < headers.length) {
    // an existing summary from before invalid-lead imports: add the new columns
    writeRows_(sheet, 1, [headers]);
    sheet.hideColumns(18, 2);
  }
  const last = sheet.getLastRow();
  const dates = last > 1 ? sheet.getRange(2, 1, last - 1, 1).getDisplayValues() : [];
  const index = dates.findIndex(row => row[0] === day);
  const line = index < 0 ? last + 1 : index + 2;
  const old = index < 0 ? [] : sheet.getRange(line, 1, 1, headers.length).getValues()[0];
  let totals = old.length ? old.slice(2, 5) : ['', '', ''];
  const invalid = {
    done: old[12] === 'Completed',
    status: old[12] || '', details: old[16] || '',
    processed: Number(old[17] || 0),
    fingerprint: old[18] || '',
    counts: { created: Number(old[13] || 0), duplicates: Number(old[14] || 0), skipped: Number(old[15] || 0) }
  };
  const report = {
    done: ['Completed', 'Previously sent'].includes(old[8]),
    started: Boolean(old[11]),
    processed: Number(old[10] || 0),
    fingerprint: old[11] || '',
    counts: { created: Number(old[5] || 0), duplicates: Number(old[6] || 0), skipped: Number(old[7] || 0) },
    invalid,
    status: old[8] || '', details: old[9] || '', unknown: old.length > 0 && old[5] === '',
    save(data, status, details, unknown = false) {
      if (data) totals = [data.proper.length + data.invalid.length, data.proper.length, data.invalid.length];
      this.status = status; this.details = details; this.unknown = unknown;
      write();
    },
    saveInvalid(status, details) {
      invalid.status = status; invalid.details = details;
      write();
    }
  };
  function write() {
    const counts = report.unknown ? ['', '', ''] : [report.counts.created, report.counts.duplicates, report.counts.skipped];
    const row = [day, runTime_(), ...totals, ...counts, report.status, report.details, report.processed, report.fingerprint,
      invalid.status, invalid.counts.created, invalid.counts.duplicates, invalid.counts.skipped, invalid.details,
      invalid.processed, invalid.fingerprint];
    writeRows_(sheet, line, [row]);
    SpreadsheetApp.flush();
  }
  return report;
}

function runTime_() {
  return Utilities.formatDate(new Date(), HEXCRM.TIME_ZONE, 'yyyy-MM-dd HH:mm:ss');
}

function writeRows_(sheet, start, rows) {
  if (!rows.length) return;
  const extra = start + rows.length - 1 - sheet.getMaxRows();
  if (extra > 0) sheet.insertRowsAfter(sheet.getMaxRows(), extra);
  const safe = rows.map(row => row.map(value =>
    typeof value === 'string' && /^[=']/.test(value) ? "'" + value : value));
  const range = sheet.getRange(start, 1, rows.length, rows[0].length);
  range.setNumberFormat('@').setValues(safe);
}

function refreshLeadTab_(ss, name, headers, rows) {
  const sheet = ss.getSheetByName(name) || ss.insertSheet(name);
  const oldCount = Math.max(0, sheet.getLastRow() - 1);
  const current = sheet.getRange(1, 1, 1, headers.length).getDisplayValues()[0];
  if (current.some((value, i) => value !== headers[i])) writeRows_(sheet, 1, [headers]);
  writeRows_(sheet, 2, rows);
  if (oldCount > rows.length) {
    sheet.getRange(rows.length + 2, 1, oldCount - rows.length, headers.length).clearContent();
  }
}
