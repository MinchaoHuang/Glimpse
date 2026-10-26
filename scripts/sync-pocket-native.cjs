const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const source = path.join(root, 'plugins/pocket-capture/android');
const dest = path.join(root, 'android/app/src/main/java/com/example/mentraautocapture/pocket');
fs.mkdirSync(dest, {recursive:true});
for (const name of fs.readdirSync(source).filter(name => /\.(java|kt)$/.test(name))) fs.copyFileSync(path.join(source,name), path.join(dest,name));
