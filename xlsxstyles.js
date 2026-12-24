// Cell styling in .xlsx/.xlsm: fonts, colors, fills, borders and alignment, both ways. SheetJS reads and writes only
// number formats, so read() takes the rest from the file's parts, and write() adds it to the bytes SheetJS made.
// Needs JSZip and, from common.js, escapeHtml. A style here is a Grid cell format (S().fmt) without its number keys.
const XlsxStyles = (() => {
  const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main', R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  // Excel's line styles: Grid's weight (1 thin, 2 thick) and the nearest line CSS can draw.
  const LINES = { thin: [1, '1px solid'], medium: [2, '2px solid'], thick: [2, '3px solid'], double: [2, '3px double'], dashed: [1, '1px dashed'], dotted: [1, '1px dotted'], hair: [1, '1px dotted'], dashDot: [1, '1px dashed'], dashDotDot: [1, '1px dashed'], mediumDashed: [2, '2px dashed'], mediumDashDot: [2, '2px dashed'], mediumDashDotDot: [2, '2px dashed'], slantDashDot: [2, '2px dashed'] };
  // One side of a cell's border as CSS. Formats can come from a file, so nothing but known styles and hex colors passes.
  const lineCss = (w, x) => `${Object.hasOwn(LINES, x?.s) ? LINES[x.s][1] : w === 2 ? '2px solid' : '1px solid'} ${/^#[0-9a-f]{6}$/i.test(x?.c) ? x.c : '#000'}`;
  const FONT = 'Calibri', SIZE = 11; // what a Grid cell without a format looks like
  const dom = x => { const d = new DOMParser().parseFromString(x, 'application/xml'); if (d.getElementsByTagName('parsererror').length) throw new Error('This part of the file is damaged.'); return d; };
  const kids = (n, name) => [...(n?.children || [])].filter(c => !name || c.localName === name), kid = (n, name) => kids(n, name)[0];
  const colNum = s => [...s].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
  const colName = n => { let s = ''; for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; };
  const hex2 = n => Math.min(255, Math.max(0, Math.round(n))).toString(16).padStart(2, '0');

  /* ---------- colors ---------- */
  const EGA = ['000000', 'ffffff', 'ff0000', '00ff00', '0000ff', 'ffff00', 'ff00ff', '00ffff'];
  const INDEXED = [...EGA, ...EGA, ...('800000 008000 000080 808000 800080 008080 c0c0c0 808080 9999ff 993366 ffffcc ccffff 660066 ff8080 0066cc ccccff 000080 ff00ff ffff00 00ffff 800080 800000 008080 0000ff 00ccff ccffff ccffcc ffff99 99ccff ff99cc cc99ff ffcc99 3366ff 33cccc 99cc00 ffcc00 ff9900 ff6600 666699 969696 003366 339966 003300 333300 993300 993366 333399 333333').split(' '), '000000', 'ffffff'];
  // Excel's tint: the lightness (HSL) moved towards black (below 0) or white (above 0).
  function tinted(hex, t) {
    if (!t) return hex;
    const [r, g, b] = [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16) / 255), max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
    let l = (max + min) / 2; const s = d ? d / (1 - Math.abs(2 * l - 1)) : 0, h = !d ? 0 : max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    l = t < 0 ? l * (1 + t) : l + (1 - l) * t;
    const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs(h % 2 - 1)), m = l - c / 2;
    return [[c, x, 0], [x, c, 0], [0, c, x], [0, x, c], [x, 0, c], [c, 0, x]][Math.floor(h) % 6].map(v => hex2((v + m) * 255)).join('');
  }
  // A color element as '#rrggbb'; null when it says automatic, or nothing usable.
  function colorOf(el, theme, indexed) {
    if (!el) return null;
    const at = n => el.getAttribute(n), rgb = at('rgb');
    let hex = null;
    if (rgb && /^([0-9a-f]{2})?[0-9a-f]{6}$/i.test(rgb)) hex = rgb.slice(-6).toLowerCase();
    else if (at('theme') != null) hex = theme[+at('theme')] || null;
    else if (at('indexed') != null) hex = +at('indexed') >= 64 ? null : indexed[+at('indexed')] || null;
    return hex && '#' + tinted(hex, Math.max(-1, Math.min(1, +at('tint') || 0)));
  }
  // The theme's colors in the order cells number them: light 1, dark 1, light 2, dark 2, the accents, the links.
  function themeColors(x) {
    const s = x && [...dom(x).getElementsByTagNameNS('*', 'clrScheme')][0];
    return ['lt1', 'dk1', 'lt2', 'dk2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink'].map((n, i) => {
      const c = kid(s, n)?.children[0], v = c?.getAttribute('lastClr') || c?.getAttribute('val') || '';
      return /^[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : ['ffffff', '000000'][i];
    });
  }
  // A Grid color (#rgb, #rrggbb or rgb(r,g,b)) as RRGGBB; '' for anything else.
  function toHex(c) {
    let m = /^#([0-9a-f]{6})$/i.exec(c || ''); if (m) return m[1].toUpperCase();
    m = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(c || ''); if (m) return m.slice(1).map(x => x + x).join('').toUpperCase();
    m = /^rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)$/i.exec(c || ''); return m ? m.slice(1).map(x => hex2(+x)).join('').toUpperCase() : '';
  }

  /* ---------- read ---------- */
  const LOST = { fill: 'patterned and gradient fills', border: 'diagonal borders', align: 'rotated, justified or shrunk text', script: 'superscript and subscript', rich: 'formatting of only part of a cell', empty: 'formatting of whole empty rows and columns' };
  const on = el => !!el && !/^(0|false|none)$/.test(el.getAttribute('val') || '');
  // One cell format of the file as [Grid style, what of it Grid can't show].
  function styleOf(xf, t) {
    const f = {}, lost = new Set(), at = (list, name) => list[+xf.getAttribute(name) || 0], color = el => colorOf(el, t.theme, t.indexed);
    const font = at(t.fonts, 'fontId');
    if (font && !(t.plain && font === t.fonts[0])) {
      for (const [k, name] of [['b', 'b'], ['i', 'i'], ['u', 'u'], ['s', 'strike']]) if (on(kid(font, name))) f[k] = true;
      const name = kid(font, 'name')?.getAttribute('val') || FONT, size = +kid(font, 'sz')?.getAttribute('val') || SIZE, fg = color(kid(font, 'color'));
      if (name !== FONT && /^[\p{L}\p{N} ._+&()'-]{1,64}$/u.test(name)) f.font = name; // it goes into the page's CSS: no quotes, ; or \
      if (size !== SIZE && size >= 1 && size <= 409) f.size = size;
      if (fg && fg !== '#000000') f.fg = fg;
      if (/script/.test(kid(font, 'vertAlign')?.getAttribute('val') || '')) lost.add('script');
    }
    const fill = at(t.fills, 'fillId'), pat = kid(fill, 'patternFill'), kind = pat?.getAttribute('patternType') || 'none';
    if (kid(fill, 'gradientFill') || !['none', 'solid'].includes(kind)) lost.add('fill');
    else if (kind === 'solid') f.bg = color(kid(pat, 'fgColor')) || '#ffffff';
    const border = at(t.borders, 'borderId');
    for (const side of kids(border)) {
      const style = side.getAttribute('style') || 'none', key = { top: 'bt', right: 'br', end: 'br', bottom: 'bb', left: 'bl', start: 'bl' }[side.localName];
      if (style === 'none') continue;
      if (!key || !LINES[style]) { lost.add('border'); continue; }
      f[key] = LINES[style][0];
      const c = color(kid(side, 'color')), more = {}; // what a plain black thin or medium line does not say
      if (!['thin', 'medium'].includes(style)) more.s = style;
      if (c && c !== '#000000') more.c = c;
      if (Object.keys(more).length) f[key + 'x'] = more;
    }
    const al = kid(xf, 'alignment'), a = n => al?.getAttribute(n) || '', h = a('horizontal'), v = a('vertical');
    if (['left', 'center', 'right'].includes(h)) f.al = h; else if (h && h !== 'general') lost.add('align');
    if (v === 'center') f.va = 'middle'; else if (v === 'top') f.va = 'top'; else if (v && v !== 'bottom') lost.add('align');
    if (/^(1|true)$/.test(a('wrapText'))) f.wrap = true;
    if (+a('indent') > 0) f.indent = Math.min(15, Math.round(+a('indent')));
    if (+a('textRotation') || /^(1|true)$/.test(a('shrinkToFit'))) lost.add('align');
    return [f, lost];
  }
  // A workbook's parts as read() here and XlsxRules.read need them; null when it has no workbook part.
  async function parts(bytes, relsOf) {
    const zip = await JSZip.loadAsync(bytes), text = p => p && zip.file(p)?.async('string');
    const wbPath = Object.values(await relsOf(zip, '')).find(r => r.type === 'officeDocument')?.path || 'xl/workbook.xml', wbXml = await text(wbPath);
    if (!wbXml) return null;
    const rels = await relsOf(zip, wbPath), part = type => text(Object.values(rels).find(r => r.type === type)?.path);
    const sx = await part('styles'), root = sx ? dom(sx).documentElement : null, list = (n, c) => kids(kid(root, n), c);
    const custom = kids(kid(kid(root, 'colors'), 'indexedColors')).map(c => (c.getAttribute('rgb') || '').slice(-6).toLowerCase());
    const t = { fonts: list('fonts', 'font'), fills: list('fills', 'fill'), borders: list('borders', 'border'), theme: themeColors(await part('theme')), indexed: INDEXED.map((c, i) => custom[i] || c) };
    // Desk 1.0 saved every workbook with SheetJS's own default font (Calibri 12): nobody chose it, so it is not a style.
    t.plain = /<Application>SheetJS<\/Application>/.test(await text('docProps/app.xml') || '') && t.fonts.length === 1;
    const sheets = [];
    for (const sh of dom(wbXml).getElementsByTagNameNS('*', 'sheet')) sheets.push({ name: sh.getAttribute('name'), state: sh.getAttribute('state') || 'visible', xml: await text(rels[sh.getAttributeNS(R, 'id')]?.path) });
    return { t, list, sheets, strings: await part('sharedStrings') || '' };
  }
  // bySheet[i]: cell id -> style, in workbook order. lost: in plain words, what of the used styling Grid can't keep.
  async function read(bytes, { cols, rows, relsOf }) {
    const lost = new Set(), bySheet = [], p = await parts(bytes, relsOf);
    if (!p) return { bySheet, lost: [] };
    const { t, list, strings } = p;
    const styles = list('cellXfs', 'xf').map(xf => styleOf(xf, t));
    for (const [i, { xml: x }] of p.sheets.entries()) {
      const out = bySheet[i] = {};
      if (!x) continue;
      if (/<(\w+:)?rPr\b/.test(x)) lost.add('rich');
      const rowStyle = {}, colStyle = [], seen = new Set(); let r = 0, c = 0, maxR = 0, maxC = 0;
      const use = s => { const st = styles[s]; if (st) st[1].forEach(n => lost.add(n)); return st?.[0]; };
      for (const [, tag, attrs] of x.matchAll(/<(?:\w+:)?(row|c|col)\b([^>]*)>/g)) {
        const at = n => attrs.match(new RegExp(`\\s${n}\\s*=\\s*["']([^"']*)["']`))?.[1];
        if (tag === 'col') { if (+at('style')) for (let n = +at('min'); n <= Math.min(cols, +at('max')); n++) colStyle[n] = +at('style'); continue; }
        if (tag === 'row') { r = +at('r') || r + 1; c = 0; if (+at('s') && r <= rows && /^(1|true)$/.test(at('customFormat') || '')) rowStyle[r] = +at('s'); continue; }
        const ref = /^([A-Z]+)(\d+)$/.exec(at('r') || ''); if (ref) { c = colNum(ref[1]); r = +ref[2]; } else c++;
        if (c > cols || r > rows) continue;
        const k = colName(c) + r, f = use(+at('s') || 0); seen.add(k); maxR = Math.max(maxR, r); maxC = Math.max(maxC, c);
        if (f && Object.keys(f).length) out[k] = { ...f };
      }
      // A row's or column's own style shows on its empty cells: kept as far as the sheet is used (a row wins over a column).
      const look = f => Object.fromEntries(Object.entries(f || {}).filter(([k]) => /^(bg|b[trbl]x?)$/.test(k)));
      for (const s of new Set([...Object.values(rowStyle), ...colStyle.filter(Boolean)])) if (Object.keys(look(use(s))).length) lost.add('empty'); // past the used area it is not kept
      for (let y = 1; y <= maxR; y++) for (let z = 1; z <= maxC; z++) {
        const k = colName(z) + y, s = rowStyle[y] || colStyle[z];
        if (s && !seen.has(k)) { const f = look(styles[s]?.[0]); if (Object.keys(f).length) out[k] = f; }
      }
    }
    if (/<(\w+:)?r\b[^>]*>\s*<(\w+:)?rPr\b/.test(strings)) lost.add('rich');
    return { bySheet, lost: Object.keys(LOST).filter(k => lost.has(k)).map(k => LOST[k]) };
  }

  /* ---------- write ---------- */
  function partsOf(f, numeric) {
    const size = +f.size >= 1 && +f.size <= 409 ? +f.size : SIZE, fg = toHex(f.fg), bg = toHex(f.bg);
    const font = `<font>${f.b ? '<b/>' : ''}${f.i ? '<i/>' : ''}${f.s ? '<strike/>' : ''}${f.u ? '<u/>' : ''}<sz val="${size}"/>${fg ? `<color rgb="FF${fg}"/>` : '<color theme="1"/>'}<name val="${escapeHtml(String(f.font || FONT))}"/><family val="2"/></font>`;
    const line = (tag, k) => { const w = f[k], x = f[k + 'x'], c = toHex(x?.c); return w ? `<${tag} style="${Object.hasOwn(LINES, x?.s) ? x.s : w === 2 ? 'medium' : 'thin'}"><color ${c ? `rgb="FF${c}"` : 'auto="1"'}/></${tag}>` : `<${tag}/>`; };
    // Excel uses an indent only with left alignment, which is how text without an alignment stands anyway.
    const h = f.al || (f.indent && !numeric ? 'left' : ''), v = { middle: 'center', top: 'top' }[f.va];
    const al = `${h ? ` horizontal="${h}"` : ''}${v ? ` vertical="${v}"` : ''}${f.wrap ? ' wrapText="1"' : ''}${f.indent ? ` indent="${Math.min(15, Math.max(0, Math.round(+f.indent) || 0))}"` : ''}`;
    return {
      font: f.b || f.i || f.s || f.u || fg || f.font || size !== SIZE ? font : '',
      fill: bg ? `<fill><patternFill patternType="solid"><fgColor rgb="FF${bg}"/><bgColor indexed="64"/></patternFill></fill>` : '',
      border: f.bt || f.br || f.bb || f.bl ? `<border>${line('left', 'bl')}${line('right', 'br')}${line('top', 'bt')}${line('bottom', 'bb')}<diagonal/></border>` : '',
      al: al ? `<alignment${al}/>` : '',
    };
  }
  // The .xlsx/.xlsm bytes from SheetJS with the styles of sheets[i].fmt added; the same bytes when no cell has any.
  async function write(bytes, sheets) {
    const plans = sheets.map(s => Object.entries(s.fmt).map(([k, f]) => [k, partsOf(f, s.cells[k] != null && s.cells[k] !== '' && !isNaN(s.cells[k]))]).filter(([, p]) => p.font || p.fill || p.border || p.al));
    if (!plans.some(p => p.length)) return bytes;
    const zip = await JSZip.loadAsync(bytes);
    let sx = await zip.file('xl/styles.xml').async('string');
    const inner = tag => sx.match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`))[1];
    const xfs = inner('cellXfs').match(/<xf\b[^>]*?(\/>|>[\s\S]*?<\/xf>)/g), numFmt = xfs.map(x => /numFmtId="(\d+)"/.exec(x)?.[1] || '0');
    // New entries go after SheetJS's own; equal ones are shared.
    const table = first => { const list = [...first], at = new Map(); return { list, add: x => { if (!x) return 0; if (!at.has(x)) at.set(x, list.push(x) - 1); return at.get(x); } }; };
    const fonts = table([inner('fonts').replace(/<sz val="12"\/>/, `<sz val="${SIZE}"/>`)]), fills = table(inner('fills').match(/<fill>[\s\S]*?<\/fill>/g)), borders = table([inner('borders')]), all = table(xfs);
    for (const [i, plan] of plans.entries()) {
      if (!plan.length) continue;
      const path = `xl/worksheets/sheet${i + 1}.xml`, x = await zip.file(path).async('string'), doc = dom(x), data = [...doc.getElementsByTagNameNS(NS, 'sheetData')][0];
      const rowsAt = new Map(kids(data, 'row').map(e => [+e.getAttribute('r'), e])), cellsAt = new Map([...data.getElementsByTagNameNS(NS, 'c')].map(e => [e.getAttribute('r'), e]));
      const pos = k => { const m = /^([A-Z]+)(\d+)$/.exec(k); return m && [colNum(m[1]), +m[2]]; };
      const sorted = plan.map(([k, p]) => [k, p, pos(k)]).filter(([, , at]) => at).sort((a, b) => a[2][1] - b[2][1] || a[2][0] - b[2][0]);
      for (const [k, p, [c, r]] of sorted) {
        let cell = cellsAt.get(k);
        if (!cell) { // an empty cell with a style: SheetJS writes none
          let row = rowsAt.get(r);
          if (!row) { row = doc.createElementNS(NS, 'row'); row.setAttribute('r', r); data.insertBefore(row, kids(data, 'row').find(e => +e.getAttribute('r') > r) || null); rowsAt.set(r, row); }
          cell = doc.createElementNS(NS, 'c'); cell.setAttribute('r', k); cellsAt.set(k, cell);
          row.insertBefore(cell, kids(row, 'c').find(e => pos(e.getAttribute('r'))[0] > c) || null);
        }
        const [a, b, d] = [fonts.add(p.font), fills.add(p.fill), borders.add(p.border)], n = numFmt[+cell.getAttribute('s') || 0];
        cell.setAttribute('s', all.add(`<xf numFmtId="${n}" fontId="${a}" fillId="${b}" borderId="${d}" xfId="0"${n !== '0' ? ' applyNumberFormat="1"' : ''}${a ? ' applyFont="1"' : ''}${b ? ' applyFill="1"' : ''}${d ? ' applyBorder="1"' : ''}${p.al ? ` applyAlignment="1">${p.al}</xf>` : '/>'}`));
      }
      const refs = [...cellsAt.keys()].map(pos), dim = kid(doc.documentElement, 'dimension');
      dim?.setAttribute('ref', `A1:${colName(Math.max(...refs.map(p => p[0])))}${Math.max(...refs.map(p => p[1]))}`);
      zip.file(path, '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' + new XMLSerializer().serializeToString(doc.documentElement));
    }
    for (const [tag, tb] of [['fonts', fonts], ['fills', fills], ['borders', borders], ['cellXfs', all]]) sx = sx.replace(new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?</${tag}>`), () => `<${tag} count="${tb.list.length}">${tb.list.join('')}</${tag}>`);
    zip.file('xl/styles.xml', sx);
    return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  }

  return { read, write, parts, dom, kids, kid, colorOf, toHex, colNum, colName, lineCss, NS };
})();
