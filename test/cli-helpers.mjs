// Shared fixtures for the cli*.test.mjs files (Russian texts; English ones live in cli-en.test.mjs).
import { git, gitRepo, runCli as run, write, writeProfile } from './helpers.mjs';

export const runCli = (args, opts = {}) => run(args, { ...opts, env: { FORGE_LANG: 'ru', ...opts.env } });

export const RELEASE_CHANGELOG = `# Changelog

## [Unreleased]

### Added
- Новая команда

## [0.1.0] — 2026-01-01

### Added
- Первая версия
`;

export const RELEASE_PROFILE = {
  release: { version_files: ['package.json', { path: 'README.md', pattern: 'version-(\\d+\\.\\d+\\.\\d+)-blue' }] },
};

/** A temp repo with a released 0.1.0 (tagged v0.1.0), an Added entry in [Unreleased] and a clean tree. */
export function releaseRepo({ changelog = RELEASE_CHANGELOG, tag = true, profile = RELEASE_PROFILE } = {}) {
  const dir = gitRepo();
  writeProfile(dir, profile);
  write(dir, 'CHANGELOG.md', changelog);
  write(dir, 'package.json', '{\n  "name": "x",\n  "version": "0.1.0"\n}\n');
  write(dir, 'README.md', '# X\n![v](https://img.shields.io/badge/version-0.1.0-blue)\n');
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'feat: x');
  if (tag) git(dir, 'tag', '-a', 'v0.1.0', '-m', 'release 0.1.0');
  return dir;
}
