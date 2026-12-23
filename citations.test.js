// Run: node citations.test.js
const assert = require('assert');
const C = require('./citations.js');

const j = s => s.map(x => x.i ? '*' + x.t + '*' : x.t).join('');
const P = (last, first = '', middle = '') => ({ last, first, middle });
let n = 0;
const src = (type, people, fields, extra = {}) => ({ tag: 'T' + (n++), type, roles: people ? { Author: Array.isArray(people) ? { people } : { corporate: people } } : {}, fields, ...extra });
// One source, one cite (optionally with pages): returns [cite, entry].
function one(style, s, cite = {}) {
  const r = C.format(style, [s], [{ tags: [s.tag], ...cite }]);
  return [j(r.cites[0]), j(r.bib.entries[0])];
}

// ---- styles list ----
assert.deepStrictEqual(C.STYLES.map(s => s.id), ['apa', 'mla', 'chicago', 'turabian', 'ieee', 'iso690-date', 'iso690-num', 'gost-name', 'gost-title', 'gb7714', 'harvard', 'sist02']);
assert.deepStrictEqual(C.STYLES.filter(s => s.ready).map(s => s.id), ['apa', 'mla', 'chicago', 'ieee']);
const byId = Object.fromEntries(C.STYLES.map(s => [s.id, s]));
assert.strictEqual(byId['iso690-date'].name, 'ISO 690 – First Element and Date');
assert.strictEqual(byId['iso690-num'].bracket, '()');
assert.strictEqual(byId.ieee.bracket, '[]');
assert.strictEqual(byId.mla.kind, 'author-page');
assert.deepStrictEqual(['apa', 'harvard', 'mla', 'chicago', 'ieee'].map(id => byId[id].heading), ['References', 'References', 'Works Cited', 'Bibliography', 'Bibliography']);
assert.throws(() => C.format('turabian', [], []), /not available/);
assert.throws(() => C.format('nope', [], []), /Unknown citation style/);
assert.strictEqual(C.SOURCE_TYPES.length, 17);
assert.strictEqual(C.MAX_SOURCES, 2000);
assert.strictEqual(C.MAX_FIELD, 2000);

// ---- the pinned book ----
const walker = { tag: 'Wal17', type: 'Book', roles: { Author: { people: [P('Walker', 'Matthew')] } }, fields: { Title: 'Why We Sleep', Year: '2017', City: 'New York', Publisher: 'Scribner' } };
assert.deepStrictEqual(one('apa', walker), ['(Walker, 2017)', 'Walker, M. (2017). *Why We Sleep*. Scribner.']);
assert.strictEqual(one('apa', walker, { pages: '23' })[0], '(Walker, 2017, p. 23)');
assert.deepStrictEqual(one('mla', walker), ['(Walker)', 'Walker, Matthew. *Why We Sleep*. Scribner, 2017.']);
assert.strictEqual(one('mla', walker, { pages: '23' })[0], '(Walker 23)');
assert.deepStrictEqual(one('chicago', walker), ['(Walker 2017)', 'Walker, Matthew. 2017. *Why We Sleep*. New York: Scribner.']);
assert.strictEqual(one('chicago', walker, { pages: '23' })[0], '(Walker 2017, 23)');
assert.deepStrictEqual(one('ieee', walker), ['[1]', '[1] M. Walker, *Why We Sleep*. New York: Scribner, 2017.']);
assert.strictEqual(one('ieee', walker, { pages: '23' })[0], '[1, p. 23]');
assert.strictEqual(one('apa', walker, { pages: '23-25' })[0], '(Walker, 2017, pp. 23-25)');

