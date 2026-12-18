#!/usr/bin/env node
// Publish the built Windows installer to GitHub Releases, then (unless --no-local)
// copy the same files into the local Halune updates folder.
//
// Needs: GITHUB_TOKEN (fine-grained token with Contents: Read and write on the repo),
// and a finished `npm run dist:win` in dist-installer/.
//
// Usage: node scripts/publish-update.mjs [--no-local]

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const root = path.resolve(path.dirname(__filename), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const version = pkg.version;
const publish = (Array.isArray(pkg.build?.publish) ? pkg.build.publish : [pkg.build?.publish]).find(
  (p) => p && p.provider === 'github',
);
if (!publish?.owner || !publish?.repo) {
  console.error('package.json build.publish needs a github entry with owner and repo.');
  process.exit(1);
}
const { owner, repo } = publish;
const token = (process.env.GITHUB_TOKEN || '').trim();
const localOnly = process.argv.includes('--no-local');
const tag = `v${version}`;
const distDir = path.join(root, 'dist-installer');
const files = [
  'latest.yml',
  `Halune-Setup-${version}.exe`,
  `Halune-Setup-${version}.exe.blockmap`,
];

for (const name of files) {
  const full = path.join(distDir, name);
  if (!fs.existsSync(full)) {
    console.error(`Missing ${full}. Run "npm run dist:win" first.`);
    process.exit(1);
  }
}

function localCopy() {
  const updatesDir = process.env.HALUNE_UPDATES_DIR
    ? path.resolve(process.env.HALUNE_UPDATES_DIR)
    : path.join(os.homedir(), 'AppData', 'Roaming', 'Halune', 'updates');
  fs.mkdirSync(updatesDir, { recursive: true });
  for (const entry of fs.readdirSync(updatesDir)) {
    if (/^Halune-Setup-.*\.(exe|blockmap)$/i.test(entry) || entry === 'latest.yml') {
      fs.rmSync(path.join(updatesDir, entry), { force: true });
    }
  }
  for (const name of files) {
    fs.copyFileSync(path.join(distDir, name), path.join(updatesDir, name));
  }
  console.log(`Copied update files into ${updatesDir}`);
}

async function api(url, options = {}) {
  const res = await fetch(url, {
    ...options,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'User-Agent': 'halune-publish',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(options.headers || {}),
    },
  });
  if (!res.ok && res.status !== 404 && res.status !== 422) {
    const text = await res.text().catch(() => '');
    throw new Error(`GitHub API ${res.status} on ${url}: ${text.slice(0, 400)}`);
  }
  return res;
}

async function publishGitHub() {
  if (!token) {
    console.error('GITHUB_TOKEN is not set. Add it in Freebuff project secrets as GITHUB_TOKEN.');
    process.exit(1);
  }
  const base = `https://api.github.com/repos/${owner}/${repo}`;

  // GitHub needs at least one commit before it allows a release.
  async function createRelease() {
    return api(`${base}/releases`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        tag_name: tag,
        name: `Halune ${version}`,
        body: `Halune ${version} update files (latest.yml, setup .exe, .blockmap).`,
        draft: false,
        prerelease: false,
        make_latest: 'true',
      }),
    });
  }

  // Find or create the release for this version.
  let release = await api(`${base}/releases/tags/${tag}`);
  if (release.status === 404) {
    let created = await createRelease();
    if (!created.ok) {
      const text = await created.text().catch(() => '');
      if (/Repository is empty/i.test(text)) {
        await api(`${base}/contents/README.md`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            message: 'Start Halune update feed',
            content: Buffer.from(
              '# Halune updates\n\nThis public repo holds the Halune desktop app update files.\nHalune installs read the newest release from here.\n',
            ).toString('base64'),
          }),
        });
        created = await createRelease();
      }
      if (!created.ok) {
        const again = await created.text().catch(() => '');
        throw new Error(`Could not create release ${tag}: ${again.slice(0, 400)}`);
      }
    }
    release = created;
    console.log(`Created release ${tag}`);
  } else {
    console.log(`Using existing release ${tag}`);
  }
  const data = await release.json();

  // Replace any existing assets with the same names.
  const assetsRes = await api(`${base}/releases/${data.id}/assets`);
  const assets = await assetsRes.json();
  for (const asset of Array.isArray(assets) ? assets : []) {
    if (files.includes(asset.name)) {
      await api(`${base}/releases/assets/${asset.id}`, { method: 'DELETE' });
    }
  }

  // Upload the three files.
  const uploadBase = String(data.upload_url).replace(/\{.*$/, '');
  for (const name of files) {
    const full = path.join(distDir, name);
    const body = fs.readFileSync(full);
    const contentType = name.endsWith('.yml') ? 'text/yaml' : 'application/octet-stream';
    const res = await fetch(`${uploadBase}?name=${encodeURIComponent(name)}`, {
      method: 'POST',
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'Content-Type': contentType,
        'Content-Length': String(body.length),
        'User-Agent': 'halune-publish',
        'X-GitHub-Api-Version': '2022-11-28',
      },
      body,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`Upload failed for ${name}: ${res.status} ${text.slice(0, 400)}`);
    }
    console.log(`Uploaded ${name} (${body.length} bytes)`);
  }
  console.log(`Release: https://github.com/${owner}/${repo}/releases/tag/${tag}`);
  console.log(`Feed: https://github.com/${owner}/${repo}/releases/latest/download`);
}

await publishGitHub();
if (!localOnly) localCopy();
