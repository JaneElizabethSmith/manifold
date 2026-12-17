'use strict';

const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const repoPath = (...parts) => path.join(ROOT, ...parts);
const examplePath = (...parts) => repoPath('examples', ...parts);
const fixturePath = (...parts) => repoPath('tests', 'fixtures', ...parts);
const loweringPath = (...parts) => repoPath('tests', 'lowering', ...parts);

module.exports = { ROOT, repoPath, examplePath, fixturePath, loweringPath };