// ---- published guide examples ----
// APA 7: https://apastyle.apa.org/style-grammar-guidelines/references/examples/journal-article-references
const grady = src('JournalArticle', [P('Grady', 'J.', 'S.'), P('Her', 'M.'), P('Moreno', 'G.'), P('Perez', 'C.'), P('Yelinek', 'J.')], { Title: 'Emotions in storybooks: A comparison of storybooks that represent ethnic and racial groups in the United States', JournalName: 'Psychology of Popular Media Culture', Year: '2019', Volume: '8', Issue: '3', Pages: '207–217', URL: 'https://doi.org/10.1037/ppm0000185' });
assert.deepStrictEqual(one('apa', grady), ['(Grady et al., 2019)', 'Grady, J. S., Her, M., Moreno, G., Perez, C., & Yelinek, J. (2019). Emotions in storybooks: A comparison of storybooks that represent ethnic and racial groups in the United States. *Psychology of Popular Media Culture, 8*(3), 207–217. https://doi.org/10.1037/ppm0000185']);
// APA 7: https://apastyle.apa.org/style-grammar-guidelines/references/examples/webpage-website-references
const bologna = src('InternetSite', [P('Bologna', 'C.')], { Title: 'Why some people with anxiety love watching horror movies', InternetSiteTitle: 'HuffPost', Year: '2019', Month: 'October', Day: '31', URL: 'https://www.huffpost.com/entry/anxiety-love-watching-horror-movies_l_5d277587e4b02a5a5d57b59e' });
assert.deepStrictEqual(one('apa', bologna), ['(Bologna, 2019)', 'Bologna, C. (2019, October 31). *Why some people with anxiety love watching horror movies*. HuffPost. https://www.huffpost.com/entry/anxiety-love-watching-horror-movies_l_5d277587e4b02a5a5d57b59e']);

// MLA 9: https://style.mla.org/works-cited/works-cited-a-quick-guide/ (journal article)
const goldman = src('JournalArticle', [P('Goldman', 'Anne')], { Title: 'Questions of Transport: Reading Primo Levi Reading Dante', JournalName: 'The Georgia Review', Volume: '64', Issue: '1', Year: '2010', Pages: '69-88' });
assert.deepStrictEqual(one('mla', goldman, { pages: '69' }), ['(Goldman 69)', 'Goldman, Anne. “Questions of Transport: Reading Primo Levi Reading Dante.” *The Georgia Review*, vol. 64, no. 1, 2010, pp. 69-88.']);
// MLA 9 via Purdue OWL "MLA Works Cited: Electronic Sources" (web page, no date, access date; MLA omits http(s)://)
const lundman = src('InternetSite', [P('Lundman', 'Susan')], { Title: 'How to Make Vegetarian Chili', InternetSiteTitle: 'eHow', URL: 'https://www.ehow.com/how_10727_make-vegetarian-chili.html', YearAccessed: '2015', MonthAccessed: 'July', DayAccessed: '6' });
assert.deepStrictEqual(one('mla', lundman), ['(Lundman)', 'Lundman, Susan. “How to Make Vegetarian Chili.” *eHow*, www.ehow.com/how_10727_make-vegetarian-chili.html. Accessed 6 July 2015.']);

// Chicago 17 author-date: https://www.chicagomanualofstyle.org/tools_citationguide/citation-guide-2.html
const keng = src('JournalArticle', [P('Keng', 'Shao-Hsun'), P('Lin', 'Chun-Hung'), P('Orazem', 'Peter', 'F.')], { Title: 'Expanding College Access in Taiwan, 1978–2014: Effects on Graduate Quality and Income Inequality', JournalName: 'Journal of Human Capital', Year: '2017', Volume: '11', Issue: '1', Month: 'Spring', Pages: '1–34', URL: 'https://doi.org/10.1086/690235' });
assert.deepStrictEqual(one('chicago', keng, { pages: '9–10' }), ['(Keng, Lin, and Orazem 2017, 9–10)', 'Keng, Shao-Hsun, Chun-Hung Lin, and Peter F. Orazem. 2017. “Expanding College Access in Taiwan, 1978–2014: Effects on Graduate Quality and Income Inequality.” *Journal of Human Capital* 11, no. 1 (Spring): 1–34. https://doi.org/10.1086/690235.']);
// same page (website content, corporate author)
const google = src('InternetSite', 'Google', { Title: 'Privacy Policy', InternetSiteTitle: 'Privacy & Terms', Year: '2017', Month: 'April', Day: '17', URL: 'https://www.google.com/policies/privacy/' });
assert.deepStrictEqual(one('chicago', google), ['(Google 2017)', 'Google. 2017. “Privacy Policy.” Privacy & Terms. Last modified April 17, 2017. https://www.google.com/policies/privacy/.']);

