// Copies the app (../web) into www/, which Capacitor packs into the Android app.
const fs = require('fs'), path = require('path');
const src = path.join(__dirname, '..', '..', 'web'), dst = path.join(__dirname, '..', 'www');
fs.rmSync(dst, { recursive: true, force: true });
fs.cpSync(src, dst, { recursive: true });
// The service worker is for browsers; inside the app the files are already on the phone.
fs.rmSync(path.join(dst, 'sw.js'), { force: true });
console.log('Copied web app to', dst);
