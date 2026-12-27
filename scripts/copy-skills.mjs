import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const src = path.join(root, 'skills');
const dest = path.join(root, 'dist', 'skills');

if (fs.existsSync(dest)) {
  fs.rmSync(dest, { recursive: true, force: true });
}
fs.mkdirSync(dest, { recursive: true });
if (fs.existsSync(src)) {
  fs.cpSync(src, dest, { recursive: true });
  console.error(`Copied skills from ${src} to ${dest}`);
} else {
  console.error(`No skills directory found at ${src}`);
}