// IEEE Reference Guide (journal, periodicals section): https://journals.ieeeauthorcenter.ieee.org/wp-content/uploads/sites/7/IEEE_Reference_Guide.pdf
const liu = src('JournalArticle', [P('Liu', 'G.'), P('Lee', 'K.', 'Y.'), P('Jordan', 'H.', 'F.')], { Title: 'TDM and TWDM de Bruijn networks and shufflenets for optical communications', JournalName: 'IEEE Trans. Comp.', Volume: '46', Pages: '695–701', Month: 'June', Year: '1997' });
assert.deepStrictEqual(one('ieee', liu), ['[1]', '[1] G. Liu, K. Y. Lee, and H. F. Jordan, “TDM and TWDM de Bruijn networks and shufflenets for optical communications,” *IEEE Trans. Comp.*, vol. 46, pp. 695–701, June 1997.']);
// IEEE Reference Guide webpage, as quoted by https://libguides.murdoch.edu.au/IEEE/internet
const zito = src('InternetSite', [P('Zito', 'K.')], { Title: 'Sega to Stop Production of Dreamcast', InternetSiteTitle: 'SFGATE.com', YearAccessed: '2004', MonthAccessed: 'September', DayAccessed: '12', URL: 'https://www.sfgate.com/business/article/Sega-to-Stop-Production-Of-Dreamcast-2957226.php' });
assert.deepStrictEqual(one('ieee', zito), ['[1]', '[1] K. Zito. “Sega to Stop Production of Dreamcast.” SFGATE.com. Accessed: Sept. 12, 2004. [Online]. Available: https://www.sfgate.com/business/article/Sega-to-Stop-Production-Of-Dreamcast-2957226.php']);

// ---- et al. rules ----
const many = k => src('Book', Array.from({ length: k }, (_, i) => P('Last' + (i + 1), 'First')), { Title: 'Big', Year: '2020', Publisher: 'Pub' });
assert.strictEqual(one('apa', many(2))[0], '(Last1 & Last2, 2020)');
assert.strictEqual(one('apa', many(2))[1], 'Last1, F., & Last2, F. (2020). *Big*. Pub.');
assert.strictEqual(one('apa', many(3))[0], '(Last1 et al., 2020)');
assert.strictEqual(one('mla', many(2))[0], '(Last1 and Last2)');
assert.strictEqual(one('mla', many(2))[1], 'Last1, First, and First Last2. *Big*. Pub, 2020.');
assert.strictEqual(one('mla', many(3))[0], '(Last1 et al.)');
assert.strictEqual(one('mla', many(3))[1], 'Last1, First, et al. *Big*. Pub, 2020.');
assert.strictEqual(one('chicago', many(3))[0], '(Last1, Last2, and Last3 2020)');
assert.strictEqual(one('chicago', many(4))[0], '(Last1 et al. 2020)');
assert.strictEqual(one('chicago', many(4))[1], 'Last1, First, First Last2, First Last3, and First Last4. 2020. *Big*. Pub.');
assert.strictEqual(one('chicago', many(11))[1], 'Last1, First, First Last2, First Last3, First Last4, First Last5, First Last6, First Last7, et al. 2020. *Big*. Pub.');
assert.strictEqual(one('ieee', many(6))[1], '[1] F. Last1, F. Last2, F. Last3, F. Last4, F. Last5, and F. Last6, *Big*. Pub, 2020.');
assert.strictEqual(one('ieee', many(7))[1], '[1] F. Last1 et al., *Big*. Pub, 2020.');
assert.strictEqual(one('apa', many(21))[1].split(' (2020)')[0], Array.from({ length: 19 }, (_, i) => 'Last' + (i + 1) + ', F.').join(', ') + ', . . . Last21, F.');

