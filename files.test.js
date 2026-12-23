// Run: node files.test.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const F = require('./files.js');

const dir = path.resolve(fs.mkdtempSync(os.tmpdir() + '/desk-files-'));
const p = name => path.join(dir, name);
const tmpLeft = () => fs.readdirSync(dir).filter(n => n.includes('.desk-tmp-'));

(async () => {
  // linkable
  assert.strictEqual(F.linkable('grid', 'Q1 plan v2 — ü.grid.json').ext, 'grid.json');
  assert.strictEqual(F.linkable('grid', 'a.json'), null);
  assert.strictEqual(F.linkable('write', 'A.DOCX').ext, 'docx');
  assert.strictEqual(F.linkable('show', 'x.show.json').ext, 'show.json');
  assert.strictEqual(F.linkable('write', 'a.txt'), null);
  assert.strictEqual(F.linkable('grid', 'b.XLSM').ext, 'xlsm');
  assert.strictEqual(F.linkable('show', 'a.grid.json'), null);
  assert.strictEqual(F.linkable('home', 'a.docx'), null);

  // appForPath: the app a dropped or "Open with" file opens in
  assert.strictEqual(F.appForPath('C:\\d\\a.docx'), 'write');
  assert.strictEqual(F.appForPath('B.XLSX'), 'grid');
  assert.strictEqual(F.appForPath('x.grid.json'), 'grid');
  assert.strictEqual(F.appForPath('x.show.json'), 'show');
  assert.strictEqual(F.appForPath('x.pptx'), 'show');
  assert.strictEqual(F.appForPath('x.csv'), 'grid');
  assert.strictEqual(F.appForPath('x.json'), null);
  assert.strictEqual(F.appForPath('x.write.json'), null);
  assert.strictEqual(F.appForPath('x.png'), null);
  assert.strictEqual(F.appForPath('.docx'), null);
  assert.strictEqual(F.appForPath('noext'), null);

  // writeAtomic
  await F.writeAtomic(p('w.docx'), Buffer.from('hello'));
  assert.strictEqual(fs.readFileSync(p('w.docx'), 'utf8'), 'hello');
  await F.writeAtomic(p('w.docx'), Buffer.from('again'));
  assert.strictEqual(fs.readFileSync(p('w.docx'), 'utf8'), 'again');
  assert.deepStrictEqual(tmpLeft(), []);
  // read-only target: rejects, original intact, no temp file (Review Focus 3)
  fs.writeFileSync(p('ro.docx'), 'original');
  fs.chmodSync(p('ro.docx'), 0o444);
  await assert.rejects(F.writeAtomic(p('ro.docx'), Buffer.from('new')));
  assert.strictEqual(fs.readFileSync(p('ro.docx'), 'utf8'), 'original');
  assert.deepStrictEqual(tmpLeft(), []);
  fs.chmodSync(p('ro.docx'), 0o666);

  // copyName
  fs.writeFileSync(p('a.docx'), 'x');
  assert.strictEqual(path.basename(await F.copyName(p('a.docx'))), 'a (my copy).docx');
  fs.writeFileSync(p('a (my copy).docx'), 'x');
  assert.strictEqual(path.basename(await F.copyName(p('a.docx'))), 'a (my copy 2).docx');
  assert.strictEqual(path.basename(await F.copyName(p('b.grid.json'))), 'b (my copy).grid.json');
  assert.strictEqual(path.basename(await F.copyName(p('Q1 plan v2 — ü.grid.json'))), 'Q1 plan v2 — ü (my copy).grid.json');
  assert.strictEqual(path.dirname(await F.copyName(p('a.docx'))), dir);

  // stamp
  assert.strictEqual(await F.stamp(p('missing.docx')), null);
  fs.writeFileSync(p('s.xlsx'), 'one');
  fs.utimesSync(p('s.xlsx'), 1000, 1000);
  const s1 = await F.stamp(p('s.xlsx'));
  assert.deepStrictEqual(Object.keys(s1).sort(), ['mtimeMs', 'size']);
  fs.writeFileSync(p('s.xlsx'), 'two!');
  fs.utimesSync(p('s.xlsx'), 2000, 2000);
  const s2 = await F.stamp(p('s.xlsx'));
  assert.notStrictEqual(s2.mtimeMs, s1.mtimeMs);
  assert.notStrictEqual(s2.size, s1.size);

  // findConflictCopy
  fs.writeFileSync(p('r.xlsx'), 'x');
  assert.strictEqual(await F.findConflictCopy(p('r.xlsx'), 'pcname'), null);
  fs.writeFileSync(p('r-final.xlsx'), 'x');
  assert.strictEqual(await F.findConflictCopy(p('r.xlsx'), 'pcname'), null);
  fs.writeFileSync(p('r-PCNAME-2.xlsx'), 'x');
  assert.strictEqual(await F.findConflictCopy(p('r.xlsx'), 'pcname'), 'r-PCNAME-2.xlsx');
  fs.unlinkSync(p('r-PCNAME-2.xlsx'));
  fs.writeFileSync(p('r-PCNAME.xlsx'), 'x');
  assert.strictEqual(await F.findConflictCopy(p('r.xlsx'), 'pcname'), 'r-PCNAME.xlsx');
  fs.writeFileSync(p('t.grid.json'), 'x');
  fs.writeFileSync(p('t-PCNAME.grid.json'), 'x');
  assert.strictEqual(await F.findConflictCopy(p('t.grid.json'), 'pcname'), 't-PCNAME.grid.json');
  assert.strictEqual(await F.findConflictCopy(p('nodir/x.xlsx'), 'pcname'), null);

  // Recent
  const rf = p('recent.json');
  let r = new F.Recent(rf);
  const keys = [];
  for (let i = 0; i < 21; i++) keys.push(r.add(p('f' + i + '.docx'), 'write'));
  assert.strictEqual(r.list().length, 20);
  assert.strictEqual(r.path(keys[0]), undefined); // oldest dropped
  assert.strictEqual(r.list()[0].name, 'f20.docx');
  const k5 = r.add(p('f5.docx'), 'write');
  assert.strictEqual(k5, keys[5]); // same key, so saved links still find it
  assert.strictEqual(r.list()[0].name, 'f5.docx');
  assert.strictEqual(r.list().filter(e => e.name === 'f5.docx').length, 1);
  assert.strictEqual(r.list().length, 20);
  for (const e of r.list()) {
    assert.ok(!('path' in e));
    assert.deepStrictEqual(Object.keys(e).sort(), ['app', 'folder', 'key', 'name', 'when']);
  }
  assert.strictEqual(r.list()[0].folder, dir);
  assert.strictEqual(r.path(k5), p('f5.docx'));
  r.remove(k5);
  assert.strictEqual(r.path(k5), undefined);
  assert.strictEqual(r.list().length, 19);
  r = new F.Recent(rf);
  assert.strictEqual(r.list().length, 19);
  assert.strictEqual(r.path(keys[20]), p('f20.docx'));
  fs.writeFileSync(p('bad.json'), '{not json');
  assert.deepStrictEqual(new F.Recent(p('bad.json')).list(), []);

  // Recent: malformed entries are dropped, not fatal
  fs.writeFileSync(p('mal.json'), JSON.stringify([{ key: 'k', path: 5, app: 'grid' }, { key: 'k2', path: p('ok.xlsx'), app: 'grid' }, null, { key: 3, path: 'x', app: 'grid' }, { key: 'k4', path: 'y' }]));
  const mal = new F.Recent(p('mal.json'));
  assert.deepStrictEqual(mal.list().map(e => e.key), ['k2']);
  assert.ok(mal.add(p('new.xlsx'), 'grid'));
  // Recent is written atomically: valid JSON, no temp file left
  assert.strictEqual(JSON.parse(fs.readFileSync(p('mal.json'), 'utf8')).length, 2);

  // saveAsPath: an appended extension must not land on an existing file the dialog never asked about
  fs.writeFileSync(p('exists.xlsx'), 'x');
  assert.strictEqual(await F.saveAsPath('grid', p('fresh'), 'xlsx'), p('fresh.xlsx'));
  assert.strictEqual(await F.saveAsPath('grid', p('exists.xlsx'), 'xlsx'), p('exists.xlsx')); // the dialog asked about this one
  await assert.rejects(F.saveAsPath('grid', p('exists'), 'xlsx'), /A file with that name already exists\./);
  fs.writeFileSync(p('plan.json.grid.json'), 'x');
  await assert.rejects(F.saveAsPath('grid', p('plan.json'), 'grid.json'), /already exists/);

  // writeAtomic retries a rename briefly held by antivirus or the indexer
  const realRename = fs.promises.rename;
  let fails = 2;
  fs.promises.rename = (...a) => fails-- > 0 ? Promise.reject(Object.assign(new Error('busy'), { code: 'EPERM' })) : realRename(...a);
  await F.writeAtomic(p('retry.xlsx'), Buffer.from('ok'));
  assert.strictEqual(fs.readFileSync(p('retry.xlsx'), 'utf8'), 'ok');
  fs.promises.rename = () => Promise.reject(Object.assign(new Error('busy'), { code: 'EBUSY' }));
  await assert.rejects(F.writeAtomic(p('retry.xlsx'), Buffer.from('new')), { code: 'EBUSY' });
  fs.promises.rename = realRename;
  assert.strictEqual(fs.readFileSync(p('retry.xlsx'), 'utf8'), 'ok');
  assert.deepStrictEqual(tmpLeft(), []);

  // saveLinked
  fs.writeFileSync(p('l.xlsx'), 'mine');
  const link = { path: p('l.xlsx'), stamp: await F.stamp(p('l.xlsx')) };
  const ok = await F.saveLinked(link, Buffer.from('saved'));
  assert.strictEqual(fs.readFileSync(p('l.xlsx'), 'utf8'), 'saved');
  assert.deepStrictEqual(ok, link.stamp);
  // changed elsewhere: nothing written (Review Focus 1)
  fs.writeFileSync(p('l.xlsx'), 'external!');
  fs.utimesSync(p('l.xlsx'), 5000, 5000);
  assert.deepStrictEqual(await F.saveLinked(link, Buffer.from('overwrite')), { conflict: 'changed' });
  assert.strictEqual(fs.readFileSync(p('l.xlsx'), 'utf8'), 'external!');
  // gone (Review Focus 4)
  fs.unlinkSync(p('l.xlsx'));
  assert.deepStrictEqual(await F.saveLinked(link, Buffer.from('x')), { conflict: 'gone' });
  assert.ok(!fs.existsSync(p('l.xlsx')));
  assert.deepStrictEqual(tmpLeft(), []);

  // openRecent: a missing file is reported as gone and dropped from the list
  const lr = new F.Recent(p('live.json'));
  fs.writeFileSync(p('lr.xlsx'), 'x');
  const lk = lr.add(p('lr.xlsx'), 'grid');
  assert.strictEqual((await F.liveRecent(lr, lk)).path, p('lr.xlsx'));
  assert.strictEqual(await F.liveRecent(lr, 'nope'), null);
  fs.unlinkSync(p('lr.xlsx'));
  assert.strictEqual(await F.liveRecent(lr, lk), 'gone');
  assert.deepStrictEqual(lr.list(), []);
  // a file on a drive that is not there: an error to show, and the entry stays (the drive may come back)
  const free = 'ZYXWVUTSRQPONMLKJIHGFED'.split('').find(c => !fs.existsSync(c + ':\\'));
  if (free) {
    const away = new F.Recent(p('away.json')), ak = away.add(free + ':\\docs\\a.xlsx', 'grid');
    assert.deepStrictEqual(await F.liveRecent(away, ak), { error: "The drive this file is on isn't available." });
    assert.strictEqual(away.list().length, 1);
  }

  fs.rmSync(dir, { recursive: true, force: true });
  console.log('files tests passed');
})().catch(e => { console.error(e); process.exit(1); });
