// Adds Grid charts to the .xlsx bytes SheetJS writes, as standard DrawingML chart parts (needs JSZip loaded).
const XlsxCharts = (() => {
  const EMU = 9525; // per px
  const NS_R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const esc = escapeHtml; // common.js
  const abs = a1 => a1.split(':').map(p => p.replace(/^([A-Z]+)(\d+)$/, '$$$1$$$2')).join(':');
  const strRef = (f, vals) => `<c:strRef><c:f>${esc(f)}</c:f><c:strCache><c:ptCount val="${vals.length}"/>${vals.map((v, i) => `<c:pt idx="${i}"><c:v>${esc(v)}</c:v></c:pt>`).join('')}</c:strCache></c:strRef>`;
  const numRef = (f, vals) => `<c:numRef><c:f>${esc(f)}</c:f><c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="${vals.length}"/>${vals.map((v, i) => `<c:pt idx="${i}"><c:v>${v}</c:v></c:pt>`).join('')}</c:numCache></c:numRef>`;

  function chartXml(sheetName, { ch, data, refs }) {
    const pre = `'${sheetName.replace(/'/g, "''")}'!`, t = ch.type;
    const scatter = t === 'scatter', round = t === 'pie' || t === 'doughnut';
    const ser = data.series.map((s, i) => {
      const tx = refs.names[i] ? `<c:tx>${strRef(pre + abs(refs.names[i]), [s.name])}</c:tx>` : `<c:tx><c:v>${esc(s.name)}</c:v></c:tx>`;
      const cat = refs.cats ? strRef(pre + abs(refs.cats), data.cats) : '';
      const val = numRef(pre + abs(refs.values[i]), s.values);
      return `<c:ser><c:idx val="${i}"/><c:order val="${i}"/>${tx}` + (scatter
        ? `<c:spPr><a:ln w="19050"><a:noFill/></a:ln></c:spPr>${cat && `<c:xVal>${cat}</c:xVal>`}<c:yVal>${val}</c:yVal><c:smooth val="0"/>`
        : `${cat && `<c:cat>${cat}</c:cat>`}<c:val>${val}</c:val>${t === 'line' ? '<c:smooth val="0"/>' : ''}`) + '</c:ser>';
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
    const ax = (tag, id, cross, pos, extra) => `<c:${tag}><c:axId val="${id}"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="${pos}"/>${tag === 'valAx' && pos === (horiz ? 'b' : 'l') ? '<c:majorGridlines/>' : ''}<c:numFmt formatCode="General" sourceLinked="1"/><c:tickLblPos val="nextTo"/><c:crossAx val="${cross}"/><c:crosses val="autoZero"/>${extra}</c:${tag}>`;
    const axes = round ? '' : scatter
      ? ax('valAx', 1, 2, 'b', '<c:crossBetween val="midCat"/>') + ax('valAx', 2, 1, 'l', '<c:crossBetween val="midCat"/>')
      : ax('catAx', 1, 2, horiz ? 'l' : 'b', '<c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="0"/>') + ax('valAx', 2, 1, horiz ? 'b' : 'l', '<c:crossBetween val="between"/>');
    const title = ch.title ? `<c:title><c:tx><c:rich><a:bodyPr/><a:p><a:r><a:t>${esc(ch.title)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title><c:autoTitleDeleted val="0"/>` : '<c:autoTitleDeleted val="1"/>';
    const legend = round || data.series.length > 1 ? '<c:legend><c:legendPos val="r"/><c:overlay val="0"/></c:legend>' : '';
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${NS_R}"><c:roundedCorners val="0"/><c:chart>${title}<c:plotArea><c:layout/>${plot()}${axes}</c:plotArea>${legend}<c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart></c:chartSpace>`;
  }

  // px from the cell area's top-left -> cell index (0-based) + offset in EMU.
  function cellAt(px, size) { let i = 0, acc = 0; while (acc + size(i) <= px) acc += size(i++); return [i, Math.round((px - acc) * EMU)]; }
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

  return { write };
})();
