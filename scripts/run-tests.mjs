import { spawnSync } from 'node:child_process';
import { readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');
const distTestDir = path.join(rootDir, 'dist', 'test');

async function collectTestFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await collectTestFiles(fullPath)));
    } else if (entry.isFile() && entry.name.endsWith('.test.js')) {
      files.push(fullPath);
    }
  }
  return files;
}

async function main() {
  try {
    const info = await stat(distTestDir);
    if (!info.isDirectory()) {
      console.error(`Test directory is not a directory: ${distTestDir}`);
      process.exitCode = 1;
      return;
    }
  } catch (err) {
    if (err && typeof err === 'object' && 'code' in err && err.code === 'ENOENT') {
      console.error(`Compiled test directory missing: ${distTestDir}`);
      process.exitCode = 1;
      return;
    }
    throw err;
  }

  const testFiles = (await collectTestFiles(distTestDir)).sort((a, b) => a.localeCompare(b));
  if (testFiles.length === 0) {
    console.error(`No *.test.js files found under ${distTestDir}`);
    process.exitCode = 1;
    return;
  }

  const result = spawnSync(process.execPath, ['--test', ...testFiles], {
    cwd: rootDir,
    stdio: 'inherit',
    shell: false,
  });

  if (result.error) {
    console.error('Failed to launch test runner:', result.error);
    process.exitCode = 1;
    return;
  }

  process.exitCode = result.status ?? (result.signal ? 1 : 0);
}

main().catch((err) => {
  console.error('run-tests failed:', err);
  process.exitCode = 1;
});