// ---- corporate, no author, no year, "Title?" ----
const who = src('Report', 'World Health Organization', { Title: 'World report on ageing', Year: '2015', Publisher: 'WHO' });
assert.deepStrictEqual(one('apa', who), ['(World Health Organization, 2015)', 'World Health Organization. (2015). *World report on ageing*. WHO.']);
assert.strictEqual(one('mla', who)[0], '(World Health Organization)');
const anon = src('Book', null, { Title: 'Merriam-Webster’s collegiate dictionary', Year: '2005', Publisher: 'Merriam-Webster' });
assert.deepStrictEqual(one('apa', anon), ['(*Merriam-Webster’s collegiate dictionary*, 2005)', '*Merriam-Webster’s collegiate dictionary*. (2005). Merriam-Webster.']);
assert.deepStrictEqual(one('mla', anon), ['(*Merriam-Webster’s collegiate dictionary*)', '*Merriam-Webster’s collegiate dictionary*. Merriam-Webster, 2005.']);
assert.deepStrictEqual(one('chicago', anon), ['(*Merriam-Webster’s collegiate dictionary* 2005)', '*Merriam-Webster’s collegiate dictionary*. 2005. Merriam-Webster.']);
assert.strictEqual(one('ieee', anon)[1], '[1] *Merriam-Webster’s collegiate dictionary*. Merriam-Webster, 2005.');
const anonArt = src('JournalArticle', null, { Title: 'Quiet rooms', JournalName: 'Sleep', Year: '2001' });
assert.strictEqual(one('apa', anonArt)[0], '(“Quiet rooms,” 2001)');
const noYear = src('Book', [P('Walker', 'Matthew')], { Title: 'Dreams', Publisher: 'Scribner' });
assert.deepStrictEqual(one('apa', noYear), ['(Walker, n.d.)', 'Walker, M. (n.d.). *Dreams*. Scribner.']);
assert.deepStrictEqual(one('chicago', noYear), ['(Walker n.d.)', 'Walker, Matthew. n.d. *Dreams*. Scribner.']);
assert.strictEqual(one('mla', noYear)[1], 'Walker, Matthew. *Dreams*. Scribner.');
const q = src('Book', [P('Walker', 'Matthew')], { Title: 'Why Sleep?', Year: '2017', Publisher: 'Scribner' });
assert.strictEqual(one('apa', q)[1], 'Walker, M. (2017). *Why Sleep?* Scribner.');
assert.strictEqual(one('mla', q)[1], 'Walker, Matthew. *Why Sleep?* Scribner, 2017.');
assert.strictEqual(one('chicago', q)[1], 'Walker, Matthew. 2017. *Why Sleep?* Scribner.');
const qa = src('JournalArticle', [P('Walker', 'Matthew')], { Title: 'Why Sleep?', JournalName: 'Sleep', Year: '2017' });
assert.strictEqual(one('mla', qa)[1], 'Walker, Matthew. “Why Sleep?” *Sleep*, 2017.');
assert.strictEqual(one('ieee', qa)[1], '[1] M. Walker, “Why Sleep?” *Sleep*, 2017.');
for (const st of ['apa', 'mla', 'chicago', 'ieee']) for (const s of [q, qa]) assert.ok(!/[?!][.,]/.test(one(st, s)[1]), st + ': ' + one(st, s)[1]);

// ---- same author same year (Review Focus 5) ----
const wA = src('Book', [P('Walker', 'Matthew')], { Title: 'Zebra nights', Year: '2017', Publisher: 'X' });
const wB = src('Book', [P('Walker', 'Matthew')], { Title: 'Alpha mornings', Year: '2017', Publisher: 'X' });
const smith = src('Book', [P('Smith', 'Ann')], { Title: 'Other', Year: '2020', Publisher: 'X' });
let r = C.format('apa', [wA, wB, smith], [{ tags: [wA.tag] }, { tags: [wB.tag] }]);
assert.deepStrictEqual(r.cites.map(j), ['(Walker, 2017b)', '(Walker, 2017a)']); // letters follow bibliography (title) order
assert.deepStrictEqual(r.bib.entries.map(j), ['Smith, A. (2020). *Other*. X.', 'Walker, M. (2017a). *Alpha mornings*. X.', 'Walker, M. (2017b). *Zebra nights*. X.']);
r = C.format('chicago', [wA, wB], [{ tags: [wA.tag] }]);
assert.deepStrictEqual(r.cites.map(j), ['(Walker 2017b)']);
r = C.format('mla', [wA, wB], [{ tags: [wA.tag] }]);
assert.deepStrictEqual(r.cites.map(j), ['(Walker)']);

