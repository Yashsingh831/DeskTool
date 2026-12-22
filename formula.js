// Formula engine for Grid. Works in the browser (window.Formula) and in Node (require).
// Dates are spreadsheet serial numbers (days since 1899-12-30), like other spreadsheet apps.
(function (root) {
  const flat = a => a.flat(Infinity);
  const nums = a => flat(a).filter(x => typeof x === 'number');
  const fail = code => { throw new Error(code); };
  const num = x => (typeof x === 'number' ? x : x === '' || x == null ? 0 : typeof x === 'boolean' ? +x : isNaN(x) ? fail('#VALUE!') : Number(x));
  const str = x => (typeof x === 'boolean' ? (x ? 'TRUE' : 'FALSE') : String(x ?? ''));

  const DAY = 864e5, EPOCH = Date.UTC(1899, 11, 30);
  const toSerial = d => (d.getTime() - d.getTimezoneOffset() * 6e4 - EPOCH) / DAY;
  function serial(x) {
    if (typeof x === 'number') return x;
    const d = new Date(x);
    return isNaN(d) ? fail('#VALUE!') : Math.floor(toSerial(d));
  }
  const toDate = s => new Date(EPOCH + Math.round(serial(s) * DAY)); // read with getUTC*
  function fmtDate(s) { const d = toDate(s); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`; }

  // COUNTIF-style criteria: 5, "apple", ">10", "<>x", "a*" (wildcards).
  function match(crit) {
    const m = typeof crit === 'string' && crit.match(/^(<=|>=|<>|<|>|=)(.*)$/);
    if (!m) {
      if (typeof crit === 'string' && /[*?]/.test(crit)) { const re = new RegExp('^' + crit.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$', 'i'); return x => re.test(str(x)); }
      return x => x === crit || (x !== '' && str(x).toLowerCase() === str(crit).toLowerCase());
    }
    const v = m[2] === '' || isNaN(m[2]) ? m[2].toLowerCase() : Number(m[2]);
    const cmp = x => (typeof v === 'number' ? (typeof x === 'number' ? x : NaN) : str(x).toLowerCase());
    return { '<': x => cmp(x) < v, '>': x => cmp(x) > v, '<=': x => cmp(x) <= v, '>=': x => cmp(x) >= v, '=': x => cmp(x) === v, '<>': x => cmp(x) !== v }[m[1]];
  }
  function ifs(range, pairs) { // indexes of range cells matching all criteria pairs
    const ok = flat([range]).map(() => true);
    for (let i = 0; i < pairs.length; i += 2) { const r = flat([pairs[i]]), t = match(pairs[i + 1]); r.forEach((x, j) => { if (!t(x)) ok[j] = false; }); }
    return ok;
  }
  const rows = a => { const w = a.w || a.length; const out = []; for (let i = 0; i < a.length; i += w) out.push(a.slice(i, i + w)); return out; };
  const stdev = (a, pop) => { const n = nums(a), m = FN.AVERAGE(n); return Math.sqrt(n.reduce((s, x) => s + (x - m) ** 2, 0) / (n.length - (pop ? 0 : 1))); };
  function lookupIndex(v, list, exact) {
    if (exact) { const t = match(typeof v === 'string' ? v.replace(/^([<>=])/, '=$1') : v); const i = list.findIndex(t); return i < 0 ? fail('#N/A') : i; }
    let best = -1; list.forEach((x, i) => { if (typeof x === typeof v && x <= v) best = i; }); return best < 0 ? fail('#N/A') : best;
  }

  const FN = {
    // Math
    SUM: (...a) => nums(a).reduce((s, x) => s + x, 0),
    PRODUCT: (...a) => nums(a).reduce((s, x) => s * x, 1),
    AVERAGE: (...a) => { const n = nums(a); return n.length ? FN.SUM(n) / n.length : fail('#DIV/0!'); },
    MIN: (...a) => { const n = nums(a); return n.length ? Math.min(...n) : 0; },
    MAX: (...a) => { const n = nums(a); return n.length ? Math.max(...n) : 0; },
    MEDIAN: (...a) => { const n = nums(a).sort((x, y) => x - y), m = n.length >> 1; return n.length ? (n.length % 2 ? n[m] : (n[m - 1] + n[m]) / 2) : fail('#NUM!'); },
    MODE: (...a) => { const c = {}; nums(a).forEach(x => (c[x] = (c[x] || 0) + 1)); const best = Object.entries(c).sort((x, y) => y[1] - x[1])[0]; return best && best[1] > 1 ? +best[0] : fail('#N/A'); },
    STDEV: (...a) => stdev(a), 'STDEV.S': (...a) => stdev(a), 'STDEV.P': (...a) => stdev(a, true),
    VAR: (...a) => stdev(a) ** 2, 'VAR.S': (...a) => stdev(a) ** 2, 'VAR.P': (...a) => stdev(a, true) ** 2,
    LARGE: (a, k) => nums([a]).sort((x, y) => y - x)[k - 1] ?? fail('#NUM!'),
    SMALL: (a, k) => nums([a]).sort((x, y) => x - y)[k - 1] ?? fail('#NUM!'),
    RANK: (v, a, asc = 0) => nums([a]).sort((x, y) => (asc ? x - y : y - x)).indexOf(v) + 1 || fail('#N/A'),
    COUNT: (...a) => nums(a).length,
    COUNTA: (...a) => flat(a).filter(x => x !== '').length,
    COUNTBLANK: a => flat([a]).filter(x => x === '').length,
    COUNTIF: (range, crit) => flat([range]).filter(match(crit)).length,
    COUNTIFS: (...p) => ifs(p[0], p).filter(Boolean).length,
    SUMIF: (range, crit, sumRange = range) => { const r = flat([range]), s = flat([sumRange]), t = match(crit); return r.reduce((tot, x, i) => tot + (t(x) && typeof s[i] === 'number' ? s[i] : 0), 0); },
    SUMIFS: (sumRange, ...p) => { const s = flat([sumRange]); return ifs(sumRange, p).reduce((t, ok, i) => t + (ok && typeof s[i] === 'number' ? s[i] : 0), 0); },
    AVERAGEIF: (range, crit, avgRange = range) => { const r = flat([range]), s = flat([avgRange]), t = match(crit); const v = s.filter((x, i) => t(r[i]) && typeof x === 'number'); return v.length ? FN.SUM(v) / v.length : fail('#DIV/0!'); },
    AVERAGEIFS: (avgRange, ...p) => { const s = flat([avgRange]), ok = ifs(avgRange, p); const v = s.filter((x, i) => ok[i] && typeof x === 'number'); return v.length ? FN.SUM(v) / v.length : fail('#DIV/0!'); },
    MAXIFS: (r, ...p) => { const s = flat([r]), ok = ifs(r, p); return FN.MAX(s.filter((x, i) => ok[i])); },
    MINIFS: (r, ...p) => { const s = flat([r]), ok = ifs(r, p); return FN.MIN(s.filter((x, i) => ok[i])); },
    SUMPRODUCT: (...a) => { const l = a.map(x => flat([x])); return l[0].reduce((t, _, i) => t + l.reduce((p, arr) => p * num(arr[i]), 1), 0); },
    ROUND: (x, d = 0) => Math.round(num(x) * 10 ** d) / 10 ** d,
    ROUNDUP: (x, d = 0) => Math.sign(x) * Math.ceil(Math.abs(x) * 10 ** d) / 10 ** d,
    ROUNDDOWN: (x, d = 0) => Math.sign(x) * Math.floor(Math.abs(x) * 10 ** d) / 10 ** d,
    TRUNC: (x, d = 0) => FN.ROUNDDOWN(x, d),
    CEILING: (x, s = 1) => Math.ceil(x / s) * s, FLOOR: (x, s = 1) => Math.floor(x / s) * s,
    INT: x => Math.floor(num(x)), ABS: x => Math.abs(num(x)), SIGN: x => Math.sign(num(x)),
    SQRT: x => (x < 0 ? fail('#NUM!') : Math.sqrt(num(x))), POWER: (a, b) => num(a) ** num(b),
    EXP: Math.exp, LN: x => (x <= 0 ? fail('#NUM!') : Math.log(x)), LOG: (x, b = 10) => Math.log(x) / Math.log(b), LOG10: Math.log10,
    SIN: Math.sin, COS: Math.cos, TAN: Math.tan, ASIN: Math.asin, ACOS: Math.acos, ATAN: Math.atan, RADIANS: d => (d * Math.PI) / 180, DEGREES: r => (r * 180) / Math.PI,
    MOD: (a, b) => (b === 0 ? fail('#DIV/0!') : a - b * Math.floor(a / b)),
    PI: () => Math.PI, RAND: Math.random, RANDBETWEEN: (a, b) => Math.floor(Math.random() * (b - a + 1)) + a,
    // Logic
    IF: (c, a, b = false) => (c ? a : b),
    IFS: (...p) => { for (let i = 0; i < p.length; i += 2) if (p[i]) return p[i + 1]; return fail('#N/A'); },
    SWITCH: (v, ...p) => { for (let i = 0; i + 1 < p.length; i += 2) if (p[i] === v) return p[i + 1]; return p.length % 2 ? p[p.length - 1] : fail('#N/A'); },
    CHOOSE: (i, ...p) => p[i - 1] ?? fail('#VALUE!'),
    AND: (...a) => flat(a).every(Boolean), OR: (...a) => flat(a).some(Boolean), XOR: (...a) => flat(a).filter(Boolean).length % 2 === 1, NOT: x => !x,
    TRUE: () => true, FALSE: () => false, NA: () => fail('#N/A'),
    ISBLANK: x => x === '' || x == null, ISNUMBER: x => typeof x === 'number', ISTEXT: x => typeof x === 'string' && x !== '', ISEVEN: x => num(x) % 2 === 0, ISODD: x => Math.abs(num(x) % 2) === 1,
    // Lookup
    VLOOKUP: (v, table, col, approx = true) => { const rs = rows(table); const i = lookupIndex(v, rs.map(r => r[0]), !approx); return rs[i][col - 1] ?? fail('#REF!'); },
    HLOOKUP: (v, table, row, approx = true) => { const rs = rows(table); const i = lookupIndex(v, rs[0], !approx); return rs[row - 1]?.[i] ?? fail('#REF!'); },
    INDEX: (a, r, c = 1) => { const rs = rows(a); if (rs.length === 1 && c === 1 && r > 1) return rs[0][r - 1] ?? fail('#REF!'); return rs[r - 1]?.[c - 1] ?? fail('#REF!'); },
    MATCH: (v, a, type = 1) => lookupIndex(v, flat([a]), type === 0) + 1,
    XLOOKUP: (v, look, ret, notFound) => { const i = flat([look]).findIndex(match(v)); if (i < 0) return notFound !== undefined ? notFound : fail('#N/A'); return flat([ret])[i]; },
    ROWS: a => rows(a).length, COLUMNS: a => a.w || 1,
    // Text
    CONCAT: (...a) => flat(a).map(str).join(''), CONCATENATE: (...a) => flat(a).map(str).join(''),
    TEXTJOIN: (sep, skip, ...a) => flat(a).filter(x => !skip || x !== '').map(str).join(sep),
    LEN: s => str(s).length, UPPER: s => str(s).toUpperCase(), LOWER: s => str(s).toLowerCase(),
    PROPER: s => str(s).toLowerCase().replace(/\b\w/g, c => c.toUpperCase()),
    TRIM: s => str(s).trim().replace(/\s+/g, ' '),
    LEFT: (s, n = 1) => str(s).slice(0, n), RIGHT: (s, n = 1) => (n ? str(s).slice(-n) : ''), MID: (s, start, n) => str(s).substr(start - 1, n),
    FIND: (f, s, start = 1) => { const i = str(s).indexOf(str(f), start - 1); return i < 0 ? fail('#VALUE!') : i + 1; },
    SEARCH: (f, s, start = 1) => { const i = str(s).toLowerCase().indexOf(str(f).toLowerCase(), start - 1); return i < 0 ? fail('#VALUE!') : i + 1; },
    SUBSTITUTE: (s, a, b) => str(s).split(str(a)).join(str(b)),
    REPLACE: (s, start, n, t) => { s = str(s); return s.slice(0, start - 1) + str(t) + s.slice(start - 1 + n); },
    REPT: (s, n) => str(s).repeat(Math.max(0, n)), EXACT: (a, b) => str(a) === str(b),
    CHAR: n => String.fromCharCode(n), CODE: s => str(s).charCodeAt(0),
    VALUE: s => num(String(s).replace(/[,$%\s]/g, '')) / (String(s).includes('%') ? 100 : 1),
    TEXT: (v, f) => {
      f = str(f);
      if (/[yd]/i.test(f) && !/0/.test(f)) { const d = toDate(v); const p = n => String(n).padStart(2, '0'); const M = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']; return f.replace(/yyyy|yy|mmmm|mmm|mm|m|dddd|ddd|dd|d/gi, t => ({ yyyy: d.getUTCFullYear(), yy: p(d.getUTCFullYear() % 100), mmmm: M[d.getUTCMonth()], mmm: M[d.getUTCMonth()], mm: p(d.getUTCMonth() + 1), m: d.getUTCMonth() + 1, dddd: d.toLocaleDateString('en', { weekday: 'long', timeZone: 'UTC' }), ddd: d.toLocaleDateString('en', { weekday: 'short', timeZone: 'UTC' }), dd: p(d.getUTCDate()), d: d.getUTCDate() }[t.toLowerCase()])); }
      const pct = f.includes('%'), dec = (f.split('.')[1] || '').replace(/[^0#]/g, '').length;
      const n = num(v) * (pct ? 100 : 1);
      const s = f.includes(',') ? n.toLocaleString('en', { minimumFractionDigits: dec, maximumFractionDigits: dec }) : n.toFixed(dec);
      return (f.match(/^[^0#.,]*/)[0]) + s + (pct ? '%' : '');
    },
    // Dates
    TODAY: () => Math.floor(toSerial(new Date())), NOW: () => toSerial(new Date()),
    DATE: (y, m, d) => (Date.UTC(y, m - 1, d) - EPOCH) / DAY,
    YEAR: s => toDate(s).getUTCFullYear(), MONTH: s => toDate(s).getUTCMonth() + 1, DAY: s => toDate(s).getUTCDate(),
    WEEKDAY: (s, type = 1) => { const w = toDate(s).getUTCDay(); return type === 2 ? (w + 6) % 7 + 1 : w + 1; },
    DAYS: (a, b) => serial(a) - serial(b), DATEVALUE: s => serial(s),
    EDATE: (s, m) => { const d = toDate(s); return (Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + m, d.getUTCDate()) - EPOCH) / DAY; },
    EOMONTH: (s, m) => { const d = toDate(s); return (Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + m + 1, 0) - EPOCH) / DAY; },
    NETWORKDAYS: (a, b) => { let n = 0; for (let s = serial(a); s <= serial(b); s++) { const w = toDate(s).getUTCDay(); if (w && w < 6) n++; } return n; },
    // Finance
    PMT: (r, n, pv, fv = 0, type = 0) => (r === 0 ? -(pv + fv) / n : (-r * (pv * (1 + r) ** n + fv)) / ((1 + r * type) * ((1 + r) ** n - 1))),
    FV: (r, n, pmt, pv = 0, type = 0) => (r === 0 ? -(pv + pmt * n) : -(pv * (1 + r) ** n + (pmt * (1 + r * type) * ((1 + r) ** n - 1)) / r)),
    PV: (r, n, pmt, fv = 0, type = 0) => (r === 0 ? -(fv + pmt * n) : -(fv + (pmt * (1 + r * type) * ((1 + r) ** n - 1)) / r) / (1 + r) ** n),
    NPV: (r, ...v) => nums(v).reduce((t, x, i) => t + x / (1 + r) ** (i + 1), 0),
  };
  // IFERROR / ISERROR / IFNA need lazy evaluation; see compile().
  const LAZY = { IFERROR: 'E', IFNA: 'E', ISERROR: 'X', ISERR: 'X', ISNA: 'X' };

  const colNum = s => [...s.toUpperCase()].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);
  const colName = n => { let s = ''; for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; };
  const splitId = id => { const m = id.match(/^([A-Z]+)(\d+)$/); return [colNum(m[1]), +m[2]]; };

  const compiled = new Map();
  function compile(src) {
    if (compiled.has(src)) return compiled.get(src);
    const strs = [], names = [];
    // One left-to-right pass: "strings" and sheet prefixes ('quoted'! or Plain!) become placeholders, so no sheet name reaches new Function.
    let e = src.slice(1).replace(/"((?:[^"]|"")*)"|'((?:[^']|'')+)'!|(?<![\p{L}\p{N}_.])([\p{L}_][\p{L}\p{N}_.]*)!(?=\$?[A-Za-z]{1,3}\$?\d)/gu,
      (_, s, q, p) => (s !== undefined ? `__S${strs.push(s.replace(/""/g, '"')) - 1}__` : `__N${names.push(q !== undefined ? q.replace(/''/g, "'") : p) - 1}__!`));
    if (/#REF!/i.test(e)) fail('#REF!');
    e = e.toUpperCase().replace(/\$/g, '');
    e = e.replace(/<>/g, '!=').replace(/([^<>!=])=(?!=)/g, '$1==').replace(/&/g, '+""+').replace(/\^/g, '**').replace(/(?<![A-Z\d.])(\d+(?:\.\d+)?)%/g, '($1/100)')
      .replace(/\b([A-Z][A-Z0-9]*(?:\.[A-Z0-9]+)?)\s*\(/g, (_, n) => (LAZY[n] ? `${LAZY[n]}(()=>` : FN[n] ? `F["${n}"](` : fail('#NAME?')))
      .replace(/\bTRUE\b/g, 'true').replace(/\bFALSE\b/g, 'false')
      .replace(/(?<![\w."])(?:__N(\d+)__!)?([A-Z]{1,3}\d+)(?::([A-Z]{1,3}\d+))?\b/g, (_, n, a, b) => (b ? `R("${a}","${b}"` : `V("${a}"`) + (n === undefined ? '' : ',' + n) + ')');
    // Allow only our own tokens, numbers and operators, so a formula can never run other code.
    const rest = e.replace(/F\["[A-Z0-9.]+"\]\(|[EX]\(\(\)=>|[VR]\("[A-Z]{1,3}\d+"(,"[A-Z]{1,3}\d+")?(,\d+)?\)|__S\d+__|\btrue\b|\bfalse\b|\+""\+/g, ' ');
    if (!/^[\d\s.+\-*/%(),<>=!]*$/.test(rest)) fail(/[A-Z]/.test(rest) ? '#NAME?' : '#ERROR!');
    e = e.replace(/__S(\d+)__/g, (_, i) => JSON.stringify(strs[i]));
    let fn;
    try { fn = new Function('F', 'V', 'R', 'E', 'X', 'return (' + e + ');'); } catch { fail('#ERROR!'); }
    const out = { fn, names };
    compiled.set(src, out);
    return out;
  }
  const bad = v => typeof v === 'number' && !isFinite(v);
  const E = (thunk, alt = '') => { try { const v = thunk(); return bad(v) ? alt : v; } catch { return alt; } };
  const X = thunk => { try { return bad(thunk()); } catch { return true; } };

  // getRaw(sheet, id) returns what the user typed in a cell ("" if empty), or undefined if there is no such sheet.
  function createBook(getRaw) {
    let cache = new Map();
    const stack = new Set();

    function value(sheet, id) {
      const key = sheet.toLowerCase() + '!' + id;
      if (cache.has(key)) { const v = cache.get(key); if (v instanceof Error) throw v; return v; }
      if (stack.has(key)) fail('#CIRC!');
      const raw = getRaw(sheet, id);
      if (raw === undefined) fail('#REF!');
      stack.add(key);
      let v;
      try { v = compute(raw, sheet); } catch (err) { v = err; } finally { stack.delete(key); }
      cache.set(key, v);
      if (v instanceof Error) throw v;
      return v;
    }

    function compute(raw, sheet) {
      raw = String(raw);
      if (raw[0] !== '=') {
        const t = raw.trim();
        if (t !== '' && !isNaN(t)) return Number(t);
        if (/^-?[\d,]*\.?\d+%$/.test(t)) return Number(t.replace(/[,%]/g, '')) / 100;
        if (/^TRUE$|^FALSE$/i.test(t)) return t.toUpperCase() === 'TRUE';
        return raw;
      }
      const { fn, names } = compile(raw), at = i => (i === undefined ? sheet : names[i]);
      let v = fn(FN, (id, i) => { const x = value(at(i), id); return x === '' ? 0 : x; }, (a, b, i) => range(a, b, at(i)), E, X);
      if (Array.isArray(v)) v = v[0] ?? '';
      if (bad(v)) fail('#DIV/0!');
      return v;
    }

    function range(a, b, sheet) {
      const [c1, r1] = splitId(a), [c2, r2] = splitId(b);
      const out = [];
      for (let r = Math.min(r1, r2); r <= Math.max(r1, r2); r++)
        for (let c = Math.min(c1, c2); c <= Math.max(c1, c2); c++) out.push(value(sheet, colName(c) + r));
      out.w = Math.abs(c2 - c1) + 1;
      return out;
    }

    // Text to show in the cell (before number formatting).
    function display(sheet, id) {
      try {
        const v = value(sheet, id);
        if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
        if (typeof v === 'number') return String(Number(v.toPrecision(12)));
        return v;
      } catch (err) { return String(err.message).startsWith('#') ? err.message : '#ERROR!'; }
    }
    const reset = () => { cache = new Map(); };

    return {
      reset, value, display,
      // A view of one sheet; reset() clears the whole workbook cache.
      forSheet: getName => ({ value: id => value(getName(), id), display: id => display(getName(), id), reset }),
    };
  }

  // Single-sheet engine: a workbook with one unnamed sheet.
  const createSheet = getRaw => createBook((s, id) => (s === '' ? getRaw(id) ?? '' : undefined)).forSheet(() => '');

  // Rewrites cell references in a formula. fn(col, row, absCol, absRow, part, sheet) returns [col, row] or null (#REF!).
  // part is 'one', 'start' or 'end' (of a range); sheet is the unquoted Sheet! prefix or null. Text inside quotes is left alone.
  // A prefixed ref keeps its prefix as written unless pre(sheet) returns a replacement (prefix text incl. the "!").
  // Prefix syntax mirrors compile(): 'quoted'! or Plain! (not glued to a preceding word).
  function mapRefs(raw, fn, pre) {
    if (typeof raw !== 'string' || raw[0] !== '=') return raw;
    return raw.replace(
      /"(?:[^"]|"")*"|((?:'((?:[^']|'')+)'|(?<![\p{L}\p{N}_.])([\p{L}_][\p{L}\p{N}_.]*))!)?(?<![\p{L}\p{N}_.])(\$?)([A-Za-z]{1,3})(\$?)(\d+)(?::(\$?)([A-Za-z]{1,3})(\$?)(\d+))?(?![A-Za-z0-9_(])/gu,
      (m, pfx, q, bare, d1, c1, e1, r1, d2, c2, e2, r2) => {
        if (c1 === undefined) return m;
        const sheet = q !== undefined ? q.replace(/''/g, "'") : bare ?? null;
        const ref = (dc, c, dr, r, part) => { const res = fn(colNum(c), +r, !!dc, !!dr, part, sheet); return res ? `${dc}${colName(res[0])}${dr}${res[1]}` : null; };
        const head = pfx === undefined ? '' : (pre && pre(sheet)) ?? pfx;
        const a = ref(d1, c1, e1, r1, c2 ? 'start' : 'one'), b = c2 ? ref(d2, c2, e2, r2, 'end') : a;
        return a && b ? head + (c2 ? `${a}:${b}` : a) : '#REF!';
      });
  }
  // Copying a formula by (dc, dr): relative refs move, $ refs stay.
  const shiftFormula = (raw, dc, dr) => mapRefs(raw, (c, r, ac, ar) => { const nc = ac ? c : c + dc, nr = ar ? r : r + dr; return nc < 1 || nr < 1 ? null : [nc, nr]; });
  // Inserting (n > 0) or deleting (n < 0) rows/columns at index `at`. axis: 'row' | 'col'.
  // With target, only refs to that sheet shift (a ref's sheet is its prefix, else home); without, only unprefixed refs do.
  function insertShift(raw, axis, at, n, home, target) {
    return mapRefs(raw, (c, r, _ac, _ar, part, sheet) => {
      if (target === undefined ? sheet !== null : (sheet ?? home ?? '').toLowerCase() !== target.toLowerCase()) return [c, r];
      let v = axis === 'row' ? r : c;
      if (n > 0) { if (v >= at) v += n; }
      else if (v >= at - n) v += n;
      else if (v >= at) { if (part === 'one') return null; v = part === 'start' ? at : at - 1; if (v < 1) return null; }
      return axis === 'row' ? [c, v] : [v, r];
    });
  }
  const quoteSheet = name => (/^[\p{L}_][\p{L}\p{N}_.]*$/u.test(name) && !/^[A-Za-z]{1,3}\d+$/.test(name) ? name : `'${name.replace(/'/g, "''")}'`);
  const sameSheet = (a, b) => a !== null && a.toLowerCase() === b.toLowerCase();
  const renameSheetRefs = (raw, oldName, newName) => mapRefs(raw, (c, r) => [c, r], s => (sameSheet(s, oldName) ? quoteSheet(newName) + '!' : undefined));
  const deleteSheetRefs = (raw, name) => mapRefs(raw, (c, r, _a, _b, _p, s) => (sameSheet(s, name) ? null : [c, r]));

  const api = { createSheet, createBook, colName, colNum, splitId, mapRefs, shiftFormula, insertShift, quoteSheet, renameSheetRefs, deleteSheetRefs, fmtDate, toSerial, FUNCTIONS: Object.keys(FN).concat(Object.keys(LAZY)).sort() };
  if (typeof module !== 'undefined') module.exports = api; else root.Formula = api;
})(this);
