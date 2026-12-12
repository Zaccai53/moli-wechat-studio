#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');

function javascriptFiles(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const file = path.join(directory, entry.name);
    if (entry.isFile() && /\.(?:c|m)?js$/.test(entry.name)) return [path.relative(root, file)];
    return entry.isDirectory() && !['.git', 'node_modules'].includes(entry.name)
      ? javascriptFiles(file) : [];
  });
}
function run(args) {
  const result = spawnSync(process.execPath, args, { cwd: root, stdio: 'inherit' });
  if (result.error || result.signal) {
    console.error(`Check could not complete: ${result.error?.code || result.signal}`);
    process.exit(1);
  }
  if (result.status !== 0) process.exit(result.status || 1);
}
const tests = fs.readdirSync(path.join(root, 'tests'), { withFileTypes: true })
  .filter(entry => entry.isFile() && entry.name.endsWith('.test.js'))
  .map(entry => path.join('tests', entry.name)).sort();
if (!tests.length) { console.error('No regression test files found'); process.exit(1); }
const syntax = javascriptFiles(root).sort();
console.log(`Checking ${syntax.length} JavaScript files; running ${tests.length} regression files.`);
for (const file of syntax) run(['--check', file]);
run(['--test', ...tests]);
