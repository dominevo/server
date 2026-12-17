/**
 * The diff base of a publish, PER PACKAGE (planning#1328).
 *
 * `affected` used to diff everything against the newest `publish-*` tag. A
 * `scope=forced` run (the viewer release publishes one package) pushes such a
 * tag too, so every package that changed before it and was never published was
 * skipped by the next affected run, silently, forever.
 *
 * A package's base is the newest commit that touched its `package.json` with
 * the publish bump subject (`chore: publish packages ...`): the last time THAT
 * package was published. No such commit = never published = every file counts.
 * What a forced run published for OTHER packages cannot move this package's
 * base, because the bump commit only touches the packages it published.
 *
 * The workflow's selection, `scripts/check-changelog-unreleased.ts` and
 * `npm run publish:preflight` all call `changedSincePublish`, so the gate and
 * the selection cannot disagree. Files outside every package (root configs,
 * scripts) keep the newest-tag base: they only feed the bundle / closure
 * cascades, whose candidates are published only when their output differs.
 */
import { execFileSync } from 'node:child_process';
import { readWorkspace } from './publish-scope.mjs';

export const PUBLISH_COMMIT_PATTERN = '^chore: publish packages';

const defaultGit = (root, args) =>
  execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });

/** The newest `publish-*` tag, or null. */
export function newestPublishTag(root, git = defaultGit) {
  const out = git(root, ['tag', '--list', 'publish-*', '--sort=-creatordate']).split('\n')[0]?.trim();
  return out === undefined || out === '' ? null : out;
}

/** Sha of the commit that last published `dir` as of `head`, or null. */
export function lastPublishCommit(root, dir, head = 'HEAD', git = defaultGit) {
  const sha = git(root, [
    'log', '-1', '--format=%H', `--grep=${PUBLISH_COMMIT_PATTERN}`, head, '--', `${dir}/package.json`,
  ]).trim();
  return sha === '' ? null : sha;
}

const IGNORED_NAMES = new Set(['CHANGELOG.md', 'README.md', 'AGENTS.md', 'CLAUDE.md'])
const SPEC_PATTERN = /\.(spec|test)\.[cm]?[jt]sx?$/
/**
 * A vitest config wires the specs and builds nothing that ships (publish-scope
 * already keeps it out of the bundle-config set, #332). The shared worker
 * default touched all of them at once (2026-11-10) — not an operator change.
 */
const VITEST_CONFIG_PATTERN = /^vitest(?:\.[a-z0-9-]+)?\.config\.[cm]?[jt]s$/

/** True when a package-relative path is a change an operator could notice. */
export function isUserVisibleChange(relativePath) {
  const segments = relativePath.split('/')
  if (segments.includes('__tests__') || segments.includes('docs')) return false
  const base = segments[segments.length - 1] ?? ''
  if (IGNORED_NAMES.has(base) || SPEC_PATTERN.test(base) || VITEST_CONFIG_PATTERN.test(base))
    return false
  return true
}


const lines = (text) => text.split('\n').filter(Boolean);

/**
 * @param {{ root?: string, head?: string, git?: (root: string, args: string[]) => string, dirs?: readonly string[] }} options
 * @returns {{ files: string[], packages: { dir: string, name: string, private: boolean, base: string | null, files: string[] }[], tagBase: string | null }}
 */
export function changedSincePublish({ root = process.cwd(), head = 'HEAD', git = defaultGit, dirs } = {}) {
  const owned = [...readWorkspace(root)].map(([dir, pj]) => ({ dir, name: pj.name, private: pj.private === true }));
  const tagBase = newestPublishTag(root, git);
  const packages = [];
  for (const pkg of owned) {
    if (dirs !== undefined && !dirs.includes(pkg.dir)) continue;
    const base = lastPublishCommit(root, pkg.dir, head, git);
    const touched =
      base === null
        ? lines(git(root, ['ls-tree', '-r', '--name-only', head, '--', pkg.dir]))
        : lines(git(root, ['diff', '--name-only', base, head, '--', pkg.dir]));
    // One exclusion rule for selection AND the changelog gate: a change an
    // operator could not notice (changelog, readme, specs) selects nothing.
    const files = touched.filter((f) => isUserVisibleChange(f.slice(pkg.dir.length + 1)));
    packages.push({ dir: pkg.dir, name: pkg.name, private: pkg.private === true, base, files });
  }
  const all = new Set(packages.flatMap((p) => p.files));
  if (dirs === undefined && tagBase !== null) {
    const pathspec = ['--', '.', ':(exclude)package-lock.json', ...owned.map((p) => `:(exclude)${p.dir}`)];
    for (const file of lines(git(root, ['diff', '--name-only', tagBase, head, ...pathspec]))) all.add(file);
  }
  all.delete('package-lock.json');
  return { files: [...all].sort(), packages, tagBase };
}

/** Published packages with changes since their own last publish (what preflight prints). */
export function unpublishedPackages(result) {
  return result.packages.filter((p) => !p.private && p.files.length > 0);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const flag = (name) => {
    const i = process.argv.indexOf(name);
    return i === -1 ? undefined : process.argv[i + 1];
  };
  const result = changedSincePublish({ head: flag('--head') ?? 'HEAD' });
  if (process.argv.includes('--files')) console.log(result.files.join('\n'));
  else console.log(unpublishedPackages(result).map((p) => `${p.dir}\t${p.files.length}\t${p.base?.slice(0, 10) ?? 'never'}`).join('\n'));
}
