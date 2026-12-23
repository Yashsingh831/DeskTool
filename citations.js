// Citations & bibliography engine for Write. Works in the browser (window.Cite) and in Node (require).
// Pure: cleans sources, makes tags, and formats citations and bibliography entries as text segments
// {t, i?} (i = italic). Never returns HTML: callers render segments with textContent / TextRun.
(function (root) {
  const MAX_SOURCES = 2000, MAX_FIELD = 2000, MAX_PEOPLE = 100;
  const TAG_RE = /^[A-Za-z0-9_.-]{1,40}$/;
  // Same control-character strip as merge.js (\x0B is a line break, the rest are illegal in XML).
  const str = v => (v == null ? '' : String(v)).replace(/\x0B/g, '\n').replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\uFFFE\uFFFF]/g, '');
  const clip = v => str(v).slice(0, MAX_FIELD);
  const own = (o, k) => !!o && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, k);

  const STYLES = [
    { id: 'apa', name: 'APA (7th)', kind: 'author-date', heading: 'References' },
    { id: 'mla', name: 'MLA (9th)', kind: 'author-page', heading: 'Works Cited' },
    { id: 'chicago', name: 'Chicago (17th)', kind: 'author-date', heading: 'Bibliography' },
    { id: 'turabian', name: 'Turabian (9th)', kind: 'author-date', heading: 'Bibliography' },
    { id: 'ieee', name: 'IEEE', kind: 'numbered', bracket: '[]', heading: 'Bibliography' },
    { id: 'iso690-date', name: 'ISO 690 – First Element and Date', kind: 'author-date', heading: 'Bibliography' },
    { id: 'iso690-num', name: 'ISO 690 – Numerical Reference', kind: 'numbered', bracket: '()', heading: 'Bibliography' },
    { id: 'gost-name', name: 'GOST – Name Sort', kind: 'numbered', bracket: '[]', heading: 'Bibliography' },
    { id: 'gost-title', name: 'GOST – Title Sort', kind: 'numbered', bracket: '[]', heading: 'Bibliography' },
    { id: 'gb7714', name: 'GB7714 2005', kind: 'numbered', bracket: '[]', heading: 'Bibliography' },
    { id: 'harvard', name: 'Harvard – Anglia 2008', kind: 'author-date', heading: 'References' },
    { id: 'sist02', name: 'SIST02', kind: 'numbered', bracket: '[]', heading: 'Bibliography' },
  ];

  // Word's b:SourceType set. roles[0] is the role that stands in the author position.
  const ACC = ['YearAccessed', 'MonthAccessed', 'DayAccessed'], WEB = ['URL', ...ACC];
  const AET = ['Author', 'Editor', 'Translator'];
  const T = (id, label, roles, fields) => ({ id, label, roles, fields });
  const SOURCE_TYPES = [
    T('Book', 'Book', AET, ['Title', 'Year', 'City', 'Publisher', 'Volume', 'Edition', ...WEB, 'Medium', 'Comments']),
    T('BookSection', 'Book Section', AET, ['Title', 'BookTitle', 'Year', 'Pages', 'City', 'Publisher', 'Volume', 'Edition', ...WEB, 'Comments']),
    T('JournalArticle', 'Journal Article', AET, ['Title', 'JournalName', 'Year', 'Month', 'Day', 'Volume', 'Issue', 'Pages', ...WEB, 'Medium', 'Comments']),
    T('ArticleInAPeriodical', 'Article in a Periodical', AET, ['Title', 'PeriodicalTitle', 'Year', 'Month', 'Day', 'Volume', 'Issue', 'Pages', 'Edition', ...WEB, 'Comments']),
    T('ConferenceProceedings', 'Conference Proceedings', AET, ['Title', 'ConferenceName', 'Year', 'Pages', 'City', 'Publisher', 'Volume', ...WEB, 'Comments']),
    T('Report', 'Report', AET, ['Title', 'Year', 'Month', 'Day', 'ReportType', 'Institution', 'Publisher', 'City', 'Pages', ...WEB, 'Comments']),
    T('InternetSite', 'Web site', ['Author', 'Editor'], ['Title', 'InternetSiteTitle', 'ProductionCompany', 'Year', 'Month', 'Day', ...WEB, 'Comments']),
    T('DocumentFromInternetSite', 'Document from Web site', ['Author', 'Editor'], ['Title', 'InternetSiteTitle', 'ProductionCompany', 'Year', 'Month', 'Day', ...WEB, 'Comments']),
    T('ElectronicSource', 'Electronic Source', AET, ['Title', 'Year', 'Month', 'Day', 'City', 'Publisher', 'ProductionCompany', 'Medium', 'Edition', ...WEB, 'Comments']),
    T('Art', 'Art', ['Artist'], ['Title', 'Year', 'Institution', 'City', 'Medium', ...WEB, 'Comments']),
    T('SoundRecording', 'Sound Recording', ['Performer', 'Composer', 'Conductor'], ['Title', 'Year', 'City', 'ProductionCompany', 'Medium', 'URL', 'Comments']),
    T('Performance', 'Performance', ['Writer', 'Director', 'Performer'], ['Title', 'Year', 'Month', 'Day', 'Institution', 'City', 'ProductionCompany', 'Comments']),
    T('Film', 'Film', ['Director', 'Writer', 'Performer'], ['Title', 'Year', 'ProductionCompany', 'Country', 'Medium', 'URL', 'Comments']),
    T('Interview', 'Interview', ['Interviewee', 'Interviewer'], ['Title', 'Year', 'Month', 'Day', 'Medium', 'Publisher', 'City', ...WEB, 'Comments']),
    T('Patent', 'Patent', ['Inventor'], ['Title', 'Year', 'Month', 'Day', 'Country', 'PatentNumber', 'URL', 'Comments']),
    T('Case', 'Case', ['Counsel'], ['Title', 'Year', 'Month', 'Day', 'CaseNumber', 'Court', 'AbbreviatedCaseNumber', 'Volume', 'Pages', 'URL', 'Comments']),
    T('Misc', 'Miscellaneous', AET, ['Title', 'Year', 'Month', 'Day', 'City', 'Publisher', 'Medium', ...WEB, 'Comments']),
  ];
  const TYPE = Object.fromEntries(SOURCE_TYPES.map(t => [t.id, t]));
  const FIELDS = ['Title', 'Year', 'Month', 'Day', 'City', 'Publisher', 'JournalName', 'PeriodicalTitle', 'BookTitle', 'Volume', 'Issue', 'Pages', 'Edition', 'URL', 'YearAccessed', 'MonthAccessed', 'DayAccessed', 'Medium', 'Institution', 'ConferenceName', 'ReportType', 'InternetSiteTitle', 'ProductionCompany', 'Country', 'PatentNumber', 'CaseNumber', 'Court', 'AbbreviatedCaseNumber', 'Comments'];
  const ROLES = ['Author', 'Editor', 'Translator', 'Performer', 'Director', 'Interviewee', 'Interviewer', 'Inventor', 'Artist', 'Composer', 'Conductor', 'Writer', 'Counsel'];
  // Titles of works inside a container are quoted; standalone works are italic.
  const PART = new Set(['BookSection', 'JournalArticle', 'ArticleInAPeriodical', 'ConferenceProceedings', 'InternetSite', 'DocumentFromInternetSite']);
  const WEBT = new Set(['InternetSite', 'DocumentFromInternetSite']);
  const DATED = new Set(['ArticleInAPeriodical', 'InternetSite', 'DocumentFromInternetSite', 'ElectronicSource', 'Report']); // APA: month and day in the date

  // ---- untrusted input ----
  function cleanSource(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const tag = typeof raw.tag === 'string' ? raw.tag : '';
    if (!TAG_RE.test(tag)) return null;
    const out = { tag, type: own(TYPE, raw.type) ? raw.type : 'Misc', roles: {}, fields: {} };
    if (raw.placeholder === true) out.placeholder = true;
    const s = (o, k) => own(o, k) && typeof o[k] === 'string' ? clip(o[k]) : '';
    for (const k of FIELDS) { const v = s(raw.fields, k); if (v) out.fields[k] = v; }
    for (const role of ROLES) {
      const r = own(raw.roles, role) ? raw.roles[role] : null;
      if (!r || typeof r !== 'object') continue;
      if (own(r, 'corporate')) { const c = s(r, 'corporate'); if (c.trim()) out.roles[role] = { corporate: c }; continue; }
      if (!Array.isArray(r.people)) continue;
      const people = r.people.slice(0, MAX_PEOPLE).map(p => ({ last: s(p, 'last'), first: s(p, 'first'), middle: s(p, 'middle') })).filter(p => p.last || p.first || p.middle);
      if (people.length) out.roles[role] = { people };
    }
    return out;
  }

  // ---- source access ----
  const fv = (s, k) => String((s.fields && s.fields[k]) || '').trim();
  const typeOf = s => own(TYPE, s.type) ? TYPE[s.type] : TYPE.Misc;
  function contrib(s, role) {
    const r = role && s.roles && s.roles[role];
    if (!r) return null;
    if (typeof r.corporate === 'string' && r.corporate.trim()) return { corp: r.corporate.trim() };
    const people = (Array.isArray(r.people) ? r.people : []).filter(p => p && typeof p === 'object').map(p => ({ last: String(p.last || '').trim(), first: String(p.first || '').trim(), middle: String(p.middle || '').trim() })).filter(p => p.last || p.first || p.middle);
    return people.length ? { people } : null;
  }
  // A case has counsel, not an author: it is always listed by its title.
  const lead = s => s.type === 'Case' ? null : contrib(s, typeOf(s).roles[0]);

  function makeTag(src, taken) {
    const l = lead(src), p = l && l.people && l.people[0];
    const word = (l && (l.corp || p.last || p.first || p.middle)) || fv(src, 'Title');
    const base = (word.replace(/[^A-Za-z0-9]/g, '').slice(0, 3) || 'Src') + ((fv(src, 'Year').match(/\d+/) || [''])[0].slice(-2));
    const has = t => !!taken && taken.has(t);
    if (!has(base)) return base;
    for (let i = 1; ; i++) { // a..z, aa..
      let suf = '';
      for (let k = i; k > 0; k = Math.floor((k - 1) / 26)) suf = String.fromCharCode(97 + (k - 1) % 26) + suf;
      if (!has(base + suf)) return base + suf;
    }
  }

  // ---- names ----
  const given = p => [p.first, p.middle].filter(Boolean).join(' ');
  const initials = t => t.split(/\s+/).filter(Boolean).map(w => w.split('-').map(x => x ? x[0] + '.' : '').join('-')).join(' ');
  const inv = p => p.last && given(p) ? p.last + ', ' + given(p) : p.last || given(p);
  const invI = p => p.last && given(p) ? p.last + ', ' + initials(given(p)) : p.last || given(p);
  const norm = p => [given(p), p.last].filter(Boolean).join(' ');
  const normI = p => [initials(given(p)), p.last].filter(Boolean).join(' ');
  const surname = p => p.last || given(p);
  // serial: the comma before the last "and" in lists of three or more (APA, Chicago); ISO 690 and Harvard have none.
  function joinList(a, and, comma2, serial = true) {
    if (a.length < 2) return a[0] || '';
    if (a.length === 2) return a[0] + (comma2 ? ', ' : ' ') + and + ' ' + a[1];
    return a.slice(0, -1).join(', ') + (serial ? ', ' : ' ') + and + ' ' + a[a.length - 1];
  }
  const short = (l, and, max, serial) => l.corp || (l.people.length > max ? surname(l.people[0]) + ' et al.' : joinList(l.people.map(surname), and, false, serial));

  // ---- dates ----
  const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
  const ABBR = ['Jan.', 'Feb.', 'Mar.', 'Apr.', 'May', 'June', 'July', 'Aug.', 'Sept.', 'Oct.', 'Nov.', 'Dec.'];
  function mon(m, abbr) {
    const i = /^\d{1,2}$/.test(m) ? +m - 1 : MONTHS.indexOf(m.toLowerCase());
    if (i < 0 || i > 11) return m;
    return abbr ? ABBR[i] : MONTHS[i][0].toUpperCase() + MONTHS[i].slice(1);
  }
  const mdy = (m, d, y, abbr) => { const md = [m && mon(m, abbr), m && d].filter(Boolean).join(' '); return d && m && y ? md + ', ' + y : [md, y].filter(Boolean).join(' '); };
  const dmy = (m, d, y) => [m && d, m && mon(m, true), y].filter(Boolean).join(' ');
  const acc = s => [fv(s, 'MonthAccessed'), fv(s, 'DayAccessed'), fv(s, 'YearAccessed')];
  const dmyFull = (m, d, y) => [m && d, m && mon(m), y].filter(Boolean).join(' '); // 1 May 2020
  // Numeric dates: ISO (2020-05-01) and GOST (01.05.2020); a month that is not a month keeps the date as typed.
  function numDate(m, d, y, gost) {
    const i = /^\d{1,2}$/.test(m) ? +m - 1 : MONTHS.indexOf(m.toLowerCase()), z = v => String(v).padStart(2, '0');
    if (!y || (m && !(i >= 0 && i < 12)) || (d && !/^\d{1,2}$/.test(d))) return [d, m, y].filter(Boolean).join(' ');
    const parts = [y, m && z(i + 1), m && d && z(d)].filter(Boolean);
    return gost ? parts.reverse().join('.') : parts.join('-');
  }
  const pp = p => (/[-–—,]/.test(p) ? 'pp. ' : 'p. ') + p;

  // ---- segments ----
  // A piece is a string or a Seg[]; empty pieces are skipped by seq().
  const I = t => t ? [{ t, i: true }] : [];
  const Q = t => t ? [{ t: '\u201C' + t + '\u201D' }] : [];
  const segsOf = p => typeof p === 'string' ? (p ? [{ t: p }] : []) : (p || []).filter(x => x && x.t);
  const cat = (...ps) => ps.flatMap(segsOf);
  class Out {
    constructor() { this.s = []; }
    add(t, i) {
      if (!t) return this;
      const l = this.s[this.s.length - 1];
      if (l && !l.i === !i) l.t += t; else this.s.push(i ? { t, i: true } : { t });
      return this;
    }
    addSegs(segs) { for (const x of segsOf(segs)) this.add(x.t, x.i); return this; }
    // Adds a separator such as '. ' or ', ': never "Title?." or "M..", and inside a closing quote.
    punct(p) {
      const l = this.s[this.s.length - 1], mark = p[0];
      if (!l || (mark !== '.' && mark !== ',')) return this.add(p);
      const q = !l.i && l.t.endsWith('\u201D'), core = q ? l.t.slice(0, -1) : l.t, c = core.slice(-1);
      const skip = c === '?' || c === '!' || (mark === '.' && c === '.');
      if (q) { if (!skip) l.t = core + mark + '\u201D'; return this.add(p.slice(1)); }
      return this.add((skip ? '' : mark) + p.slice(1));
    }
    seq(pieces, sep) {
      let any = false;
      for (const piece of pieces) { const sg = segsOf(piece); if (!sg.length) continue; if (any) this.punct(sep); this.addSegs(sg); any = true; }
      return any;
    }
  }
  // sentences: a piece, or an array of pieces joined with ', '; each closed by '.'; tail follows unpunctuated (URLs).
  function build(sentences, tail) {
    const o = new Out();
    for (const s of sentences) {
      const x = new Out();
      const segArr = Array.isArray(s) && s.length && s.every(e => e && typeof e === 'object' && !Array.isArray(e));
      if (!x.seq(Array.isArray(s) && !segArr ? s : [s], ', ')) continue;
      if (o.s.length) o.punct('. ');
      o.addSegs(x.s);
    }
    if (tail) { if (o.s.length) o.punct('. '); o.add(tail); } else o.punct('.');
    return o;
  }
  const titleSegs = s => PART.has(s.type) ? Q(fv(s, 'Title')) : I(fv(s, 'Title'));
  const many = n => n > 1;
  function caseLine(s, year) { // "Name, 347 U.S. 483 (Court 1954)"
    const num = fv(s, 'AbbreviatedCaseNumber') || fv(s, 'CaseNumber');
    const paren = [fv(s, 'Court'), year].filter(Boolean).join(' ');
    return [fv(s, 'Title'), [num, paren && '(' + paren + ')'].filter(Boolean).join(' ')];
  }

  // ---- styles ----
  const RULES = {};

  RULES.apa = {
    sort: ['name', 'year', 'title'], nd: true,
    names(l, s) {
      if (l.corp) return l.corp;
      const a = l.people.map(invI);
      const t = a.length > 20 ? a.slice(0, 19).join(', ') + ', . . . ' + a[a.length - 1] : joinList(a, '&', true);
      return s.type === 'Film' ? t + (many(l.people.length) ? ' (Directors)' : ' (Director)') : t;
    },
    cite: (l, s) => short(l, '&', 2),
    entry(s, x) {
      const l = lead(s), au = l ? this.names(l, s) : '', t = fv(s, 'Title');
      const dated = DATED.has(s.type) && fv(s, 'Month') ? [fv(s, 'Month') && mon(fv(s, 'Month')), fv(s, 'Day')].filter(Boolean).join(' ') : '';
      const date = '(' + [x.year, dated].filter(Boolean).join(', ') + ')';
      const url = fv(s, 'URL'), [am, ad, ay] = acc(s);
      let tail = url;
      if (url && WEBT.has(s.type) && ay && x.year === 'n.d.') tail = 'Retrieved ' + mdy(am, ad, ay) + ', from ' + url;
      if (s.type === 'Case') return build([caseLine(s, fv(s, 'Year'))], url);
      const ital = (extra) => cat(I(t), extra);
      let title, rest;
      const pub = fv(s, 'Publisher'), ed = fv(s, 'Edition'), vol = fv(s, 'Volume');
      switch (s.type) {
        case 'Book': title = ital(ed || vol ? ' (' + [ed && ed + ' ed.', vol && 'Vol. ' + vol].filter(Boolean).join(', ') + ')' : ''); rest = [[pub]]; break;
        case 'BookSection': {
          const e = contrib(s, 'Editor'), en = e ? (e.corp || joinList(e.people.map(normI), '&', false)) + (e.people && many(e.people.length) ? ' (Eds.), ' : ' (Ed.), ') : '';
          title = t; rest = [[cat('In ' + en, I(fv(s, 'BookTitle')), fv(s, 'Pages') ? ' (' + pp(fv(s, 'Pages')) + ')' : '')], [pub]]; break;
        }
        case 'JournalArticle': case 'ArticleInAPeriodical': {
          const jn = fv(s, s.type === 'JournalArticle' ? 'JournalName' : 'PeriodicalTitle'), iss = fv(s, 'Issue');
          title = t; rest = [[cat(I([jn, vol].filter(Boolean).join(', ')), iss ? '(' + iss + ')' : ''), fv(s, 'Pages')]]; break;
        }
        case 'ConferenceProceedings': title = t; rest = [[cat('In ', I(fv(s, 'ConferenceName')), fv(s, 'Pages') ? ' (' + pp(fv(s, 'Pages')) + ')' : '')], [pub]]; break;
        case 'Report': title = ital(fv(s, 'ReportType') ? ' (' + fv(s, 'ReportType') + ')' : ''); rest = [[pub || fv(s, 'Institution')]]; break;
        case 'InternetSite': case 'DocumentFromInternetSite': title = I(t); rest = [[fv(s, 'InternetSiteTitle') || fv(s, 'ProductionCompany')]]; break;
        default: {
          const medium = fv(s, 'Medium') || (s.type === 'Film' ? 'Film' : '');
          if (s.type === 'Patent') title = ital(' (' + [fv(s, 'Country'), 'Patent No. ' + fv(s, 'PatentNumber')].filter(Boolean).join(' ') + ')');
          else title = ital(medium ? ' [' + medium + ']' : '');
          rest = [[fv(s, 'ProductionCompany') || pub || fv(s, 'Institution'), s.type === 'Art' ? fv(s, 'City') : '']];
        }
      }
      if (s.type === 'Patent' && !fv(s, 'PatentNumber')) title = I(t);
      // No author: the title moves into the author position, before the date.
      return build(au ? [au, date, title, ...rest] : [title, date, ...rest], tail);
    },
    inCite(name, year, pages) { const o = new Out(); o.seq([name, year, pages && pp(pages)], ', '); return o.s; },
  };

  RULES.mla = {
    sort: ['name', 'title'], nd: false,
    names(l, s) {
      if (l.corp) return l.corp;
      const a = l.people, t = a.length === 1 ? inv(a[0]) : a.length === 2 ? inv(a[0]) + ', and ' + norm(a[1]) : inv(a[0]) + ', et al.';
      return s.type === 'Film' ? t + (many(a.length) ? ', directors' : ', director') : t;
    },
    cite: (l, s) => short(l, 'and', 2),
    entry(s, x) {
      const l = lead(s), au = l ? this.names(l, s) : '';
      const date = dmy(fv(s, 'Month'), fv(s, 'Day'), fv(s, 'Year'));
      const url = fv(s, 'URL').replace(/^https?:\/\//i, ''), [am, ad, ay] = acc(s);
      const accessed = ay ? 'Accessed ' + dmy(am, ad, ay) : '';
      const pub = fv(s, 'Publisher'), vol = fv(s, 'Volume') && 'vol. ' + fv(s, 'Volume'), ed = fv(s, 'Edition') && fv(s, 'Edition') + ' ed.';
      const pages = fv(s, 'Pages') && pp(fv(s, 'Pages'));
      let c;
      switch (s.type) {
        case 'Book': c = [ed, vol, pub, date]; break;
        case 'BookSection': {
          const e = contrib(s, 'Editor'), en = e && (e.corp || (e.people.length > 2 ? norm(e.people[0]) + ' et al.' : joinList(e.people.map(norm), 'and', false)));
          c = [I(fv(s, 'BookTitle')), en && 'edited by ' + en, ed, vol, pub, date, pages]; break;
        }
        case 'JournalArticle': case 'ArticleInAPeriodical':
          c = [I(fv(s, s.type === 'JournalArticle' ? 'JournalName' : 'PeriodicalTitle')), vol, fv(s, 'Issue') && 'no. ' + fv(s, 'Issue'), date, pages]; break;
        case 'ConferenceProceedings': c = [I(fv(s, 'ConferenceName')), vol, pub, date, pages]; break;
        case 'Report': c = [fv(s, 'ReportType'), pub || fv(s, 'Institution'), date, pages]; break;
        case 'InternetSite': case 'DocumentFromInternetSite': c = [I(fv(s, 'InternetSiteTitle')), fv(s, 'ProductionCompany'), date]; break;
        case 'Patent': c = [[fv(s, 'Country'), fv(s, 'PatentNumber') && 'Patent ' + fv(s, 'PatentNumber')].filter(Boolean).join(' '), date]; break;
        case 'Case': c = [fv(s, 'AbbreviatedCaseNumber') || fv(s, 'CaseNumber'), fv(s, 'Court'), date]; break;
        default: c = [fv(s, 'Medium'), fv(s, 'ProductionCompany') || pub || fv(s, 'Institution'), s.type === 'Art' ? fv(s, 'City') : '', date];
      }
      return build([au, titleSegs(s), [...c, url], accessed]);
    },
    inCite(name, year, pages) { const o = new Out(); o.seq([name, pages], ' '); return o.s; },
  };

  RULES.chicago = {
    sort: ['name', 'year', 'title'], nd: true,
    names(l, s) {
      if (l.corp) return l.corp;
      const a = [inv(l.people[0]), ...l.people.slice(1).map(norm)];
      const t = a.length > 10 ? a.slice(0, 7).join(', ') + ', et al.' : joinList(a, 'and', true);
      return s.type === 'Film' ? t + (many(a.length) ? ', dirs.' : ', dir.') : t;
    },
    cite: (l, s) => short(l, 'and', 3),
    entry(s, x) {
      const l = lead(s), au = l ? this.names(l, s) : '';
      const where = (p) => [fv(s, 'City'), p].filter(Boolean).join(': ');
      const pub = fv(s, 'Publisher'), m = fv(s, 'Month'), d = fv(s, 'Day'), y = fv(s, 'Year');
      const [am, ad, ay] = acc(s), url = fv(s, 'URL');
      const pages = fv(s, 'Pages'), vol = fv(s, 'Volume');
      let rest;
      switch (s.type) {
        case 'Book': rest = [fv(s, 'Edition') && fv(s, 'Edition') + ' ed.', vol && 'Vol. ' + vol, where(pub)]; break;
        case 'BookSection': {
          const e = contrib(s, 'Editor'), en = e && (e.corp || joinList(e.people.map(norm), 'and', false));
          rest = [[cat('In ', I(fv(s, 'BookTitle'))), en && 'edited by ' + en, pages], where(pub)]; break;
        }
        case 'JournalArticle': {
          const tail = [vol, fv(s, 'Issue') && 'no. ' + fv(s, 'Issue')].filter(Boolean).join(', ') + (m ? ' (' + mon(m) + ')' : '') + (pages ? ': ' + pages : '');
          rest = [cat(I(fv(s, 'JournalName')), tail.trim() && (tail.startsWith(': ') ? tail : ' ' + tail.trim()))]; break;
        }
        case 'ArticleInAPeriodical': rest = [[I(fv(s, 'PeriodicalTitle')), mdy(m, d, y), pages]]; break;
        case 'ConferenceProceedings': rest = [[cat('In ', I(fv(s, 'ConferenceName'))), pages], where(pub)]; break;
        case 'Report': rest = [fv(s, 'ReportType'), where(pub || fv(s, 'Institution'))]; break;
        case 'InternetSite': case 'DocumentFromInternetSite':
          rest = [[fv(s, 'InternetSiteTitle'), fv(s, 'ProductionCompany')], m ? 'Last modified ' + mdy(m, d, y) : ay ? 'Accessed ' + mdy(am, ad, ay) : '']; break;
        case 'Patent': rest = [[fv(s, 'Country'), 'Patent ' + fv(s, 'PatentNumber')].filter(Boolean).join(' ').replace(/ ?Patent $/, '')]; break;
        default: rest = [fv(s, 'Medium'), where(fv(s, 'ProductionCompany') || pub || fv(s, 'Institution'))];
      }
      if (s.type === 'Case') return build([caseLine(s, y), url]);
      return build(au ? [au, x.year, titleSegs(s), ...rest, url] : [titleSegs(s), x.year, ...rest, url]);
    },
    inCite(name, year, pages) { const a = new Out(); a.seq([name, year], ' '); const o = new Out(); o.seq([a.s, pages], ', '); return o.s; },
  };

  RULES.ieee = {
    sort: null, // uncited sources follow in the order they were added
    names(l) {
      if (l.corp) return l.corp;
      return l.people.length >= 7 ? normI(l.people[0]) + ' et al.' : joinList(l.people.map(normI), 'and', false);
    },
    entry(s, x) {
      const l = lead(s), au = l ? this.names(l) : '';
      const m = fv(s, 'Month'), d = fv(s, 'Day'), y = fv(s, 'Year'), date = mdy(m, d, y, true);
      const pages = fv(s, 'Pages') && pp(fv(s, 'Pages')), url = fv(s, 'URL'), [am, ad, ay] = acc(s);
      const where = (p) => [fv(s, 'City'), p].filter(Boolean).join(': ');
      const vol = fv(s, 'Volume') && 'vol. ' + fv(s, 'Volume'), pub = fv(s, 'Publisher');
      const online = url ? '[Online]. Available: ' + url : '';
      const t = fv(s, 'Title'), ed = fv(s, 'Edition') && fv(s, 'Edition') + ' ed.';
      let sent;
      switch (s.type) {
        case 'Book': sent = [[au, I(t), ed, vol], [where(pub), y]]; break;
        case 'BookSection': {
          const e = contrib(s, 'Editor'), en = e && (e.corp || joinList(e.people.map(normI), 'and', false) + (many(e.people.length) ? ', Eds' : ', Ed'));
          sent = [[au, Q(t), cat('in ', I(fv(s, 'BookTitle'))), ed, en], [where(pub), y, pages]]; break;
        }
        case 'JournalArticle': case 'ArticleInAPeriodical':
          sent = [[au, Q(t), I(fv(s, s.type === 'JournalArticle' ? 'JournalName' : 'PeriodicalTitle')), vol, fv(s, 'Issue') && 'no. ' + fv(s, 'Issue'), pages, date]]; break;
        case 'ConferenceProceedings': sent = [[au, Q(t), fv(s, 'ConferenceName') && cat('in ', I('Proc. ' + fv(s, 'ConferenceName'))), fv(s, 'City'), y, pages]]; break;
        case 'Report': sent = [[au, Q(t), fv(s, 'Institution') || pub, fv(s, 'City'), fv(s, 'ReportType'), date]]; break;
        case 'InternetSite': case 'DocumentFromInternetSite':
          sent = [au, Q(t), fv(s, 'InternetSiteTitle'), ay ? 'Accessed: ' + mdy(am, ad, ay, true) : '']; break;
        case 'Patent': sent = [[au, Q(t), [fv(s, 'Country'), fv(s, 'PatentNumber') && 'Patent ' + fv(s, 'PatentNumber')].filter(Boolean).join(' '), date]]; break;
        case 'Case': sent = [caseLine(s, y)]; break;
        default: sent = [[au, I(t), fv(s, 'Medium')], [where(fv(s, 'ProductionCompany') || pub || fv(s, 'Institution')), date]];
      }
      return build(sent, online);
    },
  };

  // Turabian 9th author-date follows Chicago 17th author-date (its quick guide shows the same entries and et al. rules).
  RULES.turabian = RULES.chicago;

  // ISO 690: one pattern for both systems; numbered moves the year from after the creator into the publication area.
  const isoNames = l => l.corp || (l.people.length > 3 ? inv(l.people[0]) + ' et al.' : joinList(l.people.map(inv), 'and', false, false));
  function isoEntry(s, x, num) {
    const l = lead(s), au = l ? isoNames(l) : '';
    const y = fv(s, 'Year'), m = fv(s, 'Month'), d = fv(s, 'Day'), yr = num ? y : '', url = fv(s, 'URL'), [am, ad, ay] = acc(s);
    const where = (p) => [fv(s, 'City'), p].filter(Boolean).join(': ');
    const pub = fv(s, 'Publisher'), vol = fv(s, 'Volume'), iss = fv(s, 'Issue'), pages = fv(s, 'Pages') && pp(fv(s, 'Pages'));
    const t = fv(s, 'Title'), ed = fv(s, 'Edition') && fv(s, 'Edition') + ' ed.';
    const viewed = ay ? '[viewed ' + dmyFull(am, ad, ay) + ']' : '', tail = url && 'Available from: ' + url;
    const front = title => num ? (au ? [au, title] : [title]) : (au ? [au, x.year, title] : [title, x.year]);
    let title = I(t), rest;
    switch (s.type) {
      case 'Book': rest = [ed, vol && 'Vol. ' + vol, [where(pub), yr]]; break;
      case 'BookSection': {
        const e = contrib(s, 'Editor'), en = e && (e.corp || joinList(e.people.map(inv), 'and', false, false));
        title = t; rest = [fv(s, 'BookTitle') && cat('In: ', en ? en + ', ed. ' : '', I(fv(s, 'BookTitle'))), ed, [where(pub), yr, pages]]; break;
      }
      case 'JournalArticle': case 'ArticleInAPeriodical':
        title = t; rest = [I(fv(s, s.type === 'JournalArticle' ? 'JournalName' : 'PeriodicalTitle')), [yr, vol && 'vol. ' + vol, iss && 'no. ' + iss, pages]]; break;
      case 'ConferenceProceedings': title = t; rest = [fv(s, 'ConferenceName') && cat('In: ', I(fv(s, 'ConferenceName'))), [where(pub), yr, pages]]; break;
      case 'Report': rest = [fv(s, 'ReportType'), [where(pub || fv(s, 'Institution')), yr]]; break;
      case 'InternetSite': case 'DocumentFromInternetSite':
        // the viewed date belongs to the date element: "Site, 31 October 2019 [viewed 1 May 2020]."
        title = t ? cat(I(t), ' [online]') : '[online]';
        return build([...front(title), [[fv(s, 'InternetSiteTitle') || fv(s, 'ProductionCompany'), num ? dmyFull(m, d, y) : ''].filter(Boolean).join(', '), viewed].filter(Boolean).join(' ')], tail);
      case 'Patent': rest = [[[fv(s, 'Country'), fv(s, 'PatentNumber') && 'Patent ' + fv(s, 'PatentNumber')].filter(Boolean).join(' '), num ? dmyFull(m, d, y) : '']]; break;
      case 'Case': return build([caseLine(s, y), viewed], tail);
      default: title = cat(I(t), fv(s, 'Medium') ? ' [' + fv(s, 'Medium') + ']' : ''); rest = [[where(fv(s, 'ProductionCompany') || pub || fv(s, 'Institution')), yr]];
    }
    return build([...front(title), ...rest, viewed], tail);
  }
  RULES['iso690-date'] = {
    sort: ['name', 'year', 'title'], nd: true,
    cite: l => short(l, 'and', 3, false),
    entry: (s, x) => isoEntry(s, x, false),
    inCite(name, year, pages) { const a = new Out(); a.seq([name, year], ' '); const o = new Out(); o.seq([a.s, pages && pp(pages)], ', '); return o.s; },
  };
  RULES['iso690-num'] = { sort: null, entry: (s, x) => isoEntry(s, x, true) };

  // GOST 7.1-2003 areas joined by ". – "; URL and access date as GOST R 7.0.5-2008. Labels in English.
  // 1-3 authors: the first heads the entry; 4 or more: under the title; 5 or more: the first three [et al.].
  function gostEntry(s) {
    const l = lead(s), ps = l && l.people;
    const head = ps && ps.length <= 3 ? invI(ps[0]) : '';
    const resp = !l ? '' : l.corp || (ps.length > 4 ? ps.slice(0, 3).map(normI).join(', ') + ' [et al.]' : ps.map(normI).join(', '));
    const y = fv(s, 'Year'), url = fv(s, 'URL'), [am, ad, ay] = acc(s), t = fv(s, 'Title');
    const pub = fv(s, 'Publisher'), vol = fv(s, 'Volume'), pages = fv(s, 'Pages') && 'P. ' + fv(s, 'Pages'), ed = fv(s, 'Edition') && fv(s, 'Edition') + ' ed.';
    const place = (p) => [[fv(s, 'City'), p].filter(Boolean).join(' : '), y].filter(Boolean).join(', ');
    let title = t, host = '', areas;
    switch (s.type) {
      case 'Book': areas = [ed, vol && 'Vol. ' + vol, place(pub)]; break;
      case 'BookSection': host = fv(s, 'BookTitle'); areas = [ed, place(pub), pages]; break;
      case 'JournalArticle': case 'ArticleInAPeriodical':
        host = fv(s, s.type === 'JournalArticle' ? 'JournalName' : 'PeriodicalTitle');
        areas = [y, [vol && 'Vol. ' + vol, fv(s, 'Issue') && 'no. ' + fv(s, 'Issue')].filter(Boolean).join(', '), pages]; break;
      case 'ConferenceProceedings': host = fv(s, 'ConferenceName'); areas = [place(pub), pages]; break;
      case 'Report': title = [t, fv(s, 'ReportType')].filter(Boolean).join(' : '); areas = [place(pub || fv(s, 'Institution'))]; break;
      case 'InternetSite': case 'DocumentFromInternetSite': title = t + ' [Electronic resource]'; host = fv(s, 'InternetSiteTitle') || fv(s, 'ProductionCompany'); areas = [y]; break;
      case 'Patent': title = [t, [fv(s, 'PatentNumber') && 'Patent ' + fv(s, 'PatentNumber'), fv(s, 'Country')].filter(Boolean).join(' ')].filter(Boolean).join(' : '); areas = [numDate(fv(s, 'Month'), fv(s, 'Day'), y, true)]; break;
      case 'Case': areas = [[fv(s, 'Court'), fv(s, 'AbbreviatedCaseNumber') || fv(s, 'CaseNumber')].filter(Boolean).join(', '), y]; break;
      default: title = t + (fv(s, 'Medium') ? ' [' + fv(s, 'Medium') + ']' : ''); areas = [place(fv(s, 'ProductionCompany') || pub || fv(s, 'Institution'))];
    }
    if (url) areas.push('URL: ' + url + (ay ? ' (accessed: ' + numDate(am, ad, ay, true) + ')' : ''));
    const o = new Out().add(head), body = title + (resp ? ' / ' + resp : '') + (host ? ' // ' + host : '');
    if (body) { if (o.s.length) o.punct('. '); o.add(body); }
    for (const a of areas.filter(Boolean)) { if (o.s.length) o.punct('. – '); o.add(a); }
    return o.punct('.');
  }
  // GOST numbers its whole list in sort order, cited sources included (Name Sort / Title Sort).
  RULES['gost-name'] = { sort: ['name', 'title'], sortAll: true, entry: gostEntry };
  RULES['gost-title'] = { sort: ['title', 'name'], sortAll: true, entry: gostEntry };

  // GB/T 7714-2005: "Surname I" without points (CJK names whole), up to three then ", et al.", a type code after the title.
  const CJK = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/;
  const gbName = p => CJK.test(p.last + given(p)) ? p.last + given(p)
    : [p.last, given(p).replace(/\./g, '').split(/\s+/).filter(Boolean).map(w => w.split('-').map(x => x[0] || '').join('-')).join(' ')].filter(Boolean).join(' ');
  RULES.gb7714 = {
    sort: null,
    names(l) { if (l.corp) return l.corp; const a = l.people.map(gbName); return a.length > 3 ? a.slice(0, 3).join(', ') + ', et al.' : a.join(', '); },
    entry(s) {
      const l = lead(s), au = l ? this.names(l) : '';
      const y = fv(s, 'Year'), m = fv(s, 'Month'), d = fv(s, 'Day'), url = fv(s, 'URL'), [am, ad, ay] = acc(s), t = fv(s, 'Title');
      const pub = fv(s, 'Publisher'), pages = fv(s, 'Pages'), ol = url ? '/OL' : '', code = c => t + '[' + c + ol + ']';
      const yp = (p, withPages) => [[fv(s, 'City'), p].filter(Boolean).join(': '), y].filter(Boolean).join(', ') + (withPages && pages ? ': ' + pages : '');
      const vi = fv(s, 'Volume') + (fv(s, 'Issue') ? '(' + fv(s, 'Issue') + ')' : '');
      let sent;
      switch (s.type) {
        case 'Book': sent = [code('M'), fv(s, 'Edition') && fv(s, 'Edition') + ' ed.', yp(pub)]; break;
        case 'BookSection': { const e = contrib(s, 'Editor'); sent = [code('M') + '//' + [e && this.names(e), fv(s, 'BookTitle')].filter(Boolean).join('. '), yp(pub, true)]; break; }
        case 'JournalArticle': sent = [code('J'), [fv(s, 'JournalName'), y, vi].filter(Boolean).join(', ') + (pages ? ': ' + pages : '')]; break;
        case 'ArticleInAPeriodical': sent = [code('N'), [fv(s, 'PeriodicalTitle'), numDate(m, d, y) + (fv(s, 'Issue') ? '(' + fv(s, 'Issue') + ')' : '')].filter(Boolean).join(', ')]; break;
        case 'ConferenceProceedings': sent = [code('C') + '//' + fv(s, 'ConferenceName'), yp(pub, true)]; break;
        case 'Report': sent = [code('R'), yp(pub || fv(s, 'Institution'))]; break;
        case 'InternetSite': case 'DocumentFromInternetSite': sent = [t + '[EB/OL]', (y ? '(' + numDate(m, d, y) + ')' : '') + (ay ? '[' + numDate(am, ad, ay) + ']' : '')]; break;
        case 'ElectronicSource': sent = [code('EB'), yp(pub || fv(s, 'ProductionCompany'))]; break;
        case 'Patent': sent = [[t, [fv(s, 'Country'), fv(s, 'PatentNumber')].filter(Boolean).join(', ')].filter(Boolean).join(': ') + '[P' + ol + ']', numDate(m, d, y)]; break;
        case 'Case': sent = [code('Z'), [fv(s, 'Court'), fv(s, 'AbbreviatedCaseNumber') || fv(s, 'CaseNumber'), y].filter(Boolean).join(', ')]; break;
        default: sent = [code('Z'), yp(fv(s, 'ProductionCompany') || pub || fv(s, 'Institution'))];
      }
      const accessed = ay && ol && !WEBT.has(s.type) ? '[' + numDate(am, ad, ay) + ']' : ''; // [J/OL] ... : 10-20[2020-05-01]
      if (accessed) sent[sent.length - 1] = (sent[sent.length - 1] || '') + accessed;
      return build([au, ...sent], url);
    },
  };

  // Harvard (Anglia Ruskin): "Surname, I.I., Year." up to four authors joined by "and", more: the first et al.
  const hName = p => p.last && given(p) ? p.last + ', ' + initials(given(p)).replace(/ /g, '') : p.last || given(p);
  const hPages = p => p && pp(p).replace('. ', '.'); // "p.23", "pp.44-68"
  RULES.harvard = {
    sort: ['name', 'year', 'title'], nd: true,
    names(l) { if (l.corp) return l.corp; const a = l.people; return a.length > 4 ? hName(a[0]) + ' et al.' : joinList(a.map(hName), 'and', false, false); },
    cite: l => short(l, 'and', 4, false),
    entry(s, x) {
      const l = lead(s), au = l ? this.names(l) : '', t = fv(s, 'Title'), url = fv(s, 'URL'), [am, ad, ay] = acc(s);
      const where = (p) => [fv(s, 'City'), p].filter(Boolean).join(': ');
      const pub = fv(s, 'Publisher'), vol = fv(s, 'Volume'), pages = hPages(fv(s, 'Pages')), ed = fv(s, 'Edition') && fv(s, 'Edition') + ' ed.';
      const online = url ? (WEBT.has(s.type) ? '[online] ' : '') + 'Available at: <' + url + '>' + (ay ? ' [Accessed ' + dmyFull(am, ad, ay) + ']' : '') : '';
      const vi = [vol, fv(s, 'Issue') && '(' + fv(s, 'Issue') + ')'].filter(Boolean).join(' ');
      let title = I(t), rest;
      switch (s.type) {
        case 'Book': rest = [ed, vol && 'Vol. ' + vol, where(pub)]; break;
        case 'BookSection': {
          const e = contrib(s, 'Editor'), en = e && (e.corp || joinList(e.people.map(normI), 'and', false, false) + (many(e.people.length) ? ', eds. ' : ', ed. '));
          title = t; rest = [fv(s, 'BookTitle') && cat('In: ', en || '', I(fv(s, 'BookTitle'))), [where(pub), pages]]; break;
        }
        case 'JournalArticle': title = t; rest = [[I(fv(s, 'JournalName')), vi, pages]]; break;
        case 'ArticleInAPeriodical': title = t; rest = [[I(fv(s, 'PeriodicalTitle')), [fv(s, 'Month') && fv(s, 'Day'), fv(s, 'Month') && mon(fv(s, 'Month'))].filter(Boolean).join(' '), vi, pages]]; break;
        case 'ConferenceProceedings': title = t; rest = [fv(s, 'ConferenceName') && cat('In: ', I(fv(s, 'ConferenceName'))), [where(pub), pages]]; break;
        case 'Report': rest = [fv(s, 'ReportType'), where(pub || fv(s, 'Institution'))]; break;
        case 'InternetSite': case 'DocumentFromInternetSite': rest = [fv(s, 'InternetSiteTitle') || fv(s, 'ProductionCompany')]; break;
        case 'Patent': rest = [[fv(s, 'Country'), fv(s, 'PatentNumber') && 'Pat. ' + fv(s, 'PatentNumber')].filter(Boolean).join(' ')]; break;
        case 'Case': return build([caseLine(s, fv(s, 'Year')), online]);
        default: rest = [fv(s, 'Medium') && '[' + fv(s, 'Medium') + ']', where(fv(s, 'ProductionCompany') || pub || fv(s, 'Institution'))];
      }
      return build(au ? [[au, x.year], title, ...rest, online] : [[title, x.year], ...rest, online]);
    },
    inCite(name, year, pages) { const o = new Out(); o.seq([name, year, hPages(pages)], ', '); return o.s; },
  };

  // SIST02: authors "Surname, Given" joined by "; ", more than three: the first, et al.; dates as 2019-10-31; no italics.
  RULES.sist02 = {
    sort: null,
    names(l) { if (l.corp) return l.corp; const a = l.people; return a.length > 3 ? inv(a[0]) + ', et al.' : a.map(inv).join('; '); },
    entry(s) {
      const l = lead(s), au = l ? this.names(l) : '', t = fv(s, 'Title'), url = fv(s, 'URL'), [am, ad, ay] = acc(s);
      const y = fv(s, 'Year'), date = numDate(fv(s, 'Month'), fv(s, 'Day'), y), city = fv(s, 'City'), pub = fv(s, 'Publisher');
      const vol = fv(s, 'Volume') && 'vol. ' + fv(s, 'Volume'), iss = fv(s, 'Issue') && 'no. ' + fv(s, 'Issue'), pages = fv(s, 'Pages') && 'p. ' + fv(s, 'Pages');
      const ed = fv(s, 'Edition') && fv(s, 'Edition') + ' ed.', q = t && '"' + t + '"';
      let sent;
      switch (s.type) {
        case 'Book': sent = [t, [ed, vol, city, pub, y]]; break;
        case 'BookSection': { const e = contrib(s, 'Editor'), en = e && this.names(e); sent = [q, fv(s, 'BookTitle'), en && en + ', ed.', [ed, city, pub, y, pages]]; break; }
        case 'JournalArticle': sent = [t, fv(s, 'JournalName'), [y, vol, iss, pages]]; break;
        case 'ArticleInAPeriodical': sent = [t, fv(s, 'PeriodicalTitle'), [date, vol, iss, pages]]; break;
        case 'ConferenceProceedings': sent = [t, fv(s, 'ConferenceName'), [city, pub, y, pages]]; break;
        case 'Report': sent = [t, [fv(s, 'ReportType'), city, pub || fv(s, 'Institution'), y]]; break;
        case 'InternetSite': case 'DocumentFromInternetSite': sent = [q, fv(s, 'InternetSiteTitle') || fv(s, 'ProductionCompany'), date]; break;
        case 'Patent': sent = [t, [fv(s, 'Country'), fv(s, 'PatentNumber') && 'Patent ' + fv(s, 'PatentNumber')].filter(Boolean).join(' '), date]; break;
        case 'Case': sent = [t, [fv(s, 'Court'), fv(s, 'AbbreviatedCaseNumber') || fv(s, 'CaseNumber'), y]]; break;
        default: sent = [t, fv(s, 'Medium') && '[' + fv(s, 'Medium') + ']', [city, fv(s, 'ProductionCompany') || pub || fv(s, 'Institution'), y]];
      }
      return build([au, ...sent, url ? [url, ay && '(accessed ' + numDate(am, ad, ay) + ')'] : '']);
    },
  };

  // ---- formatting ----
  function sortKey(s, f) {
    if (f === 'year') { const y = fv(s, 'Year'); return y || '0'; } // undated first, as APA lists them
    if (f === 'title') return fv(s, 'Title').replace(/^(a|an|the)\s+/i, '');
    const l = lead(s);
    if (!l) return sortKey(s, 'title');
    return l.corp || l.people.map(p => [p.last, p.first, p.middle].join(' ')).join(' ');
  }
  const COLL = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });
  // Sorted copy by the fields' keys, each worked out once per source.
  function sortBy(list, fields) {
    const keyed = list.map(s => ({ s, k: fields.map(f => sortKey(s, f)) }));
    keyed.sort((a, b) => { for (let i = 0; i < fields.length; i++) { const c = COLL.compare(a.k[i], b.k[i]); if (c) return c; } return 0; });
    return keyed.map(x => x.s);
  }
  // Who the work is by, for same-author-same-year letters.
  function authorId(s) {
    const l = lead(s);
    return !l ? 'title:' + fv(s, 'Title') : l.corp ? 'corp:' + l.corp : l.people.map(p => [p.last, p.first, p.middle].join(',')).join(';');
  }

  function format(styleId, sources, cites) {
    const st = STYLES.find(x => x.id === styleId);
    if (!st) throw new Error('Unknown citation style: ' + styleId);
    const R = RULES[st.id];
    const byTag = new Map();
    for (const s of sources || []) if (s && typeof s.tag === 'string' && !byTag.has(s.tag)) byTag.set(s.tag, s);
    const real = [...byTag.values()].filter(s => !s.placeholder);
    cites = (cites || []).map(c => ({ tags: Array.isArray(c && c.tags) ? c.tags.map(String) : [], pages: String((c && c.pages) || '').trim(), hide: String((c && c.hide) || '') }));
    const info = new Map(real.map(s => [s, { year: fv(s, 'Year') || (R.nd ? 'n.d.' : ''), n: 0 }]));

    let order;
    if (st.kind === 'numbered') {
      const cited = new Set();
      for (const c of cites) for (const t of c.tags) { const s = byTag.get(t); if (s && info.has(s)) cited.add(s); }
      const rest = real.filter(s => !cited.has(s));
      order = R.sortAll ? sortBy(real, R.sort) : [...cited, ...(R.sort ? sortBy(rest, R.sort) : rest)];
      order.forEach((s, k) => { info.get(s).n = k + 1; });
    } else {
      order = sortBy(real, R.sort);
      if (st.kind === 'author-date') {
        const groups = new Map();
        for (const s of order) { const k = authorId(s) + '|' + info.get(s).year; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(s); }
        for (const g of groups.values()) if (g.length > 1) g.forEach((s, k) => { const x = info.get(s); x.year += (x.year === 'n.d.' ? '-' : '') + String.fromCharCode(97 + k % 26); });
      }
    }

    const entries = order.map(s => {
      const x = info.get(s), o = R.entry(s, x);
      if (st.kind === 'numbered') o.s.unshift({ t: st.bracket[0] + x.n + st.bracket[1] + ' ' });
      return new Out().addSegs(o.s).s; // re-merge the prefix with the first plain segment
    });

    const citeOut = cites.map(c => {
      const o = new Out();
      if (st.kind !== 'numbered') o.add('(');
      c.tags.forEach((t, k) => {
        const s = byTag.get(t), x = s && info.get(s), pages = k === 0 ? c.pages : '';
        if (st.kind === 'numbered') {
          if (k) o.add(', ');
          o.add(x ? st.bracket[0] + x.n + (pages ? ', ' + pp(pages) : '') + st.bracket[1] : '(' + t + ')');
          return;
        }
        if (k) o.add('; ');
        if (!x) return o.add(t + (pages ? ', ' + pp(pages) : ''));
        const l = lead(s), h = c.hide;
        const name = l ? (h.includes('a') ? '' : R.cite(l, s)) : (h.includes('t') ? [] : titleSegs(s));
        // Never an empty part: what is left when author and year are hidden is the pages, else the title, else the tag.
        const part = new Out().addSegs(R.inCite(name, h.includes('y') ? '' : x.year, pages));
        if (!part.s.length && !h.includes('t')) part.addSegs(titleSegs(s));
        if (!part.s.length) part.add(t);
        o.addSegs(part.s);
      });
      if (st.kind !== 'numbered') o.add(')');
      else if (!o.s.length) o.add('()');
      return o.s;
    });
    return { cites: citeOut, bib: { heading: st.heading, entries } };
  }

  // ---- .docx (Word's bibliography part) ----
  // The Word style of the same family as each style, as Word names it in b:Sources. APA: as in Word-made sample files;
  // the rest: the style file names Word ships in Office16\Bibliography\Style.
  const WORD_STYLES = {
    apa: { selected: '\\APASixthEditionOfficeOnline.xsl', name: 'APA', version: '6' },
    mla: { selected: '\\MLASeventhEditionOfficeOnline.xsl', name: 'MLA', version: '7' },
    chicago: { selected: '\\CHICAGO.XSL', name: 'Chicago', version: '16' },
    turabian: { selected: '\\TURABIAN.XSL', name: 'Turabian', version: '6' },
    ieee: { selected: '\\IEEE2006OfficeOnline.xsl', name: 'IEEE', version: '2006' },
    'iso690-date': { selected: '\\ISO690.XSL', name: 'ISO 690 - First Element and Date', version: '1987' },
    'iso690-num': { selected: '\\ISO690Nmerical.XSL', name: 'ISO 690 - Numerical Reference', version: '1987' },
    'gost-name': { selected: '\\GostName.XSL', name: 'GOST - Name Sort', version: '2003' },
    'gost-title': { selected: '\\GostTitle.XSL', name: 'GOST - Title Sort', version: '2003' },
    gb7714: { selected: '\\GB.XSL', name: 'GB7714', version: '2005' },
    harvard: { selected: '\\HarvardAnglia2008OfficeOnline.xsl', name: 'Harvard - Anglia', version: '2008' },
    sist02: { selected: '\\SIST02.XSL', name: 'SIST02', version: '2003' },
  };
  // A file's SelectedStyle/StyleName as a style id: any edition of a family; null when unknown. Order matters.
  const FAMILIES = [[/^iso\s*690.*num|^iso690n/, 'iso690-num'], [/^iso\s*690/, 'iso690-date'], [/^gost.*title/, 'gost-title'], [/^gost/, 'gost-name'], [/^gb/, 'gb7714'],
    [/^harvard/, 'harvard'], [/^sist\s*02/, 'sist02'], [/^turabian/, 'turabian'], [/^chicago/, 'chicago'], [/^ieee/, 'ieee'], [/^mla/, 'mla'], [/^apa/, 'apa']];
  function styleFromWord(selected, name) {
    const file = (typeof selected === 'string' ? selected : '').split(/[\\/]/).pop().replace(/\.xslt?$/i, '').toLowerCase();
    const nm = (typeof name === 'string' ? name : '').toLowerCase();
    for (const [re, id] of FAMILIES) if (re.test(file) || re.test(nm)) return id;
    return null;
  }
  // Desk field names that Word spells differently.
  const WORD_FIELD = { Country: 'CountryRegion', ReportType: 'ThesisType' };
  const xesc = v => str(v).replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '') // unpaired surrogates: not allowed in XML
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
  const cap = v => str(v).slice(0, 200); // a file's own style names, written back
  const el = (name, inner) => '<b:' + name + '>' + inner + '</b:' + name + '>';
  // The b:Sources document (customXml item) for sources in styleId; word ({selected, name, version}) overrides the style's values.
  function sourcesXml(sources, styleId, word) {
    if (!STYLES.some(x => x.id === styleId)) throw new Error('Unknown citation style: ' + styleId);
    const w = word || WORD_STYLES[styleId], NS = 'http://schemas.openxmlformats.org/officeDocument/2006/bibliography';
    const out = (sources || []).filter(s => s && typeof s.tag === 'string').map(s => {
      let roles = '';
      for (const role of ROLES) {
        const c = contrib(s, role);
        if (!c) continue;
        roles += el(role, c.corp ? el('Corporate', xesc(c.corp)) : el('NameList', c.people.map(p => el('Person', [['Last', p.last], ['First', p.first], ['Middle', p.middle]].filter(x => x[1]).map(([k, v]) => el(k, xesc(v))).join(''))).join('')));
      }
      const fields = FIELDS.map(k => { const v = fv(s, k); return v ? el(WORD_FIELD[k] || k, xesc(v)) : ''; }).join('');
      return el('Source', el('Tag', xesc(s.tag)) + el('SourceType', own(TYPE, s.type) ? s.type : 'Misc') + (s.placeholder ? '' : (roles ? el('Author', roles) : '') + fields)); // a placeholder: a tag, as Word's
    });
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<b:Sources xmlns:b="' + NS + '" xmlns="' + NS + '" SelectedStyle="' + xesc(cap(w.selected)) + '" StyleName="' + xesc(cap(w.name)) + '" Version="' + xesc(cap(w.version)) + '">' + out.join('') + '</b:Sources>';
  }

  const api = { MAX_SOURCES, MAX_FIELD, TAG_RE, STYLES, SOURCE_TYPES, WORD_STYLES, WORD_FIELD, FIELDS, ROLES, cleanSource, makeTag, format, styleFromWord, sourcesXml };
  if (typeof module !== 'undefined') module.exports = api; else root.Cite = api;
})(this);
