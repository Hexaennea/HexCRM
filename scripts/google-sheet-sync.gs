// Set the CRM Script Properties and run hexCrmInstallSchedule once.
const HEXCRM = {
  INVALID_URL_PROPERTY: 'HEXCRM_INVALID_IMPORT_URL',
  URL: 'https://hexcrm-nine.vercel.app/api/import/leads',
  TIME_ZONE: 'Asia/Kolkata',
  STATUS_COLUMN: 20,
  STATUS_HEADER: 'Migrated to CRM',
  BATCH: 200,
  SUMMARY: 'daily lead summary',
  FIELDS: ['created_time', 'ad_name', 'full_name', 'phone_number', 'email', 'city', 'post_code']
};

function hexCrmInstallSchedule() {
  hexCrmRemoveSchedule();
  ScriptApp.newTrigger('hexCrmDailyJob').timeBased().everyMinutes(1).create();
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

function hexCrmDailyJob() {
  runPendingCrmJob_('live');
}

function hexCrmTest() {
  runPendingCrmJob_('test');
}

function exportPendingLeads() {
  runPendingCrmJob_('export');
}

function runPendingCrmJob_(mode) {
  const lock = LockService.getDocumentLock();
  if (!lock.tryLock(1000)) return;
  try {
    const startedAt = Date.now();
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const source = ss.getSheetByName('Sheet1');
    if (!source) throw new Error('Missing Sheet1.');
    const data = readPendingLeads_(source);
    if (mode === 'export' || data.pending.length || data.missingIds) {
      refreshLeadTab_(ss, 'proper lead', data.headers, data.proper.map(item => item.row));
      refreshLeadTab_(ss, 'invalid data lead', data.headers, data.invalid.map(item => item.row));
      SpreadsheetApp.flush();
    }
    if (mode === 'live' && !data.pending.length) {
      const summary = ss.getSheetByName(HEXCRM.SUMMARY);
      if (summary && summary.getLastRow()) ensureCrmTotalColumn_(summary);
    }
    if (mode === 'export' || !data.pending.length) {
      if (data.missingIds) console.log('Pending rows with missing or repeated Sheet1 id: ' + data.missingIds);
      return;
    }

    const props = PropertiesService.getScriptProperties();
    const key = (props.getProperty('HEXCRM_IMPORT_KEY') || '').trim();
    if (!key) throw new Error('Set HEXCRM_IMPORT_KEY in Script properties.');
    const invalidUrl = (props.getProperty(HEXCRM.INVALID_URL_PROPERTY) || '').trim();
    const dryRun = mode === 'test';
    const stats = {
      proper: { created: 0, duplicates: 0, skipped: 0 },
      invalid: { created: 0, duplicates: 0, skipped: 0 }
    };
    const errors = [];
    for (const [type, url] of [['proper', HEXCRM.URL], ['invalid', invalidUrl]]) {
      const items = data[type];
      if (!items.length) continue;
      if (!/^https:\/\//i.test(url) || (type === 'invalid' && url === HEXCRM.URL)) {
        errors.push('Set HEXCRM_INVALID_IMPORT_URL to the separate HTTPS endpoint.');
        continue;
      }
      try {
        for (let i = 0; i < items.length && Date.now() - startedAt < 230000; i += HEXCRM.BATCH) {
          const batch = items.slice(i, i + HEXCRM.BATCH);
          importPendingBatch_(source, data, url, key, batch, dryRun, stats[type], startedAt);
        }
      } catch (error) {
        errors.push(type + ': ' + error.message);
      }
    }
    const details = errors.concat(data.missingIds
      ? ['Rows with missing or repeated Sheet1 id: ' + data.missingIds] : []).join(' | ');
    if (!dryRun) {
      savePendingCrmSummary_(ss, stats, details);
      for (const item of data.pending) {
        if (data.states.has(item.pin)) item.row[7] = data.states.get(item.pin);
      }
      refreshLeadTab_(ss, 'proper lead', data.headers, data.proper.map(item => item.row));
      refreshLeadTab_(ss, 'invalid data lead', data.headers, data.invalid.map(item => item.row));
    }
    console.log(JSON.stringify({ mode, stats, details }));
    if (errors.length) throw new Error(errors.join(' | '));
  } finally {
    try {
      SpreadsheetApp.flush();
    } finally {
      lock.releaseLock();
    }
  }
}

function readPendingLeads_(source) {
  const [head, ...rows] = source.getDataRange().getDisplayValues();
  const names = head.map(value => value.trim().toLowerCase());
  const status = HEXCRM.STATUS_COLUMN - 1;
  if (names[status] !== HEXCRM.STATUS_HEADER.toLowerCase()) {
    throw new Error('Set Sheet1 column T header to ' + HEXCRM.STATUS_HEADER + '.');
  }
  const idIndex = names.indexOf('id');
  if (idIndex < 0) throw new Error('Missing Sheet1 id column.');
  const indexes = HEXCRM.FIELDS.map(field => {
    const index = names.indexOf(field);
    if (index < 0) throw new Error('Missing Sheet1 column: ' + field);
    return index;
  });
  const headers = [...HEXCRM.FIELDS, 'state'];
  const proper = [];
  const invalid = [];
  const pending = [];
  const states = new Map();
  const ids = new Map();
  for (const row of rows) {
    const id = row[idIndex].trim();
    if (id) ids.set(id, (ids.get(id) || 0) + 1);
  }

  let missingIds = 0;
  for (const [index, sourceRow] of rows.entries()) {
    if (sourceRow[status].trim()) continue;
    const id = sourceRow[idIndex].trim();
    const row = indexes.map(column => sourceRow[column]);
    if (!id && !row.some(value => value.trim())) continue;
    if (!id || ids.get(id) !== 1) {
      missingIds++;
      continue;
    }
    const phone = row[3].trim().replace(/^p:\s*/i, '').replace(/[\s()-]/g, '');
    const mobile = /^(?:\+91|0091|91|0)?([6-9]\d{9})$/.exec(phone);
    const pin = row[6].trim().replace(/^z:\s*/i, '');
    const validPin = /^[1-9]\d{5}$/.test(pin);
    const reasons = [];
    if (!mobile) reasons.push('invalid_phone');
    if (!validPin) reasons.push('invalid_post_code');
    // Resolve state only when preparing a batch, so large backlogs stay bounded.
    row.push(validPin ? '' : 'Invalid PIN');
    if (!reasons.length) {
      row[3] = '+91' + mobile[1];
      row[6] = pin;
    }
    const item = { id, row, pin: validPin ? pin : '', sourceRow: index + 2, reasons };
    pending.push(item);
    (reasons.length ? invalid : proper).push(item);
  }
  proper.reverse();
  invalid.reverse();
  return { headers, pending, proper, invalid, missingIds, idIndex, states };
}

function importPendingBatch_(source, data, url, key, batch, dryRun, stats, startedAt) {
  const prepared = [];
  for (const item of batch) {
    if (Date.now() - startedAt >= 230000) break;
    const payload = { row: item.sourceRow, source_lead_id: item.id };
    data.headers.forEach((field, index) => {
      payload[field] = item.row[index].trim();
    });
    if (item.pin) {
      if (!data.states.has(item.pin)) data.states.set(item.pin, getStateFromPincode_(item.pin));
      payload.state = data.states.get(item.pin);
    }
    if (item.reasons.length) payload.validation_reasons = item.reasons;
    prepared.push(payload);
  }
  if (!prepared.length) return;
  const result = hexCrmSend_(url, key, prepared, dryRun);
  for (const field of ['created', 'duplicates', 'skipped']) stats[field] += result[field];
  if (dryRun || result.skipped === prepared.length) return;

  const confirmed = new Set();
  if (!result.skipped) {
    for (const lead of prepared) confirmed.add(lead.source_lead_id);
  } else {
    const outcomes = Array.isArray(result.results) ? result.results : [];
    const successful = new Set(outcomes
      .filter(item => item && ['created', 'duplicate'].includes(String(item.status).toLowerCase()))
      .map(item => Number(item.row)));
    for (const lead of prepared) {
      if (successful.has(lead.row)) confirmed.add(lead.source_lead_id);
    }
    // Aggregate counts cannot identify individual rows in a partly skipped batch.
    // Recheck only unresolved rows one at a time when the endpoint omits row results.
    if (confirmed.size !== result.created + result.duplicates) {
      confirmed.clear();
      for (const lead of prepared) {
        if (Date.now() - startedAt >= 230000) break;
        const outcome = hexCrmSend_(url, key, [lead], false);
        if (!outcome.skipped) confirmed.add(lead.source_lead_id);
      }
    }
  }
  if (!confirmed.size) return;

  // Resolve row positions again in case someone sorted or inserted rows during the call.
  const current = source.getDataRange().getDisplayValues();
  const currentIds = new Map();
  current.slice(1).forEach((row, index) => {
    const id = row[data.idIndex].trim();
    if (!confirmed.has(id)) return;
    currentIds.set(id, currentIds.has(id) ? 0 : index + 2);
  });
  const cells = [...currentIds.values()]
    .filter(row => row && !current[row - 1][HEXCRM.STATUS_COLUMN - 1].trim())
    .map(row => 'T' + row);
  if (cells.length) {
    source.getRangeList(cells).setValue('MIGRATED');
    SpreadsheetApp.flush();
  }
}

function savePendingCrmSummary_(ss, stats, details) {
  const sheet = ss.getSheetByName(HEXCRM.SUMMARY) || ss.insertSheet(HEXCRM.SUMMARY);
  const headers = ['Lead date', 'Last run (IST)', 'Total records', 'Proper leads', 'Invalid leads',
    'App sync count', 'Duplicates', 'Skipped', 'Status', 'Details', 'Confirmed rows', 'Source fingerprint',
    'Invalid leads imported', 'Invalid duplicates', 'Invalid skipped', 'Invalid import status',
    'Invalid confirmed rows', 'Invalid source fingerprint', 'Proper import status', 'Migrated to CRM run date'];
  if (sheet.getMaxColumns() < headers.length) {
    sheet.insertColumnsAfter(sheet.getMaxColumns(), headers.length - sheet.getMaxColumns());
  }
  if (sheet.getRange(1, 20).getDisplayValue() !== headers[19]) writeRows_(sheet, 1, [headers]);
  const day = runTime_().slice(0, 10);
  ensureCrmTotalColumn_(sheet);
  const last = sheet.getLastRow();
  const offset = last < 2 ? -1 : sheet.getRange(2, 20, last - 1, 1).getDisplayValues()
    .findIndex(row => row[0] === day);
  const line = offset < 0 ? last + 1 : offset + 2;
  const old = offset < 0 ? [] : sheet.getRange(line, 1, 1, headers.length).getValues()[0];
  const { proper, invalid } = stats;
  const total = counts => counts.created + counts.duplicates + counts.skipped;
  const status = details ? 'Needs review' : proper.skipped || invalid.skipped ? 'Some rows skipped' : 'Processed';
  const properCreated = Number(old[5] || 0) + proper.created;
  const invalidCreated = Number(old[12] || 0) + invalid.created;
  writeRows_(sheet, line, [[day, runTime_(), Number(old[2] || 0) + total(proper) + total(invalid),
    Number(old[3] || 0) + total(proper), Number(old[4] || 0) + total(invalid),
    properCreated, Number(old[6] || 0) + proper.duplicates,
    Number(old[7] || 0) + proper.skipped, status, details, '', '',
    invalidCreated, Number(old[13] || 0) + invalid.duplicates,
    Number(old[14] || 0) + invalid.skipped, '', '', '', '', day, properCreated + invalidCreated]]);
}

function ensureCrmTotalColumn_(sheet) {
  const column = 21;
  const header = 'Total imported to CRM';
  if (sheet.getMaxColumns() < column) {
    sheet.insertColumnsAfter(sheet.getMaxColumns(), column - sheet.getMaxColumns());
  }
  const heading = sheet.getRange(1, column);
  if (heading.getDisplayValue() === header && !sheet.getRange(2, column).getFormula()) return;
  const count = sheet.getLastRow() - 1;
  if (count > 0) {
    const history = sheet.getRange(2, 1, count, 13).getValues();
    const totals = history.map(row => [
      row[0] && (row[5] !== '' || row[12] !== '')
        ? Number(row[5] || 0) + Number(row[12] || 0) : ''
    ]);
    const output = sheet.getRange(2, column, count, 1);
    // Replace the optional U2 array formula before writing its former spill range.
    sheet.getRange(2, column).clearContent();
    output.setValues(totals);
  }
  heading.setValue(header);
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

function hexCrmSend_(url, key, leads, dryRun) {
  const response = UrlFetchApp.fetch(url, {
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
