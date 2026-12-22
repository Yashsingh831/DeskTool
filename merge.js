// Mail merge engine for Write. Works in the browser (window.Merge) and in Node (require).
// Pure: turns sheet rows into fields and records, and splits text on «Name» fields.
(function (root) {
  const MAX_RECORDS = 10000, MAX_FIELDS = 200;

  function colLetter(i) {
    let s = '';
    for (i++; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + (i - 1) % 26) + s;
    return s;
  }
  // Excel uses \x0B for in-cell line breaks; other control chars are illegal in XML.
const str = v => (v == null ? '' : String(v)).replace(/\x0B/g, '\n').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\uFFFE\uFFFF]/g, '');

  // aoa: sheet_to_json(ws, {header:1, raw:false, defval:''}); row 1 holds the column names.
  function readRecipients(aoa) {
    const out = { fields: [], records: [], dropped: { rows: 0, cols: 0 } };
    if (!aoa || !aoa.length) return out;
    const head = aoa[0] || [];
    const n = Math.min(head.length, MAX_FIELDS);
    out.dropped.cols = head.length - n;
    const seen = new Set();
    for (let i = 0; i < n; i++) {
      // SheetJS can leave the CSV byte-order mark on the first header.
      let base = str(head[i]).replace(/^\uFEFF/, '').trim() || 'Column ' + colLetter(i);
      let name = base;
      for (let k = 2; seen.has(name); k++) name = base + ' (' + k + ')';
      seen.add(name);
      out.fields.push(name);
    }
    for (let r = 1; r < aoa.length; r++) {
      const row = aoa[r] || [];
      if (!row.some(c => str(c) !== '')) continue;
      if (out.records.length >= MAX_RECORDS) { out.dropped.rows++; continue; }
      const rec = Object.create(null);
      for (let i = 0; i < n; i++) rec[out.fields[i]] = str(row[i]);
      out.records.push(rec);
    }
    return out;
  }

  // "Dear «First name»," -> ["Dear ", {field:"First name"}, ","]
  function splitFieldText(text) {
    const out = [], re = /«([^«»\r\n]{1,100})»/g;
    let last = 0, m;
    while ((m = re.exec(text))) {
      if (m[1] !== m[1].trim()) continue; // spaced guillemets are a quotation, not a field
      if (m.index > last) out.push(text.slice(last, m.index));
      out.push({ field: m[1] });
      last = re.lastIndex;
    }
    if (last < text.length) out.push(text.slice(last));
    return out;
  }

  const missingFields = (used, fields) => [...new Set(used)].filter(f => !fields.includes(f));

  const api = { MAX_RECORDS, MAX_FIELDS, readRecipients, splitFieldText, missingFields };
  if (typeof module !== 'undefined') module.exports = api; else root.Merge = api;
})(this);
