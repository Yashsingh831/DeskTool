// Adds Grid charts to the .xlsx bytes SheetJS writes, as standard DrawingML chart parts (needs JSZip loaded).
const XlsxCharts = (() => {
  const EMU = 9525; // per px
  const NS_R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const esc = s => escapeHtml(String(s).replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '')); // common.js; XML forbids these control characters
  const abs = a1 => a1.split(':').map(p => p.replace(/^([A-Z]+)(\d+)$/, '$$$1$$$2')).join(':');
  const strRef = (f, vals) => `<c:strRef><c:f>${esc(f)}</c:f><c:strCache><c:ptCount val="${vals.length}"/>${vals.map((v, i) => `<c:pt idx="${i}"><c:v>${esc(v)}</c:v></c:pt>`).join('')}</c:strCache></c:strRef>`;
  const numRef = (f, vals) => `<c:numRef><c:f>${esc(f)}</c:f><c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="${vals.length}"/>${vals.map((v, i) => `<c:pt idx="${i}"><c:v>${v}</c:v></c:pt>`).join('')}</c:numCache></c:numRef>`;

  function chartXml(sheetName, { ch, data, refs }) {
    const pre = `'${(ch.sheet || sheetName).slice(0, 31).replace(/'/g, "''")}'!`, at = a1 => (ch.sheet === '#REF!' ? '#REF!' : pre + abs(a1)), t = ch.type;
    const scatter = t === 'scatter', round = t === 'pie' || t === 'doughnut';
    const ser = data.series.map((s, i) => {
      const tx = refs.names[i] ? `<c:tx>${strRef(at(refs.names[i]), [s.name])}</c:tx>` : `<c:tx><c:v>${esc(s.name)}</c:v></c:tx>`;
      const cat = refs.cats ? strRef(at(refs.cats), data.cats) : '';
      const val = numRef(at(refs.values[i]), s.values);
      // The colors Grid draws with; without them Excel uses the file's old default theme.
      const fill = n => `<a:solidFill><a:srgbClr val="${CHART_PALETTE[n % 10].slice(1).toUpperCase()}"/></a:solidFill>`;
      const look = round ? s.values.map((_, n) => `<c:dPt><c:idx val="${n}"/><c:bubble3D val="0"/><c:spPr>${fill(n)}</c:spPr></c:dPt>`).join('') : t === 'line' ? `<c:spPr><a:ln w="28575">${fill(i)}</a:ln></c:spPr><c:marker><c:symbol val="none"/></c:marker>` : `<c:spPr>${fill(i)}</c:spPr>${t === 'area' ? '' : '<c:invertIfNegative val="0"/>'}`; // or Excel draws negative bars white
      return `<c:ser><c:idx val="${i}"/><c:order val="${i}"/>${tx}` + (scatter
        ? `<c:spPr><a:ln w="19050"><a:noFill/></a:ln></c:spPr><c:marker><c:symbol val="circle"/><c:size val="7"/><c:spPr>${fill(i)}</c:spPr></c:marker>${cat && `<c:xVal>${cat}</c:xVal>`}<c:yVal>${val}</c:yVal><c:smooth val="0"/>`
        : `${look}${cat && `<c:cat>${cat}</c:cat>`}<c:val>${val}</c:val>${t === 'line' ? '<c:smooth val="0"/>' : ''}`) + '</c:ser>';
    }).join('');
    const axIds = '<c:axId val="1"/><c:axId val="2"/>';
    const bar = (dir, grp) => `<c:barChart><c:barDir val="${dir}"/><c:grouping val="${grp}"/><c:varyColors val="0"/>${ser}<c:gapWidth val="150"/>${grp === 'stacked' ? '<c:overlap val="100"/>' : ''}${axIds}</c:barChart>`;
    const plot = {
      col: () => bar('col', 'clustered'), stacked: () => bar('col', 'stacked'), bar: () => bar('bar', 'clustered'),
      line: () => `<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>${ser}<c:marker val="1"/>${axIds}</c:lineChart>`,
      area: () => `<c:areaChart><c:grouping val="standard"/><c:varyColors val="0"/>${ser}${axIds}</c:areaChart>`,
      scatter: () => `<c:scatterChart><c:scatterStyle val="lineMarker"/><c:varyColors val="0"/>${ser}${axIds}</c:scatterChart>`,
      pie: () => `<c:pieChart><c:varyColors val="1"/>${ser}<c:firstSliceAng val="0"/></c:pieChart>`,
      doughnut: () => `<c:doughnutChart><c:varyColors val="1"/>${ser}<c:firstSliceAng val="0"/><c:holeSize val="50"/></c:doughnutChart>`,
    }[t] || (() => bar('col', 'clustered'));
    const horiz = t === 'bar';
    const ax = (tag, id, cross, pos, extra) => `<c:${tag}><c:axId val="${id}"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="${pos}"/>${tag === 'valAx' && pos === (horiz ? 'b' : 'l') ? '<c:majorGridlines><c:spPr><a:ln w="9525"><a:solidFill><a:srgbClr val="D9D9D9"/></a:solidFill></a:ln></c:spPr></c:majorGridlines>' : ''}<c:numFmt formatCode="General" sourceLinked="1"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:crossAx val="${cross}"/><c:crosses val="autoZero"/>${extra}</c:${tag}>`;
    const axes = round ? '' : scatter
      ? ax('valAx', 1, 2, 'b', '<c:crossBetween val="midCat"/>') + ax('valAx', 2, 1, 'l', '<c:crossBetween val="midCat"/>')
      : ax('catAx', 1, 2, horiz ? 'l' : 'b', '<c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="0"/>') + ax('valAx', 2, 1, horiz ? 'b' : 'l', '<c:crossBetween val="between"/>');
    const title = ch.title ? `<c:title><c:tx><c:rich><a:bodyPr/><a:p><a:pPr><a:defRPr sz="1400" b="0"/></a:pPr><a:r><a:rPr lang="en-US" sz="1400" b="0"/><a:t>${esc(ch.title)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title><c:autoTitleDeleted val="0"/>` : '<c:autoTitleDeleted val="1"/>';
    const legend = round || data.series.length > 1 ? '<c:legend><c:legendPos val="r"/><c:overlay val="0"/></c:legend>' : '';
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${NS_R}"><c:roundedCorners val="0"/><c:chart>${title}<c:plotArea><c:layout/>${plot()}${axes}</c:plotArea>${legend}<c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart></c:chartSpace>`;
  }

  // px from the cell area's top-left -> cell index (0-based) + offset in EMU.
  function cellAt(px, size) { let i = 0, acc = 0; while (size(i) > 0 && acc + size(i) <= px) acc += size(i++); return [i, Math.round((px - acc) * EMU)]; }
  function anchor(ch, colW, rowH, n) {
    const cw = i => colW(i + 1), rh = () => rowH;
    const pt = (tag, x, y) => { const [c, co] = cellAt(Math.max(0, x), cw), [r, ro] = cellAt(Math.max(0, y), rh); return `<xdr:${tag}><xdr:col>${c}</xdr:col><xdr:colOff>${co}</xdr:colOff><xdr:row>${r}</xdr:row><xdr:rowOff>${ro}</xdr:rowOff></xdr:${tag}>`; };
    return `<xdr:twoCellAnchor>${pt('from', ch.x, ch.y)}${pt('to', ch.x + ch.w, ch.y + ch.h)}<xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${n + 1}" name="Chart ${n}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="rId${n}"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor>`;
  }
  const rels = list => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.join('')}</Relationships>`;
  const rel = (id, type, target) => `<Relationship Id="${id}" Type="${NS_R}/${type}" Target="${target}"/>`;

  async function write(bytes, sheets, geom) {
    if (!sheets.some(s => s.charts.length)) return bytes;
    const zip = await JSZip.loadAsync(bytes);
    const overrides = [];
    let chartN = 0, drawN = 0;
    for (const [si, s] of sheets.entries()) {
      if (!s.charts.length) continue;
      const sheetPath = `xl/worksheets/sheet${si + 1}.xml`, relsPath = `xl/worksheets/_rels/sheet${si + 1}.xml.rels`;
      const d = ++drawN, drawRels = [], anchors = [];
      s.charts.forEach((c, k) => {
        const n = ++chartN;
        zip.file(`xl/charts/chart${n}.xml`, chartXml(s.name, c));
        overrides.push(`<Override PartName="/xl/charts/chart${n}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>`);
        drawRels.push(rel(`rId${k + 1}`, 'chart', `../charts/chart${n}.xml`));
        anchors.push(anchor(c.ch, col => geom.colW(si, col), geom.rowH, k + 1));
      });
      zip.file(`xl/drawings/drawing${d}.xml`, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${NS_R}">${anchors.join('')}</xdr:wsDr>`);
      zip.file(`xl/drawings/_rels/drawing${d}.xml.rels`, rels(drawRels));
      overrides.push(`<Override PartName="/xl/drawings/drawing${d}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>`);
      // The sheet may already have rels (notes); add ours with an unused id.
      const old = (await zip.file(relsPath)?.async('string')) || rels([]);
      let rid = 1; while (old.includes(`Id="rId${rid}"`)) rid++;
      zip.file(relsPath, old.replace('</Relationships>', rel(`rId${rid}`, 'drawing', `../drawings/drawing${d}.xml`) + '</Relationships>'));
      // <drawing> goes before legacyDrawing / tableParts / extLst (schema order), else at the end.
      const xml = await zip.file(sheetPath).async('string'), tag = `<drawing r:id="rId${rid}"/>`;
      const at = xml.search(/<(legacyDrawing|legacyDrawingHF|picture|oleObjects|controls|webPublishItems|tableParts|extLst)[ >\/]/);
      zip.file(sheetPath, at >= 0 ? xml.slice(0, at) + tag + xml.slice(at) : xml.replace('</worksheet>', tag + '</worksheet>'));
    }
    const ct = await zip.file('[Content_Types].xml').async('string');
    zip.file('[Content_Types].xml', ct.replace('</Types>', overrides.join('') + '</Types>'));
    return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  }

  /* ---------- read ---------- */
  const dom = s => new DOMParser().parseFromString(s, 'application/xml');
  const all = (el, name) => [...el.getElementsByTagNameNS('*', name)];
  const kids = (el, name) => [...el.children].filter(e => e.localName === name), kid = (el, name) => kids(el, name)[0];
  const inExt = (el, stop) => { for (let e = el.parentNode; e && e !== stop; e = e.parentNode) if (e.localName === 'extLst') return true; return false; };
  const val = (el, name) => all(el, name)[0]?.getAttribute('val') || '';
  // A part's relationships: id -> { type, path }, targets resolved against the part's folder.
  async function relsOf(zip, part) {
    const dir = part.replace(/[^/]*$/, ''), x = await zip.file(dir + '_rels/' + part.slice(dir.length) + '.rels')?.async('string'), out = {};
    // One bad relationship (a hyperlink with a stray %, no Type) must not hide the rest.
    if (x) for (const r of all(dom(x), 'Relationship')) try { if (r.getAttribute('TargetMode') !== 'External') out[r.getAttribute('Id')] = { type: r.getAttribute('Type').split('/').pop(), path: decodeURIComponent(new URL(r.getAttribute('Target'), 'http://x/' + dir).pathname.slice(1)) }; } catch {}
    return out;
  }
  // "'Bob''s Q1'!$A$2:$A$7" -> ["Bob's Q1", 'A2:A7']; null for anything that isn't one sheet-qualified range.
  const splitRef = f => { const m = f.trim().match(/^(?:'((?:[^']|'')+)'|([^'!]+))!(\$?[A-Z]+\$?\d+(?::\$?[A-Z]+\$?\d+)?)$/i); return m && [m[1] ? m[1].replace(/''/g, "'") : m[2], m[3].replace(/\$/g, '').toUpperCase()]; };
  const TYPES = { lineChart: 'line', line3DChart: 'line', stockChart: 'line', areaChart: 'area', area3DChart: 'area', scatterChart: 'scatter', bubbleChart: 'scatter', pieChart: 'pie', pie3DChart: 'pie', ofPieChart: 'pie', doughnutChart: 'doughnut' };
  // A Grid chart (without position) from a chart part, or a string saying why it can't be one.
  function chartOf(doc, sheetName, geom, names) {
    // Combo charts: type from the first chart element, range over the series of all of them.
    const plot = all(doc, 'plotArea')[0], kinds = plot ? [...plot.children].filter(e => /Chart$/.test(e.localName)) : [], kind = kinds[0];
    if (!kind) return 'it has no data';
    const sers = kinds.flatMap(k => kids(k, 'ser')); // direct children only: extLst holds filtered series
    if (!sers.length || !sers.every(s => [...s.children].some(c => /^(val|yVal)$/.test(c.localName) && all(c, 'f').length))) return 'its data is not cell ranges';
    const fs = sers.flatMap(s => all(s, 'f').filter(f => !inExt(f, s)).map(f => f.textContent));
    if (fs.some(f => /!\$?[A-Z]+:\$?[A-Z]+$/i.test(f.trim()))) return 'it uses whole columns';
    const refs = fs.map(splitRef);
    if (refs.some(r => !r)) return 'its data is not cell ranges';
    const on = refs[0][0].toLowerCase(), data = names.find(n => n.toLowerCase() === on);
    if (refs.some(r => r[0].toLowerCase() !== on)) return 'its data is on more than one sheet';
    if (!data) return 'its data is in another workbook';
    // XLSX (SheetJS) is loaded whenever an .xlsx is opened.
    const box = refs.map(r => XLSX.utils.decode_range(r[1])).reduce((a, b) => ({ s: { c: Math.min(a.s.c, b.s.c), r: Math.min(a.s.r, b.s.r) }, e: { c: Math.max(a.e.c, b.e.c), r: Math.max(a.e.r, b.e.r) } }));
    if (box.e.c >= geom.cols || box.e.r >= geom.rows) return "its data is outside Grid's area";
    const bar = /^bar(3D)?Chart$/.test(kind.localName);
    const type = bar ? (val(kind, 'barDir') === 'bar' ? 'bar' : /stacked/i.test(val(kind, 'grouping')) ? 'stacked' : 'col') : TYPES[kind.localName] || 'col';
    const t = kid(plot.parentNode, 'title');
    return { type, ...(data === sheetName ? {} : { sheet: data }), range: XLSX.utils.encode_range(box), title: t ? (all(t, 't').length ? all(t, 't') : all(t, 'v')).map(e => e.textContent).join('') : '' };
  }

  async function read(bytes, geom) {
    const zip = await JSZip.loadAsync(bytes), bySheet = [], skipped = [];
    const text = p => zip.file(p)?.async('string');
    const wbPath = Object.values(await relsOf(zip, '')).find(r => r.type === 'officeDocument')?.path || 'xl/workbook.xml', wbXml = await text(wbPath);
    if (!wbXml) return { bySheet, skipped };
    const wbRels = await relsOf(zip, wbPath), names = all(dom(wbXml), 'sheet').map(s => s.getAttribute('name'));
    for (const [si, sh] of all(dom(wbXml), 'sheet').entries()) {
      const out = bySheet[si] = [], path = wbRels[sh.getAttributeNS(NS_R, 'id')]?.path;
      if (!path) continue;
      for (const d of Object.values(await relsOf(zip, path)).filter(r => r.type === 'drawing')) {
        const dx = await text(d.path), drels = await relsOf(zip, d.path);
        if (dx) for (const a of dom(dx).documentElement.children) {
          const c = all(a, 'chart')[0];
          if (!c) continue; // a picture or shape
          try {
            const cr = drels[c.getAttributeNS(NS_R, 'id')];
            if (cr.type === 'chartEx') { skipped.push("Grid can't show this chart type"); continue; }
            const ch = chartOf(dom(await text(cr.path)), sh.getAttribute('name'), geom, names);
            if (typeof ch === 'string') { skipped.push(ch); continue; }
            // Anchor cell + offset -> px from A1's corner (inverse of anchor()).
            const pt = p => { let x = +kid(p, 'colOff').textContent / EMU; for (let i = 0; i < +kid(p, 'col').textContent; i++) x += geom.colW(si, i + 1); return [x, +kid(p, 'row').textContent * geom.rowH + +kid(p, 'rowOff').textContent / EMU]; };
            const pos = kid(a, 'pos'), ext = kid(a, 'ext'), [x, y] = kid(a, 'from') ? pt(kid(a, 'from')) : [pos.getAttribute('x') / EMU, pos.getAttribute('y') / EMU];
            const [x2, y2] = kid(a, 'to') ? pt(kid(a, 'to')) : [x + ext.getAttribute('cx') / EMU, y + ext.getAttribute('cy') / EMU];
            out.push({ ...ch, x: Math.round(x), y: Math.round(y), w: Math.round(x2 - x), h: Math.round(y2 - y) });
          } catch { skipped.push('it could not be read'); }
        }
      }
    }
    return { bySheet, skipped };
  }

  return { write, read, relsOf };
})();
