#!/usr/bin/env node
'use strict';
// Internal packaging helper; does not contact GitHub or Miaoda.
const fs = require('node:fs');
const path = require('node:path');
const R = require('./deploy-selection.cjs');
const dir = path.resolve(process.argv[2] ?? '');
if (!process.argv[2]) throw new Error('Usage: node freeze-bundle.cjs <prepared-package-directory>');
const manifestBytes = fs.readFileSync(path.join(dir, 'manifest.json'));
const manifestSha256 = R.hash(manifestBytes);
const bundle = R.loadBundle(dir, manifestSha256);
const template = fs.readFileSync(path.join(__dirname, 'deploy-selection.cjs'), 'utf8');
if (template.split('__MANIFEST_SHA256__').length !== 2) throw new Error('Runner template does not have exactly one manifest pin placeholder');
const runner = template.replace('__MANIFEST_SHA256__', manifestSha256);
fs.writeFileSync(path.join(dir, 'deploy-selection.cjs'), runner, { mode: 0o755 });
console.log(JSON.stringify({ schema: bundle.manifest.schema, manifestSha256, patchSha256: bundle.manifest.patchSha256, runnerSha256: R.hash(runner), fileCount: bundle.files.length, minimumTests: bundle.manifest.minimumTests, baseSha: bundle.manifest.baseSha, baseTree: bundle.manifest.baseTree, publishedBaselines: bundle.manifest.publishedBaselines, reviewedEditorChanges: bundle.manifest.reviewedEditorChanges, githubHeadSha: bundle.manifest.githubHeadSha }, null, 2));
