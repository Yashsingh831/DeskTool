// What an .xlsx/.xlsm sheet does besides its cells: conditional formatting, dropdown lists, frozen panes and filters, both
// ways. SheetJS writes none of it (a filter only as a range). Uses XlsxStyles and, from common.js, escapeHtml.
const XlsxRules = (() => {
  const { NS, kids, kid, dom, toHex, colorOf, colNum, colName } = XlsxStyles;
  const LIST_MAX = 255; // Excel calls a file damaged when a typed-in list is longer
  const SCALE = ['F8696B', 'FFEB84', '63BE7B'], BAR = '8EB4E3'; // as grid.html's condStyles draws them
  const cellRef = k => { const m = /^\$?([A-Z]+)\$?(\d+)$/.exec(k); return m && [colNum(m[1]), +m[2]]; };
  // "A1:B9 D4" as [[c1, r1, c2, r2], …], cut to the grid; ranges wholly outside it are left out.
  const boxes = (sqref, cols, rows) => (sqref || '').trim().split(/\s+/).map(x => { const [a, b = a] = x.split(':').map(cellRef); return a && b && [a[0], a[1], Math.min(cols, b[0]), Math.min(rows, b[1])]; }).filter(b => b && b[0] <= b[2] && b[1] <= b[3]);
  const refOf = ([c1, r1, c2, r2]) => (c1 === c2 && r1 === r2 ? colName(c1) + r1 : `${colName(c1)}${r1}:${colName(c2)}${r2}`);
  const quoted = s => `"${String(s).replace(/"/g, '""')}"`, unquoted = f => { const m = /^"((?:[^"]|"")*)"$/.exec((f || '').trim()); return m && m[1].replace(/""/g, '"'); };
  const isNum = s => /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test((s ?? '').toString().trim());

  /* ---------- write ---------- */
  // Schema order: Excel refuses a sheet whose parts stand in another one.
  const ORDER = ['sheetPr', 'dimension', 'sheetViews', 'sheetFormatPr', 'cols', 'sheetData', 'sheetCalcPr', 'sheetProtection', 'protectedRanges', 'scenarios', 'autoFilter', 'sortState', 'dataConsolidate', 'customSheetViews', 'mergeCells', 'phoneticPr', 'conditionalFormatting', 'dataValidations', 'hyperlinks', 'printOptions', 'pageMargins', 'pageSetup', 'headerFooter', 'rowBreaks', 'colBreaks', 'customProperties', 'cellWatches', 'ignoredErrors', 'smartTags', 'drawing', 'legacyDrawing', 'legacyDrawingHF', 'picture', 'oleObjects', 'controls', 'webPublishItems', 'tableParts', 'extLst'];
  // One Grid rule as cfRule XML; '' for one that never colors anything (its value is not a number).
  function ruleXml(c, priority, dxfs) {
    const at = c.range.split(':')[0], num = v => (String(v ?? '').trim() === '' ? '0' : String(v).trim());
    const rule = (type, attrs, body = '') => `<cfRule type="${type}"${attrs} priority="${priority}"${body ? `>${body}</cfRule>` : '/>'}`, f = x => `<formula>${escapeHtml(x)}</formula>`;
    if (c.type === 'scale') return rule('colorScale', '', `<colorScale><cfvo type="min"/><cfvo type="percent" val="50"/><cfvo type="max"/>${SCALE.map(x => `<color rgb="FF${x}"/>`).join('')}</colorScale>`);
    if (c.type === 'bars') return rule('dataBar', '', `<dataBar><cfvo type="num" val="0"/><cfvo type="max"/><color rgb="FF${BAR}"/></dataBar>`);
    const fg = toHex(c.fg), bg = toHex(c.bg), dxf = `<dxf>${fg ? `<font><color rgb="FF${fg}"/></font>` : ''}${bg ? `<fill><patternFill><bgColor rgb="FF${bg}"/></patternFill></fill>` : ''}</dxf>`;
    const style = () => { let i = dxfs.indexOf(dxf); if (i < 0) i = dxfs.push(dxf) - 1; return ` dxfId="${i}"`; };
    const is = (op, ...v) => (v.every(isNum) ? rule('cellIs', `${style()} operator="${op}"`, v.map(f).join('')) : '');
    switch (c.type) {
      case 'gt': return is('greaterThan', num(c.v1));
      case 'lt': return is('lessThan', num(c.v1));
      case 'between': return is('between', num(c.v1), num(c.v2));
      case 'eq': return rule('cellIs', `${style()} operator="equal"`, f(isNum(c.v1) ? String(c.v1).trim() : quoted(c.v1 ?? '')));
      case 'text': return rule('containsText', `${style()} operator="containsText" text="${escapeHtml(String(c.v1 ?? ''))}"`, f(`NOT(ISERROR(SEARCH(${quoted(c.v1 ?? '')},${at})))`));
      case 'dup': return rule('duplicateValues', style());
      case 'top10': return rule('top10', `${style()} rank="10"`);
      case 'blank': return rule('containsBlanks', style(), f(`LEN(TRIM(${at}))=0`));
    }
    return '';
  }
  // The bytes with every sheet's rules added, and in plain words what could not be. shown(i, id): a cell's text as the
  // grid shows it; hidden(i): the rows its filter hides.
  async function write(bytes, sheets, { shown, hidden, grid = true }) {
    const notes = new Set(), need = sheets.map(s => s.cond.length || s.freeze?.row || s.freeze?.col || s.filter || !grid || Object.values(s.fmt).some(f => f.list));
    if (!need.some(Boolean)) return { bytes, notes: [] };
    const zip = await JSZip.loadAsync(bytes), dxfs = [];
    for (const [i, s] of sheets.entries()) {
      if (!need[i]) continue;
      const path = `xl/worksheets/sheet${i + 1}.xml`, doc = dom(await zip.file(path).async('string')), root = doc.documentElement;
      const add = xml => { const el = doc.importNode(dom(`<x xmlns="${NS}">${xml}</x>`).documentElement.firstElementChild, true), n = ORDER.indexOf(el.localName); root.insertBefore(el, kids(root).find(c => ORDER.indexOf(c.localName) > n) || null); return el; };
      const view = kid(kid(root, 'sheetViews'), 'sheetView'), { row, col } = s.freeze || {};
      if (view && !grid) view.setAttribute('showGridLines', '0');
      if (view && (row || col)) {
        const pane = row && col ? 'bottomRight' : row ? 'bottomLeft' : 'topRight';
        for (const x of [...dom(`<x xmlns="${NS}"><pane${col ? ' xSplit="1"' : ''}${row ? ' ySplit="1"' : ''} topLeftCell="${col ? 'B' : 'A'}${row ? 2 : 1}" activePane="${pane}" state="frozen"/><selection pane="${pane}"/></x>`).documentElement.children]) view.appendChild(doc.importNode(x, true));
      }
      const filter = kid(root, 'autoFilter');
      if (s.filter && filter) {
        const [[c1, r1], [, r2]] = s.filter.range.split(':').map(cellRef), data = kid(root, 'sheetData');
        for (const [c, hide] of Object.entries(s.filter.hide || {}).filter(([, h]) => h?.length).sort(([a], [b]) => a - b)) {
          const vals = new Set(); let blank = false;
          for (let r = r1 + 1; r <= r2; r++) { const k = colName(+c) + r, [raw, text] = shown(i, k); if (!hide.includes(raw)) { if (text === '') blank = true; else vals.add(text); } }
          filter.appendChild(doc.importNode(dom(`<filterColumn xmlns="${NS}" colId="${c - c1}"><filters${blank ? ' blank="1"' : ''}>${[...vals].map(v => `<filter val="${escapeHtml(v)}"/>`).join('')}</filters></filterColumn>`).documentElement, true));
        }
        for (const r of hidden(i)) {
          let el = kids(data, 'row').find(e => +e.getAttribute('r') === r);
          if (!el) { el = doc.createElementNS(NS, 'row'); el.setAttribute('r', r); data.insertBefore(el, kids(data, 'row').find(e => +e.getAttribute('r') > r) || null); }
          el.setAttribute('hidden', '1');
        }
      }
      // Grid draws a later rule over an earlier one; in Excel the lowest priority number wins.
      s.cond.forEach((c, n) => { const x = ruleXml(c, s.cond.length - n, dxfs); if (x) add(`<conditionalFormatting sqref="${c.range}">${x}</conditionalFormatting>`); });
      const lists = new Map();
      for (const [k, f] of Object.entries(s.fmt)) if (f.list) { const v = f.list.split(',').map(x => x.trim()).filter(Boolean).join(','); if (v) lists.set(v, [...(lists.get(v) || []), k]); }
      const ok = [...lists].filter(([v]) => v.length <= LIST_MAX || (notes.add(`Dropdown lists longer than ${LIST_MAX} characters can't be saved in an Excel file and were left out.`), false));
      if (ok.length) add(`<dataValidations count="${ok.length}">${ok.map(([v, ks]) => `<dataValidation type="list" allowBlank="1" showInputMessage="1" showErrorMessage="1" sqref="${columns(ks)}"><formula1>${escapeHtml(quoted(v))}</formula1></dataValidation>`).join('')}</dataValidations>`);
      zip.file(path, '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' + new XMLSerializer().serializeToString(root));
    }
    if (dxfs.length) { const p = 'xl/styles.xml', x = await zip.file(p).async('string'); zip.file(p, x.replace(/<dxfs\b[^>]*(\/>|>[\s\S]*?<\/dxfs>)/, () => `<dxfs count="${dxfs.length}">${dxfs.join('')}</dxfs>`)); }
    return { bytes: await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' }), notes: [...notes] };
  }
  // Cell ids as ranges down each column: "A2:A9 C4".
  function columns(ids) {
    const out = [];
    for (const [c, r] of ids.map(cellRef).sort((a, b) => a[0] - b[0] || a[1] - b[1])) { const last = out.at(-1); if (last && last[0] === c && last[3] === r - 1) last[3] = r; else out.push([c, r, c, r]); }
    return out.map(refOf).join(' ');
  }

  /* ---------- read ---------- */
  const LOST = { cond: 'some conditional formatting', list: 'data validation other than typed-in lists', filter: 'some filter conditions', freeze: 'frozen panes beyond the first row and column', hidden: 'hidden rows, columns or sheets', height: 'row heights' };
  // A cfRule as a Grid rule without its range, or null; whole: its result depends on all its cells together.
  function ruleOf(el, t, dxfs, lose) {
    const type = el.getAttribute('type'), op = el.getAttribute('operator'), f = kids(el, 'formula').map(x => x.textContent.trim()), on = n => /^(1|true)$/.test(el.getAttribute(n) || '');
    if (type === 'colorScale' || type === 'dataBar') {
      const box = kid(el, type), v = kids(box, 'cfvo').map(x => `${x.getAttribute('type')} ${x.getAttribute('val') || ''}`.trim()), colors = kids(box, 'color').map(c => (colorOf(c, t.theme, t.indexed) || '').slice(1).toUpperCase());
      if (type === 'colorScale') { if (colors.join() !== SCALE.join() || v[0] !== 'min' || v[2] !== 'max') return null; if (v[1] !== 'percent 50') lose('cond'); return { type: 'scale', whole: true }; }
      if (colors[0] !== BAR || v.join() !== 'num 0,max') lose('cond');
      return { type: 'bars', whole: true };
    }
    const dxf = dxfs[+(el.getAttribute('dxfId') ?? -1)], fill = kid(kid(dxf, 'fill'), 'patternFill'), font = kid(dxf, 'font'), color = x => colorOf(x, t.theme, t.indexed) || undefined;
    const look = { bg: color(kid(fill, 'bgColor')) || color(kid(fill, 'fgColor')), fg: color(kid(font, 'color')) };
    if (!look.bg && !look.fg) return null;
    if (kids(dxf).some(c => !['font', 'fill'].includes(c.localName)) || kids(font).some(c => c.localName !== 'color') || !['', 'solid'].includes(fill?.getAttribute('patternType') || '')) lose('cond');
    if (on('stopIfTrue')) lose('cond');
    const text = unquoted(f[0]);
    if (type === 'cellIs' && f.every(isNum) && f.length) { const g = { greaterThan: 'gt', lessThan: 'lt', between: 'between', equal: 'eq' }[op]; return g ? { type: g, v1: f[0], v2: f[1] || '', ...look } : null; }
    if (type === 'cellIs' && op === 'equal' && text != null) return { type: 'eq', v1: text, v2: '', ...look };
    if (type === 'containsText' && el.getAttribute('text') && /^NOT\(ISERROR\(SEARCH\("/.test(f[0] || '')) return { type: 'text', v1: el.getAttribute('text'), v2: '', ...look };
    if (type === 'duplicateValues') return { type: 'dup', v1: '', v2: '', ...look, whole: true };
    if (type === 'top10' && +el.getAttribute('rank') === 10 && !on('percent') && !on('bottom')) return { type: 'top10', v1: '', v2: '', ...look, whole: true };
    if (type === 'containsBlanks') return { type: 'blank', v1: '', v2: '', ...look };
    return null;
  }
  // Per sheet: { cond, lists: id -> values, freeze, filter, grid }; cells(sheet name or index, id) -> [value, text as shown].
  async function read(bytes, { cols, rows, relsOf, cells }) {
    const lost = new Set(), lose = k => lost.add(k), bySheet = [], p = await XlsxStyles.parts(bytes, relsOf);
    if (!p) return { bySheet, lost: [] };
    const dxfs = p.list('dxfs', 'dxf');
    for (const [i, { xml, state }] of p.sheets.entries()) {
      const out = bySheet[i] = { cond: [], lists: {}, freeze: { row: false, col: false }, filter: null, grid: true };
      if (state !== 'visible') lose('hidden');
      if (!xml) continue;
      // The cells can be many megabytes and are read elsewhere: only the rest goes through the XML parser.
      const at = xml.search(/<(\w+:)?sheetData\b/), end = /<\/(\w+:)?sheetData\s*>/.exec(xml), rowTags = [...xml.matchAll(/<(?:\w+:)?row\b([^>]*)>/g)].map(m => m[1]);
      const root = dom(end ? xml.slice(0, at) + xml.slice(end.index + end[0].length) : xml).documentElement;
      const yes = (el, n) => /^(1|true)$/.test(el?.getAttribute(n) || ''), all = n => kids(root, n);

      const view = kid(kid(root, 'sheetViews'), 'sheetView'), pane = kid(view, 'pane');
      if (/^(0|false)$/.test(view?.getAttribute('showGridLines') || '')) out.grid = false;
      if (/^frozen/.test(pane?.getAttribute('state') || '')) {
        const x = +pane.getAttribute('xSplit') || 0, y = +pane.getAttribute('ySplit') || 0;
        out.freeze = { row: y >= 1, col: x >= 1 }; if (x > 1 || y > 1) lose('freeze');
      }

      const af = kid(root, 'autoFilter'), box = boxes(af?.getAttribute('ref'), cols, rows)[0]; let filtered = false;
      if (box) {
        out.filter = { range: `${colName(box[0])}${box[1]}:${colName(box[2])}${box[3]}`, hide: {} };
        for (const fc of kids(af, 'filterColumn')) {
          const fs = kid(fc, 'filters'), c = box[0] + +fc.getAttribute('colId');
          if (!fs || kid(fs, 'dateGroupItem') || c > box[2]) { lose('filter'); continue; }
          const keep = new Set(kids(fs, 'filter').map(v => v.getAttribute('val').trim().toLowerCase())), hide = new Set();
          for (let r = box[1] + 1; r <= box[3]; r++) { const [v, text] = cells(i, colName(c) + r); if (text === '' ? !yes(fs, 'blank') : !keep.has(text.trim().toLowerCase())) hide.add(v); }
          if (hide.size) out.filter.hide[c] = [...hide]; filtered = true;
        }
      } else if (af) lose('filter');
      const has = (attrs, n) => new RegExp(`\\s${n}\\s*=\\s*["'](1|true)["']`).test(attrs);
      let r = 0;
      for (const a of rowTags) { r = +/\sr\s*=\s*["'](\d+)/.exec(a)?.[1] || r + 1; if (has(a, 'hidden') && !(filtered && r > box[1] && r <= box[3])) lose('hidden'); if (has(a, 'customHeight')) lose('height'); }
      if (kids(kid(root, 'cols')).some(c => yes(c, 'hidden'))) lose('hidden');

      const rules = [];
      for (const cf of all('conditionalFormatting')) {
        const at = boxes(cf.getAttribute('sqref'), cols, rows);
        for (const el of kids(cf, 'cfRule')) {
          const g = ruleOf(el, p.t, dxfs, lose); if (!g || !at.length) { lose('cond'); continue; }
          const { whole, ...rule } = g; if (whole && at.length > 1) lose('cond');
          for (const b of at) rules.push([+el.getAttribute('priority') || 0, { range: refOf(b), v1: '', v2: '', ...rule }]);
        }
      }
      out.cond = rules.sort((a, b) => b[0] - a[0]).map(x => x[1]);

      for (const dv of kids(kid(root, 'dataValidations'), 'dataValidation')) {
        const type = dv.getAttribute('type') || 'none', f = kid(dv, 'formula1')?.textContent.trim() || ''; if (type === 'none') continue;
        let list = type === 'list' ? unquoted(f) : null;
        if (list == null) lose('list');
        // Values taken from cells: the dropdown still works here, with the values as they are now.
        const m = type === 'list' && list == null && /^(?:(?:'((?:[^']|'')+)'|([^'!:]+))!)?(\$?[A-Z]+\$?\d+:\$?[A-Z]+\$?\d+)$/.exec(f);
        if (m) {
          const name = (m[1]?.replace(/''/g, "'") || m[2] || '').toLowerCase(), from = name ? p.sheets.findIndex(s => s.name.toLowerCase() === name) : i, [b] = boxes(m[3], cols, rows), v = [];
          if (from >= 0 && b) for (let y = b[1]; y <= b[3]; y++) for (let x = b[0]; x <= b[2]; x++) { const text = cells(from, colName(x) + y)[1].trim(); if (text) v.push(text); }
          if (v.length && !v.some(x => x.includes(','))) list = v.join(',');
        }
        if (list) for (const [c1, r1, c2, r2] of boxes(dv.getAttribute('sqref'), cols, rows)) for (let y = r1; y <= r2; y++) for (let x = c1; x <= c2; x++) out.lists[colName(x) + y] = list;
      }
      // Newer rules live in the extension list. A data bar there only repeats one above in more detail.
      const ext = kid(root, 'extLst');
      if (ext) { if ([...ext.getElementsByTagNameNS('*', 'cfRule')].some(e => e.getAttribute('type') !== 'dataBar')) lose('cond'); if (ext.getElementsByTagNameNS('*', 'dataValidation').length) lose('list'); }
    }
    return { bySheet, lost: Object.keys(LOST).filter(k => lost.has(k)).map(k => LOST[k]) };
  }

  return { read, write };
})();
