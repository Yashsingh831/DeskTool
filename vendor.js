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
