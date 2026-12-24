// Macro engine for Grid. Works in the browser (window.Macros) and in Node (require).
// Pure: validates untrusted macro lists, describes steps in words, maps relative runs and reads/writes the
// customXml part. Never evaluates anything and never returns HTML: callers render with textContent.
(function (root) {
  const MAX_MACROS = 200, MAX_STEPS = 5000, MAX_RUN_STEPS = 20000, MAX_RUN_MS = 5000, MAX_NAME = 64, MAX_RAW = 32767;
  const COLS = 52, ROWS = 500; // Grid's sheet size
  const NS = 'urn:desk:macros:1';
  const own = (o, k) => !!o && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, k);
  const fail = m => { throw new Error(m); };

  // Values below are the ones grid.html's own handlers accept.
  const FONTS = ['Calibri', 'Arial', 'Cambria', 'Candara', 'Consolas', 'Courier New', 'Georgia', 'Segoe UI', 'Tahoma', 'Times New Roman', 'Trebuchet MS', 'Verdana'];
  const NUMFMTS = ['', 'number', 'currency', 'accounting', 'date', 'datetime', 'longdate', 'time', 'pct', 'sci', 'text'];
  const CURRENCIES = ['$', '€', '£', '₹', '¥', 'R', 'kr', 'CHF '];
  const BORDERS = ['none', 'all', 'outline', 'thick', 'bottom', 'top', 'double'];
  const MERGES = ['unmerge', 'across', 'merge', 'center'];
  const CELLSTYLES = ['Normal', 'Good', 'Bad', 'Neutral', 'Input', 'Note', 'Title', 'Heading 1', 'Heading 2', 'Total', 'Accent'];
  const TABLE_COLORS = ['#4472c4', '#ed7d31', '#70ad47', '#7f7f7f', '#bf9000', '#7030a0'];
  const SEPS = [',', ';', '\t', ' ', '|', '-'];

  // ---- value checkers: return the clean value or throw ----
  const bool = v => typeof v === 'boolean' ? v : fail('must be true or false');
  const text = (min, max) => v => typeof v === 'string' && v.length >= min && v.length <= max ? v : fail('must be text of ' + min + '–' + max + ' characters');
  const oneOf = list => v => list.includes(v) ? v : fail('must be one of ' + list.map(x => JSON.stringify(x)).join(', '));
  const int = (min, max) => v => Number.isInteger(v) && v >= min && v <= max ? v : fail('must be a whole number from ' + min + ' to ' + max);
  const num = (min, max) => v => typeof v === 'number' && isFinite(v) && v >= min && v <= max ? v : fail('must be a number from ' + min + ' to ' + max);
  // Grid stores #rrggbb, and rgb(r,g,b) from Format as table's lighten().
  const color = v => typeof v === 'string' && (/^#[0-9a-fA-F]{6}$/.test(v) || /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/.test(v) && v.match(/\d+/g).every(x => +x <= 255)) ? v.toLowerCase() : fail('must be a colour like #rrggbb');
  const maybe = f => v => v === null ? null : f(v);
  const blankOr = f => v => v === '' ? '' : f(v);
  const REF_RE = /^([A-Z]{1,2})([1-9][0-9]{0,2})$/;
  const colNum = s => [...s].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
  const colName = n => { let s = ''; for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s; return s; };
  const cellRef = v => { const m = typeof v === 'string' && REF_RE.exec(v); return m && colNum(m[1]) <= COLS && +m[2] <= ROWS ? v : fail('must be a cell like B2'); };
  const rangeRef = v => { const p = typeof v === 'string' ? v.split(':') : []; return p.length <= 2 && p.length && p.every(x => { try { cellRef(x); return true; } catch (e) { return false; } }) ? v : fail('must be a cell or range like B2:D5'); };

  // One entry per fmt key: what its value may be (setFmt deletes the key when the value is empty/false).
  const FMT_VAL = {
    b: bool, i: bool, s: bool, u: bool, wrap: bool,
    font: blankOr(oneOf(FONTS)), size: blankOr(num(1, 409)), al: oneOf(['', 'left', 'center', 'right']), va: oneOf(['', 'middle', 'top']),
    bg: blankOr(color), fg: blankOr(color), indent: int(0, 250), list: text(0, 2000),
  };
  // Extra keys a whole fmt object (Format painter, Format cells) may carry.
  const side = v => cleanObj({ s: oneOf(['thick', 'double', 'dashed', 'dotted', 'hair', 'dashDot', 'dashDotDot', 'mediumDashed', 'mediumDashDot', 'mediumDashDotDot', 'slantDashDot']), c: color })(v); // a line style and color from a file
  const FULL_FMT = { ...FMT_VAL, n: oneOf(NUMFMTS), dec: num(0, 30), cur: oneOf(CURRENCIES), comma: bool, bt: int(1, 2), br: int(1, 2), bb: int(1, 2), bl: int(1, 2), btx: side, brx: side, bbx: side, blx: side };
  const FMT_KEYS = Object.freeze(Object.keys(FMT_VAL));
  const cleanObj = table => v => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) fail('must be an object');
    const out = {};
    for (const k of Object.keys(v)) { if (!own(table, k)) fail('has unknown key ' + JSON.stringify(k)); out[k] = table[k](v[k]); }
    return out;
  };
  const fmtF = v => cleanObj(FULL_FMT)(v);
  // Format keys to remove: unique names from FULL_FMT.
  const fmtKeys = v => Array.isArray(v) && v.length <= Object.keys(FULL_FMT).length && v.every(k => typeof k === 'string' && own(FULL_FMT, k)) && new Set(v).size === v.length ? [...v] : fail('must be a list of different format names');
  const rows = v => {
    if (!Array.isArray(v) || v.length < 1 || v.length > ROWS) fail('must be 1–' + ROWS + ' rows');
    return v.map(r => Array.isArray(r) && r.length <= COLS ? r.map(text(0, MAX_RAW)) : fail('rows must be lists of up to ' + COLS + ' texts'));
  };

  // op -> { arg: [checker, optional?] }. Frozen names list in OPS.
  const SCHEMA = {
    select: { ref: [rangeRef] }, sheet: { name: [text(1, MAX_NAME)] }, addSheet: {},
    type: { raw: [text(0, MAX_RAW)] },
    clear: { what: [oneOf(['all', 'contents', 'formats'])] }, fill: { dir: [oneOf(['down', 'right'])] },
    autosum: { fn: [oneOf(['SUM', 'AVERAGE', 'COUNT', 'MAX', 'MIN'])] },
    fmt: { key: [oneOf(FMT_KEYS)], val: [null] }, // val is checked against key below
    numfmt: { n: [oneOf(NUMFMTS)], extra: [cleanObj({ cur: oneOf(CURRENCIES), comma: bool, dec: num(0, 30) }), true] },
    decimals: { d: [oneOf([1, -1])] }, borders: { kind: [oneOf(BORDERS)] }, merge: { kind: [oneOf(MERGES)] },
    cellStyle: { name: [oneOf(CELLSTYLES)] }, table: { color: [oneOf(TABLE_COLORS)] }, setFormat: { f: [fmtF] },
    formatCells: { set: [fmtF], del: [fmtKeys] },
    insert: { axis: [oneOf(['row', 'col'])], sign: [oneOf([1, -1])] }, colWidth: { w: [num(16, 2000)] },
    sort: { asc: [bool] },
    customSort: { col: [int(0, COLS - 1)], asc: [bool], hdr: [bool], then: [maybe(int(0, COLS - 1))] },
    filter: {}, filterClear: {}, dedupe: {}, textToColumns: { sep: [oneOf(SEPS)] },
    replaceAll: { find: [text(1, MAX_RAW)], replace: [text(0, MAX_RAW)], mc: [bool, true], whole: [bool, true] },
    copy: { cut: [bool] }, paste: { values: [bool] }, pasteText: { rows: [rows] },
  };
  const OPS = Object.freeze(Object.fromEntries(Object.keys(SCHEMA).map(op => [op, Object.freeze(Object.keys(SCHEMA[op]))])));
  const ENUMS = Object.freeze({ FMT_KEYS, FONTS, NUMFMTS, CURRENCIES, BORDERS, MERGES, CELLSTYLES, TABLE_COLORS, SEPS });

  function cleanStep(s) {
    if (!s || typeof s !== 'object' || Array.isArray(s)) fail('is not an object');
    if (typeof s.op !== 'string' || !own(SCHEMA, s.op)) fail('has an unknown operation');
    const out = { op: s.op }, sch = SCHEMA[s.op];
    for (const a of Object.keys(sch)) {
      const [chk, optional] = sch[a];
      if (!own(s, a) || s[a] === undefined) { if (optional) continue; fail('is missing "' + a + '"'); }
      try { out[a] = chk ? chk(s[a]) : null; } catch (e) { fail('"' + a + '" ' + e.message); }
    }
    if (s.op === 'fmt') { try { out.val = FMT_VAL[out.key](s.val); } catch (e) { fail('"val" ' + e.message); } }
    if (s.op === 'customSort' && out.then === out.col) out.then = null;
    return out;
  }

  function validateMacro(m) {
    try {
      if (!m || typeof m !== 'object' || Array.isArray(m)) fail('not an object');
      let name; try { name = text(1, MAX_NAME)(m.name); } catch (e) { fail('name ' + e.message); }
      if (own(m, 'relative') && typeof m.relative !== 'boolean') fail('"relative" must be true or false');
      let origin = 'A1'; if (own(m, 'origin')) try { origin = cellRef(m.origin); } catch (e) { fail('"origin" ' + e.message); }
      if (!Array.isArray(m.steps)) fail('"steps" must be a list');
      if (m.steps.length > MAX_STEPS) fail('has more than ' + MAX_STEPS + ' steps');
      const steps = m.steps.map((s, i) => { try { return cleanStep(s); } catch (e) { fail('step ' + (i + 1) + ' ' + e.message); } });
      return { ok: true, macro: { name, relative: m.relative === true, origin, steps } };
    } catch (e) { return { ok: false, error: e.message }; }
  }

  function validateBook(list) {
    if (!Array.isArray(list)) return { macros: [], dropped: list == null ? 0 : 1 };
    const macros = [], seen = new Set();
    let dropped = 0;
    for (const m of list) {
      if (macros.length >= MAX_MACROS) { dropped++; continue; } // over the cap: not worth validating
      const r = validateMacro(m), key = r.ok && r.macro.name.toLowerCase();
      if (!r.ok || seen.has(key)) { dropped++; continue; }
      seen.add(key); macros.push(r.macro);
    }
    return { macros, dropped };
  }

  // ---- words ----
  const q = s => { s = String(s).replace(/\s+/g, ' '); return '"' + (s.length > 60 ? s.slice(0, 60) + '…' : s) + '"'; };
  const FMT_NAME = { b: 'bold', i: 'italic', s: 'strikethrough', u: 'underline', wrap: 'wrap text' };
  const LABEL = { font: 'font', size: 'font size', al: 'alignment', va: 'vertical alignment', bg: 'fill colour', fg: 'font colour', indent: 'indent', list: 'dropdown list' };
  const NUMNAME = { '': 'General', number: 'Number', currency: 'Currency', accounting: 'Accounting', date: 'Short date', datetime: 'Date and time', longdate: 'Long date', time: 'Time', pct: 'Percentage', sci: 'Scientific', text: 'Text' };
  const SEPNAME = { ',': 'comma', ';': 'semicolon', '\t': 'tab', ' ': 'space', '|': 'pipe', '-': 'dash' };
  const D = {
    select: s => 'Select ' + s.ref, sheet: s => 'Go to sheet ' + q(s.name), addSheet: () => 'Add a sheet',
    type: s => 'Type ' + q(s.raw),
    clear: s => 'Clear ' + (s.what === 'all' ? 'everything' : s.what) + ' in the selection',
    fill: s => 'Fill ' + s.dir, autosum: s => 'AutoSum with ' + s.fn,
    fmt: s => FMT_NAME[s.key] ? (s.val ? 'Turn on ' : 'Turn off ') + FMT_NAME[s.key] : 'Set ' + LABEL[s.key] + (s.val === '' ? ' to default' : ' to ' + q(s.val)),
    numfmt: s => 'Number format: ' + NUMNAME[s.n] + (s.extra && s.extra.cur ? ' (' + s.extra.cur.trim() + ')' : ''),
    decimals: s => (s.d > 0 ? 'Add' : 'Remove') + ' a decimal place',
    borders: s => 'Borders: ' + s.kind, merge: s => s.kind === 'unmerge' ? 'Unmerge cells' : 'Merge cells (' + s.kind + ')',
    cellStyle: s => 'Cell style ' + q(s.name), table: () => 'Format as table', setFormat: () => 'Apply copied formatting', formatCells: () => 'Format cells',
    insert: s => (s.sign > 0 ? 'Insert ' : 'Delete ') + (s.axis === 'row' ? 'rows' : 'columns'),
    colWidth: s => 'Set column width to ' + s.w, sort: s => 'Sort ' + (s.asc ? 'A to Z' : 'Z to A'),
    customSort: s => 'Sort by column ' + (s.col + 1) + (s.asc ? ' A to Z' : ' Z to A') + (s.then != null ? ', then column ' + (s.then + 1) : ''),
    filter: () => 'Turn filter on or off', filterClear: () => 'Clear filter', dedupe: () => 'Remove duplicates',
    textToColumns: s => 'Split text at ' + SEPNAME[s.sep],
    replaceAll: s => 'Replace all ' + q(s.find) + ' with ' + q(s.replace),
    copy: s => s.cut ? 'Cut' : 'Copy', paste: s => s.values ? 'Paste values' : 'Paste',
    pasteText: s => 'Paste ' + s.rows.length + ' row(s) of text',
  };
  const describe = s => s && own(D, s.op) ? D[s.op](s) : 'Unknown step';

  // ---- relative runs ----
  function mapStep(step, dc, dr, shift) {
    if (!dc && !dr) return step;
    const OFF = { error: 'goes outside the sheet' };
    if (step.op === 'select') {
      const moved = step.ref.split(':').map(p => { const m = REF_RE.exec(p), c = colNum(m[1]) + dc, r = +m[2] + dr; return c < 1 || c > COLS || r < 1 || r > ROWS ? null : colName(c) + r; });
      return moved.includes(null) ? OFF : { ...step, ref: moved.join(':') };
    }
    if (step.op === 'type' && step.raw[0] === '=') {
      const raw = shift(step.raw, dc, dr);
      return raw.includes('#REF!') && !step.raw.includes('#REF!') ? OFF : { ...step, raw };
    }
    return step;
  }

  // ---- customXml part: one root element holding the escaped JSON ----
  const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const unesc = s => s.replace(/&(lt|gt|amp|quot|apos|#\d+|#x[0-9a-fA-F]+);/g, (m, e) => {
    if (e === 'lt') return '<'; if (e === 'gt') return '>'; if (e === 'amp') return '&'; if (e === 'quot') return '"'; if (e === 'apos') return "'";
    const cp = e[1] === 'x' ? parseInt(e.slice(2), 16) : +e.slice(1);
    return cp > 0 && cp <= 0x10FFFF ? String.fromCodePoint(cp) : m;
  });
  const toXml = macros => XML_HEAD + '<deskMacros xmlns="' + NS + '">' + esc(JSON.stringify(macros).replace(/[\uFFFE\uFFFF]/g, c => '\\u' + c.charCodeAt(0).toString(16))) + '</deskMacros>';
  function fromXml(xml) {
    const bad = { macros: [], dropped: 1 };
    try {
      const m = /^\s*(?:<\?xml[^>]*\?>\s*)?<deskMacros\s+xmlns=(?:"urn:desk:macros:1"|'urn:desk:macros:1')\s*(?:\/>|>([^<]*)<\/deskMacros>)\s*$/.exec(String(xml));
      if (!m) return bad;
      if (m[1] === undefined || !m[1].trim()) return { macros: [], dropped: 0 };
      const list = JSON.parse(unesc(m[1]));
      return Array.isArray(list) ? validateBook(list) : bad;
    } catch (e) { return bad; }
  }

  const api = { OPS, ENUMS, MAX_MACROS, MAX_STEPS, MAX_RUN_STEPS, MAX_RUN_MS, MAX_NAME, MAX_RAW, validateMacro, validateBook, describe, mapStep, toXml, fromXml };
  if (typeof module !== 'undefined') module.exports = api; else root.Macros = api;
})(this);