// ---- numbered order, hide, multi-tag, unknown, placeholder ----
const A = src('Book', [P('Adams', 'Ann')], { Title: 'A', Year: '2001', Publisher: 'P' });
const B = src('Book', [P('Brown', 'Bob')], { Title: 'B', Year: '2002', Publisher: 'P' });
const Cc = src('Book', [P('Cole', 'Cy')], { Title: 'C', Year: '2003', Publisher: 'P' });
r = C.format('ieee', [A, Cc, B], [{ tags: [B.tag] }, { tags: [A.tag] }, { tags: [B.tag] }]);
assert.deepStrictEqual(r.cites.map(j), ['[1]', '[2]', '[1]']);
assert.deepStrictEqual(r.bib.entries.map(e => j(e).slice(0, 10)), ['[1] B. Bro', '[2] A. Ada', '[3] C. Col']);
assert.strictEqual(r.bib.heading, 'Bibliography');
assert.strictEqual(one('apa', walker, { hide: 'a' })[0], '(2017)');
assert.strictEqual(one('apa', walker, { hide: 'y' })[0], '(Walker)');
assert.strictEqual(one('apa', anon, { hide: 't' })[0], '(2005)');
assert.strictEqual(j(C.format('apa', [walker, smith], [{ tags: ['Wal17', smith.tag] }]).cites[0]), '(Walker, 2017; Smith, 2020)');
assert.strictEqual(j(C.format('ieee', [walker, smith], [{ tags: ['Wal17', smith.tag] }]).cites[0]), '[1], [2]');
const ph = { tag: 'Placeholder1', type: 'Book', placeholder: true, roles: {}, fields: {} };
for (const st of ['apa', 'mla', 'chicago', 'ieee']) {
  r = C.format(st, [ph, walker], [{ tags: ['Nope1'] }, { tags: ['Placeholder1'] }]);
  assert.deepStrictEqual(r.cites.map(j), ['(Nope1)', '(Placeholder1)'], st);
  assert.strictEqual(r.bib.entries.length, 1, st); // placeholder left out, uncited walker listed
}
assert.strictEqual(C.format('mla', [], []).bib.heading, 'Works Cited');
// Never an empty part: author and year hidden leaves the pages, else the title, else the tag; a missing source keeps its pages.
const cite1 = (st, srcs, c) => j(C.format(st, srcs, [c]).cites[0]);
assert.strictEqual(cite1('apa', [walker], { tags: ['Wal17'], hide: 'ay', pages: '23' }), '(p. 23)');
assert.strictEqual(cite1('apa', [walker], { tags: ['Wal17'], hide: 'ay' }), '(*Why We Sleep*)');
assert.strictEqual(cite1('apa', [walker], { tags: ['Wal17'], hide: 'ayt' }), '(Wal17)');
assert.strictEqual(cite1('apa', [walker], { tags: ['Nope1', 'Wal17'], hide: 'ay', pages: '23' }), '(Nope1, p. 23; *Why We Sleep*)');
assert.strictEqual(cite1('mla', [walker], { tags: ['Wal17'], hide: 'a' }), '(*Why We Sleep*)');
assert.strictEqual(cite1('chicago', [walker], { tags: ['Wal17'], hide: 'ay', pages: '5' }), '(5)');
for (const st of ['apa', 'mla', 'chicago']) assert.ok(!/\(\)|; \)|\(; |; ;/.test(cite1(st, [walker, smith], { tags: ['Wal17', smith.tag, 'Nope1'], hide: 'ayt' })), st);
assert.strictEqual(C.format('apa', [], []).bib.heading, 'References');

// ---- every type, every stage-1 style ----
const allFields = { Title: 'Title Of Work', Year: '2019', Month: 'March', Day: '4', City: 'Boston', Publisher: 'Pub', JournalName: 'Journal', PeriodicalTitle: 'Periodical', BookTitle: 'Book Title', Volume: '3', Issue: '2', Pages: '10-20', Edition: '2nd', URL: 'https://example.org/x', YearAccessed: '2020', MonthAccessed: 'May', DayAccessed: '1', Medium: 'DVD', Institution: 'Inst', ConferenceName: 'Conf', ReportType: 'Tech. Rep.', InternetSiteTitle: 'Site', ProductionCompany: 'Studio', Country: 'US', PatentNumber: '1234567', CaseNumber: '347 U.S. 483', Court: 'Supreme Court', AbbreviatedCaseNumber: '347 U.S. 483', Comments: 'c' };
for (const t of C.SOURCE_TYPES) {
  assert.ok(t.label && t.fields.includes('Title') && Array.isArray(t.roles), t.id);
  const roles = Object.fromEntries(t.roles.map(role => [role, { people: [P(role + 'son', 'Pat')] }]));
  const s = { tag: 'X1', type: t.id, roles, fields: Object.fromEntries(t.fields.map(f => [f, allFields[f]])) };
  for (const st of ['apa', 'mla', 'chicago', 'ieee']) {
    const [c, e] = one(st, s);
    assert.ok(e.includes('Title Of Work'), st + ' ' + t.id + ': ' + e);
    assert.ok(c.length > 2, st + ' ' + t.id);
    assert.ok(!/\.\.|,,|  |[?!][.,]/.test(e.replace('. . .', '')), st + ' ' + t.id + ': ' + e);
    if (t.id === 'Patent') assert.ok(e.includes('1234567'), e);
    if (t.id === 'Case') assert.ok(e.includes('Supreme Court'), e);
    if (t.id === 'Film') assert.ok(e.includes('Directorson'), e);
  }
}

