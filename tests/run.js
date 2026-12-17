'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { ROOT } = require('./helpers/paths.js');

function findTests(dir) {
  const entries = fs
    .readdirSync(dir, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name));
  const files = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...findTests(full));
    } else if (/^test[-_].*\.js$/.test(entry.name)) {
      files.push(full);
    }
  }
  return files;
}

const files = findTests(__dirname);
if (files.length === 0) {
  console.error('No tests found.');
  process.exit(1);
}

for (const file of files) {
  const relative = path.relative(ROOT, file).split(path.sep).join('/');
  const result = spawnSync(process.execPath, [file], { cwd: ROOT, stdio: 'inherit' });
  if (result.error) {
    console.error(`FAIL ${relative}\n     ${result.error.message}`);
    process.exit(1);
  }
  if (result.status !== 0) {
    console.error(`FAIL ${relative}`);
    process.exit(result.status === null ? 1 : result.status);
  }
}

console.log(`\n${files.length} test files passed.`);
