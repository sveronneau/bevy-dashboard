import { cp, mkdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const srcPublicDir = path.join(rootDir, 'src', 'web', 'public');
const distPublicDir = path.join(rootDir, 'dist', 'src', 'web', 'public');

async function main() {
  let info;
  try {
    info = await stat(srcPublicDir);
  } catch (err) {
    if (err && typeof err === 'object' && 'code' in err && err.code === 'ENOENT') {
      return;
    }
    throw err;
  }

  if (!info.isDirectory()) {
    return;
  }

  await mkdir(distPublicDir, { recursive: true });
  await cp(srcPublicDir, distPublicDir, { recursive: true, force: true });
}

main().catch((err) => {
  console.error('build-assets failed:', err);
  process.exitCode = 1;
});