// ---- cleanSource ----
const raw = { tag: 'Wal17', type: 'Book', extra: 1, '<img src=x>': 'bad', roles: { Author: { people: [{ last: 'Wal\x01ker', first: 'M', middle: 5, '<b>': 'x' }] }, Bogus: { corporate: 'X' }, Editor: { corporate: 'Ed\x0Bitors' } }, fields: { Title: '<b>Bold</b>', '<script>': 'x', Year: 2017, Pages: 'x'.repeat(2500), __proto__: { City: 'evil' } } };
const cs = C.cleanSource(raw);
assert.deepStrictEqual(Object.keys(cs).sort(), ['fields', 'roles', 'tag', 'type']);
assert.deepStrictEqual(Object.keys(cs.fields).sort(), ['Pages', 'Title']);
assert.strictEqual(cs.fields.Title, '<b>Bold</b>');
assert.strictEqual(cs.fields.Pages.length, 2000);
assert.deepStrictEqual(cs.roles.Author.people, [{ last: 'Walker', first: 'M', middle: '' }]);
assert.deepStrictEqual(cs.roles.Editor, { corporate: 'Ed\nitors' });
assert.ok(!('Bogus' in cs.roles));
assert.strictEqual(C.cleanSource({ ...raw, tag: 'a b' }), null);
assert.strictEqual(C.cleanSource({ ...raw, tag: 'x'.repeat(41) }), null);
assert.strictEqual(C.cleanSource(null), null);
assert.strictEqual(C.cleanSource('Wal17'), null);
assert.strictEqual(C.cleanSource({ tag: 'T1', type: 'Spaceship' }).type, 'Misc');
assert.strictEqual(C.cleanSource({ tag: 'T1', type: 'Book', placeholder: true }).placeholder, true);
assert.ok(!('placeholder' in C.cleanSource({ tag: 'T1', type: 'Book', placeholder: 'yes' })));
assert.ok(j(C.format('apa', [cs], []).bib.entries[0]).includes('*<b>Bold</b>*'));

// ---- makeTag ----
assert.strictEqual(C.makeTag(walker, new Set()), 'Wal17');
assert.strictEqual(C.makeTag(walker, new Set(['Wal17'])), 'Wal17a');
assert.strictEqual(C.makeTag(walker, new Set(['Wal17', 'Wal17a'])), 'Wal17b');
assert.strictEqual(C.makeTag(who, new Set()), 'Wor15');
assert.strictEqual(C.makeTag(anon, new Set()), 'Mer05');
assert.strictEqual(C.makeTag(src('Book', [P('Müller', 'A')], { Year: 'n.d.' }), new Set()), 'Mll');
assert.strictEqual(C.makeTag(src('Book', [P('王', 'A')], {}), new Set()), 'Src');
for (const t of ['Wal17', 'Mll', 'Src']) assert.ok(/^[A-Za-z0-9_.-]{1,40}$/.test(t));

// ---- hostile type names and people (fix a) ----
for (const type of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
  const s = JSON.parse(JSON.stringify({ tag: 'H1', type, roles: { Author: { people: [P('Hay', 'H')] } }, fields: { Title: 'Hostile', Year: '2001' } }));
  for (const st of ['apa', 'mla', 'chicago', 'ieee']) assert.ok(j(C.format(st, [s], [{ tags: ['H1'] }]).bib.entries[0]).includes('Hostile'), st + ' ' + type);
}
const oddPeople = { tag: 'O1', type: 'Book', roles: { Author: { people: [null, 5, 'x', P('Real', 'R')] } }, fields: { Title: 'Odd', Year: '2001' } };
for (const st of ['apa', 'mla', 'chicago', 'ieee']) assert.ok(j(C.format(st, [oddPeople], [{ tags: ['O1'] }]).bib.entries[0]).includes('Real'), st);

