import { spawnSync } from 'node:child_process';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

function runNodeScript(args, label) {
  const res = spawnSync(process.execPath, args, {
    cwd: rootDir,
    encoding: 'utf8',
    shell: false,
  });
  if (res.error) {
    throw new Error(`${label} failed to launch: ${res.error.message}`);
  }
  if (res.status !== 0) {
    const details = [res.stdout, res.stderr].filter(Boolean).join('\n').trim();
    throw new Error(`${label} failed (exit ${res.status}):\n${details}`);
  }
}

async function collectFiles(dir, predicate) {
  const entries = await readdir(dir, { withFileTypes: true });
  const out = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...(await collectFiles(full, predicate)));
    } else if (entry.isFile() && predicate(full)) {
      out.push(full);
    }
  }
  return out.sort((a, b) => a.localeCompare(b));
}

async function checkWebAssets() {
  const publicDir = path.join(rootDir, 'src', 'web', 'public');
  const indexHtmlPath = path.join(publicDir, 'index.html');
  const stylesCssPath = path.join(publicDir, 'styles.css');
  const jsAssetPaths = await collectFiles(publicDir, (p) => p.endsWith('.js'));

  const [indexHtml, stylesCss, ...jsContents] = await Promise.all([
    readFile(indexHtmlPath, 'utf8'),
    readFile(stylesCssPath, 'utf8'),
    ...jsAssetPaths.map((p) => readFile(p, 'utf8')),
  ]);

  for (let i = 0; i < jsAssetPaths.length; i += 1) {
    const rel = path.relative(rootDir, jsAssetPaths[i]);
    const code = jsContents[i];
    if (/\b(innerHTML|outerHTML|insertAdjacentHTML|document\.write)\b/.test(code)) {
      throw new Error(`Unsafe DOM sink detected in ${rel}`);
    }
    if (/setAttribute\(\s*['"]style['"]/.test(code)) {
      throw new Error(`Inline style attribute mutation detected in ${rel}`);
    }
    if (/\.style\.[a-zA-Z_$]/.test(code)) {
      throw new Error(`Inline .style.* mutation detected in ${rel}`);
    }
  }

  if (!indexHtml.includes('<meta name="color-scheme" content="light dark">')) {
    throw new Error('Missing <meta name="color-scheme" content="light dark"> in index.html');
  }
  if (!indexHtml.includes('<meta name="text-scale" content="scale">')) {
    throw new Error('Missing <meta name="text-scale" content="scale"> in index.html');
  }
  if (/\b(role="dialog"|aria-modal)\b/i.test(indexHtml)) {
    throw new Error('Native <dialog> in index.html must not declare role="dialog" or aria-modal');
  }

  if (!/dialog:modal[\s\S]*overscroll-behavior:\s*contain/.test(stylesCss)) {
    throw new Error('Missing dialog:modal overscroll-behavior: contain in styles.css');
  }
  if (/body:has\(dialog\[open\]\)/.test(stylesCss)) {
    throw new Error('Forbidden body:has(dialog[open]) scroll lock in styles.css');
  }
  if (!/\.banner\[hidden\]/.test(stylesCss)) {
    throw new Error('Missing explicit .banner[hidden] { display: none; } rule in styles.css');
  }
}

async function checkRepoHygiene() {
  const roots = [
    path.join(rootDir, 'src'),
    path.join(rootDir, 'test'),
    path.join(rootDir, 'scripts'),
    path.join(rootDir, 'docs'),
  ];
  const files = [
    path.join(rootDir, 'README.md'),
    path.join(rootDir, 'AGENTS.md'),
    path.join(rootDir, '.env.example'),
    path.join(rootDir, 'package.json'),
    path.join(rootDir, 'tsconfig.json'),
  ];
  for (const dir of roots) {
    files.push(...(await collectFiles(dir, () => true)));
  }

  const forbiddenPatterns = [
    { name: 'Windows user path', regex: /C:\\Users\\[A-Za-z0-9._-]+/i },
    { name: 'macOS user path', regex: /\/Users\/[A-Za-z0-9._-]+\// },
    { name: 'GitHub token literal', regex: /\bgh[opsu]_[A-Za-z0-9]{20,}\b/ },
    { name: 'Gemini API key literal', regex: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  ];

  for (const filePath of files) {
    const text = await readFile(filePath, 'utf8');
    for (const rule of forbiddenPatterns) {
      if (rule.regex.test(text)) {
        const rel = path.relative(rootDir, filePath);
        throw new Error(`Repository hygiene violation (${rule.name}) in ${rel}`);
      }
    }
  }
}

async function main() {
  // 1. Strict TypeScript check (tsconfig.json includes noUnusedLocals/noUnusedParameters/etc.)
  const tscBin = path.join(rootDir, 'node_modules', 'typescript', 'bin', 'tsc');
  runNodeScript([tscBin, '--noEmit', '-p', 'tsconfig.json'], 'TypeScript strict lint');

  // 2. Node syntax checks on browser JS modules and tooling scripts
  const publicJsFiles = await collectFiles(path.join(rootDir, 'src', 'web', 'public'), (p) =>
    p.endsWith('.js'),
  );
  const scriptsFiles = await collectFiles(path.join(rootDir, 'scripts'), (p) =>
    p.endsWith('.mjs'),
  );
  const jsFiles = [...publicJsFiles, ...scriptsFiles];
  for (const filePath of jsFiles) {
    runNodeScript(['--check', filePath], `JS syntax check (${path.relative(rootDir, filePath)})`);
  }

  // 3. Web security & MWG checks
  await checkWebAssets();

  // 4. Repository hygiene & secret/path checks
  await checkRepoHygiene();

  console.log(`Lint OK: checked TypeScript, ${jsFiles.length} JS modules, web MWG/CSP rules, and repo hygiene.`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
