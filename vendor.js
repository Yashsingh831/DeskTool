// Copies the browser builds of the file libraries into vendor/, so the app works offline.
const fs = require('fs');
const path = require('path');
const files = {
  'xlsx.full.min.js': 'xlsx/dist/xlsx.full.min.js',
  'mammoth.browser.min.js': 'mammoth/mammoth.browser.min.js',
  'docx.umd.js': 'docx/build/index.umd.js',
  'pptxgen.bundle.js': 'pptxgenjs/dist/pptxgen.bundle.js',
  'jszip.min.js': 'jszip/dist/jszip.min.js',
};
fs.mkdirSync(path.join(__dirname, 'vendor'), { recursive: true });
for (const [out, src] of Object.entries(files)) {
  const from = path.join(__dirname, 'node_modules', src);
  fs.copyFileSync(from, path.join(__dirname, 'vendor', out));
  console.log('vendor/' + out);
}

// Their licences ask for the licence text to go along with every copy, so collect the texts of the libraries and of
// everything they bundle. The installer puts the file next to the app (see extraResources in package.json).
const nm = path.join(__dirname, 'node_modules'), texts = new Map();
function collect(name, from) {
  let dir = null; // a package's own node_modules comes before the shared one
  for (let d = from; !dir && d.startsWith(__dirname); d = path.dirname(d)) if (fs.existsSync(path.join(d, 'node_modules', name, 'package.json'))) dir = path.join(d, 'node_modules', name);
  if (!dir || name.startsWith('@types/')) return;
  const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')), key = `${name} ${pkg.version}`;
  if (texts.has(key)) return;
  const own = fs.readdirSync(dir).filter(f => /^(licen[cs]e|notice|copying)/i.test(f) && fs.statSync(path.join(dir, f)).isFile());
  const by = typeof pkg.author === 'object' ? pkg.author?.name : pkg.author, licence = typeof pkg.license === 'object' ? pkg.license.type : pkg.license;
  texts.set(key, `${key}\nLicence: ${licence || 'see below'}\n\n` + (own.map(f => fs.readFileSync(path.join(dir, f), 'utf8').replace(/\r\n/g, '\n').trim()).join('\n\n') || `The package has no licence file. Author: ${by || 'not given'}`));
  for (const dep of Object.keys(pkg.dependencies || {})) collect(dep, dir);
}
for (const src of Object.values(files)) collect(src.split('/')[0], __dirname);
if (texts.size < Object.keys(files).length) throw new Error('A library is missing from node_modules. Run npm install first.');
fs.writeFileSync(path.join(__dirname, 'vendor', 'THIRD-PARTY-LICENSES.txt'), 'Desk includes the libraries below. Electron and Chromium have their own licence files in the folder above this one.\n\n' + [...texts.values()].join('\n\n' + '='.repeat(80) + '\n\n') + '\n');
console.log(`vendor/THIRD-PARTY-LICENSES.txt (${texts.size} packages)`);