// ---- Chicago journal month (fix c), APA dated types (fix d) ----
const chiJ = src('JournalArticle', [P('Ng', 'Al')], { Title: 'T', JournalName: 'J', Year: '2001', Volume: '3', Issue: '1', Month: '3', Day: '9', Pages: '1-2' });
assert.strictEqual(one('chicago', chiJ)[1], 'Ng, Al. 2001. “T.” *J* 3, no. 1 (March): 1-2.');
const md = { Title: 'T', Year: '2019', Month: 'March', Day: '4', Publisher: 'Pub' };
assert.strictEqual(one('apa', src('Book', [P('Ng', 'Al')], md))[1], 'Ng, A. (2019). *T*. Pub.');
assert.strictEqual(one('apa', src('Misc', [P('Ng', 'Al')], md))[1].slice(0, 15), 'Ng, A. (2019). ');
for (const type of ['ArticleInAPeriodical', 'InternetSite', 'DocumentFromInternetSite', 'ElectronicSource', 'Report']) assert.ok(one('apa', src(type, [P('Ng', 'Al')], md))[1].startsWith('Ng, A. (2019, March 4). '), type);

// ---- speed (fix b): 2,000 sources x 2,000 citations ----
const bigS = Array.from({ length: 2000 }, (_, i) => src(['Book', 'JournalArticle', 'Report'][i % 3], [P('Name' + (i % 700), 'F'), P('Other' + i, 'G')], { Title: 'Title ' + i, Year: String(1900 + (i % 120)), Publisher: 'P', JournalName: 'J' }));
const bigC = Array.from({ length: 2000 }, (_, i) => ({ tags: [bigS[(i * 7) % 2000].tag, bigS[(i * 13) % 2000].tag] }));
for (const st of ['apa', 'mla', 'chicago', 'ieee']) {
  const t0 = Date.now(); r = C.format(st, bigS, bigC); const ms = Date.now() - t0;
  assert.strictEqual(r.bib.entries.length, 2000);
  assert.ok(ms < 400, st + ' took ' + ms + ' ms'); // generous: about 35 ms on a dev machine
}

// ---- .docx sources part ----
const ws = C.WORD_STYLES;
assert.deepStrictEqual(Object.keys(ws).sort(), C.STYLES.map(s => s.id).sort());
for (const id of Object.keys(ws)) {
  assert.ok(ws[id].selected.startsWith('\\') && /\.xsl$/i.test(ws[id].selected) && ws[id].name, id);
  assert.strictEqual(C.styleFromWord(ws[id].selected, ws[id].name), id, id);
}
assert.strictEqual(C.styleFromWord('\\APASixthEditionOfficeOnline.xsl', 'APA'), 'apa');
assert.strictEqual(C.styleFromWord('\\APA.XSL', 'APA'), 'apa');
assert.strictEqual(C.styleFromWord('\\APASeventhEdition.xsl', 'APA'), 'apa');
assert.strictEqual(C.styleFromWord('', 'APA Seventh Edition'), 'apa');
assert.strictEqual(C.styleFromWord('\\MLASeventhEditionOfficeOnline.xsl', 'MLA'), 'mla');
assert.strictEqual(C.styleFromWord('\\MLA.XSL', 'MLA'), 'mla');
assert.strictEqual(C.styleFromWord('\\CHICAGO.XSL', 'Chicago'), 'chicago');
assert.strictEqual(C.styleFromWord('\\TURABIAN.XSL', 'Turabian'), 'turabian');
assert.strictEqual(C.styleFromWord('\\MyHouseStyle.xsl', 'House'), null);
assert.strictEqual(C.styleFromWord('', ''), null);
assert.strictEqual(C.styleFromWord('\\Japanese.xsl', 'Japanese'), null); // anchored: not "apa" inside a word
assert.strictEqual(C.styleFromWord(null, undefined), null);

const evil = '<img src=x onerror=1>&"\']]>\x01\x0Bz';
const full = { tag: 'Ev1', type: 'Report', roles: { Author: { people: [P(evil, 'A', 'B'), P('Two', 'C')] }, Editor: { corporate: 'Ed & Co' }, Translator: { people: [P('Tr')] } }, fields: Object.fromEntries(C.SOURCE_TYPES.find(t => t.id === 'Report').fields.map(f => [f, f === 'Title' ? evil : f + ' v'])) };
const xml = C.sourcesXml([full, ph, C.cleanSource({ tag: 'Cty1', type: 'Patent', fields: { Country: 'NO', Title: 'P' } })], 'mla');
assert.ok(xml.startsWith('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<b:Sources '), xml.slice(0, 80));
assert.ok(xml.includes('xmlns:b="http://schemas.openxmlformats.org/officeDocument/2006/bibliography"'));
assert.ok(xml.includes('SelectedStyle="\\MLASeventhEditionOfficeOnline.xsl" StyleName="MLA" Version="7"'));
assert.ok(!/[\x00-\x08\x0B\x0C\x0E-\x1F]/.test(xml));
assert.ok(!xml.includes('<img') && !xml.includes(']]>') && !xml.includes('"\'') && xml.includes('&lt;img src=x onerror=1&gt;&amp;&quot;&apos;]]&gt;\nz'));
assert.ok(xml.includes('<b:Source><b:Tag>Ev1</b:Tag><b:SourceType>Report</b:SourceType>'));
assert.ok(xml.includes('<b:Author><b:Author><b:NameList><b:Person><b:Last>&lt;img'));
assert.ok(xml.includes('<b:Editor><b:Corporate>Ed &amp; Co</b:Corporate></b:Editor>'));
assert.ok(xml.includes('<b:ThesisType>ReportType v</b:ThesisType>') && xml.includes('<b:CountryRegion>NO</b:CountryRegion>'));
assert.ok(xml.includes('<b:Source><b:Tag>Placeholder1</b:Tag><b:SourceType>Book</b:SourceType></b:Source>'));
// Every field and role comes back from the XML (a minimal reader: Word element names, unescaped).
const unx = t => t.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const ev1 = xml.match(/<b:Source><b:Tag>Ev1<\/b:Tag>[\s\S]*?<\/b:Source>/)[0];
for (const [k, v] of Object.entries(C.cleanSource(full).fields)) { const w = C.WORD_FIELD[k] || k; assert.strictEqual(unx((ev1.match(new RegExp('<b:' + w + '>([^<]*)</b:' + w + '>')) || [])[1] || ''), v, k); }
assert.deepStrictEqual([...ev1.matchAll(/<b:Last>([^<]*)<\/b:Last>/g)].map(m => unx(m[1])), [C.cleanSource(full).roles.Author.people[0].last, 'Two', 'Tr']);
assert.ok(ev1.includes('<b:Middle>B</b:Middle>') && ev1.includes('<b:Translator><b:NameList>'));
// The roles every type uses are all written.
for (const role of ['Author', 'Editor', 'Translator', 'Performer', 'Director', 'Interviewee', 'Interviewer', 'Inventor', 'Artist', 'Composer', 'Conductor', 'Writer', 'Counsel'])
  assert.ok(C.sourcesXml([{ tag: 'R1', type: 'Misc', roles: { [role]: { people: [P('L')] } }, fields: {} }], 'apa').includes('<b:Author><b:' + role + '><b:NameList><b:Person><b:Last>L</b:Last>'), role);
// An unknown style keeps the file's own values; a style not in the list throws.
assert.ok(C.sourcesXml([], 'apa', { selected: '\\House.xsl', name: 'H&H', version: '' }).includes('SelectedStyle="\\House.xsl" StyleName="H&amp;H" Version=""'));
assert.throws(() => C.sourcesXml([], 'nope'), /Unknown citation style/);
assert.ok(C.sourcesXml([], 'apa', { selected: 'x'.repeat(300), name: 'n'.repeat(300), version: 'v'.repeat(300) }).includes('SelectedStyle="' + 'x'.repeat(200) + '" StyleName="' + 'n'.repeat(200) + '" Version="' + 'v'.repeat(200) + '"'));

console.log('citations tests passed');
