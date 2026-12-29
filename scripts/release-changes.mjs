import { execFileSync } from 'node:child_process';

const tasks = {
  Timing: 'Timing and playback',
  Editing: 'Editing subtitles',
  Checking: 'Checking quality',
  Files: 'Projects and files',
  Review: 'Reviewing changes',
  Languages: 'Interface languages',
};

const catalogPath = /^src\/lib\/i18n\/locales\/([^/]+)\/[^/]+\.json$/;

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8' }).trimEnd();
}

function resolve(ref) {
  return git('rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`);
}

// Compare committed files with only dependency versions masked. A bot author
// alone must never exempt a script, workflow step or application change.
function withoutVersions(file, source) {
  if (file.endsWith('package.json')) {
    const pkg = JSON.parse(source);
    for (const section of [pkg.dependencies, pkg.devDependencies]) {
      for (const [name, version] of Object.entries(section ?? {})) {
        if (typeof version === 'string' && /^\d+\.\d+\.\d+$/.test(version))
          section[name] = '\0';
      }
    }
    return JSON.stringify(pkg);
  }
  if (file.endsWith('Cargo.toml')) {
    let dependencies = false;
    return source
      .split('\n')
      .map((line) => {
        if (line.startsWith('['))
          dependencies = /(?:\[|\.)(?:build-|dev-)?dependencies\]$/.test(line);
        return dependencies
          ? line.replace(
              /^([\w-]+ = (?:\{ version = )?"=?)\d+\.\d+\.\d+(?=")/,
              '$1\0',
            )
          : line;
      })
      .join('\n');
  }
  return source.replace(
    /^( +(?:- )?uses: [\w./-]+@)[a-f0-9]{40}(?: # v[\d.]+)?$/gm,
    '$1\0',
  );
}

function dependabotUpdate(parent, commit, fields) {
  // Ignore GitHub's synthetic merge during review. A published squash has
  // one author, while a merge can contain several topic commits.
  const authors = git(
    'log',
    '--no-merges',
    '--format=%ae',
    parent + '..' + commit,
  );
  if (
    !authors
      .split('\n')
      .every(
        (email) =>
          email === '49699333+dependabot[bot]@users.noreply.github.com',
      )
  )
    return false;

  if (fields.length < 2) return false;
  for (let i = 0; i + 1 < fields.length; i += 2) {
    const file = fields[i + 1];
    if (fields[i] !== 'M') return false;
    if (
      file === 'Cargo.lock' ||
      /^(?:website\/|tests\/desktop\/readers\/)?package-lock\.json$/.test(file)
    )
      continue;
    const npm = /^(?:website\/|tests\/desktop\/readers\/)?package\.json$/;
    const cargo = /^(?:crates\/[\w-]+\/|src-tauri\/)?Cargo\.toml$/;
    const workflow = /^\.github\/workflows\/[\w-]+\.ya?ml$/;
    if (!npm.test(file) && !cargo.test(file) && !workflow.test(file))
      return false;
    const before = git('show', parent + ':' + file);
    const after = git('show', commit + ':' + file);
    if (
      before === after ||
      withoutVersions(file, before) !== withoutVersions(file, after)
    )
      return false;
  }
  return true;
}

// Read only committed blobs. An entry cannot be renamed, recycled or silently
// edited after landing, even if it is deleted again before the tag.
function changes(parent, commit) {
  const diff = git(
    'diff',
    '--name-status',
    '--no-renames',
    '-z',
    parent,
    commit,
    '--',
  );
  const fields = diff.split('\0');
  const entries = [];
  const added = new Set();
  let translationsOnly = !!diff;
  for (let i = 0; i + 1 < fields.length; i += 2) {
    const file = fields[i + 1];
    const locale = catalogPath.exec(file)?.[1];
    if (locale && locale !== 'en' && ['A', 'M'].includes(fields[i])) {
      if (fields[i] === 'A') added.add(locale);
      continue;
    }
    translationsOnly = false;
    if (!file.startsWith('changes/')) continue;
    if (fields[i] !== 'A' || !/^changes\/[a-z0-9][a-z0-9-]*\.md$/.test(file))
      throw new Error(
        `Add a unique changes/<slug>.md file. Cannot change ${file}.`,
      );
    const content = git('show', `${commit}:${file}`);
    const entry =
      /^(?:Covers: (#[1-9]\d*|[a-f0-9]{40})\r?\n)?([A-Za-z]+): (\S[^\r\n]*)$/.exec(
        content,
      );
    if (!entry || (!Object.hasOwn(tasks, entry[2]) && entry[2] !== 'Internal'))
      throw new Error(
        `Invalid entry in ${file}. See CONTRIBUTING.md for the task names and format.`,
      );
    entries.push({ file, covers: entry[1], task: entry[2], text: entry[3] });
  }
  // A new feature file can extend a partial translation. Look at the
  // committed parent, even when reviewing a checkout with uncommitted edits.
  if (added.size) {
    const paths = git(
      'ls-tree',
      '-r',
      '-z',
      '--name-only',
      parent,
      '--',
      'src/lib/i18n/locales/',
    );
    for (const path of paths.split('\0')) {
      const locale = catalogPath.exec(path)?.[1];
      added.delete(locale);
    }
  }
  const internal =
    translationsOnly ||
    (!entries.length && dependabotUpdate(parent, commit, fields));
  return { entries, internal, added };
}

function history(base, head) {
  const lines = git(
    'log',
    '--first-parent',
    '--reverse',
    '--format=%H%x00%P%x00%s',
    `${base}..${head}`,
  );
  const commits = lines
    ? lines.split('\n').map((line) => {
        const [sha, parents, subject] = line.split('\0');
        // GitHub's default squash subject or merge commit title.
        const pr =
          /\((#\d+)\)$/.exec(subject)?.[1] ??
          /^Merge pull request (#\d+) /.exec(subject)?.[1];
        return { sha, parent: parents.split(' ')[0], pr };
      })
    : [];
  if (commits[0]?.parent !== base)
    throw new Error(
      'Expected a nonempty first-parent range from the previous published tag.',
    );
  return commits;
}

export function changelog(baseRef, headRef, review = false) {
  const base = resolve(baseRef);
  const head = resolve(headRef);
  // A PR is reviewed as one prospective squash, regardless of its topic
  // commits. The release audit also accounts for pushes made without a PR.
  const commits = review ? [{ sha: head, parent: base }] : history(base, head);
  const missing = new Map();
  const notes = new Map();
  for (const { sha, parent } of commits) {
    const { entries, internal, added } = changes(parent, sha);
    if (
      added.size &&
      !entries.some((entry) => entry.task === 'Languages' && !entry.covers)
    )
      missing.set(sha, [...added].join(', '));
    else if (!entries.length && !internal) missing.set(sha, null);
    for (const entry of entries) {
      if (entry.covers && !review) {
        const matches = commits.filter(
          (c) => c.sha === entry.covers || c.pr === entry.covers,
        );
        if (matches.length !== 1 || !missing.has(matches[0].sha))
          throw new Error(
            `Unknown or duplicate coverage for ${entry.covers} in ${entry.file}.`,
          );
        if (missing.get(matches[0].sha) && entry.task !== 'Languages')
          throw new Error(
            entry.file + ' must use Languages for a new interface language.',
          );
        missing.delete(matches[0].sha);
      }
      if (entry.task === 'Internal') continue;
      const key = entry.text.replace(/\s+/g, ' ').toLowerCase();
      if (notes.has(key))
        throw new Error(`Duplicate release entry in ${entry.file}.`);
      notes.set(key, entry);
    }
  }
  for (const [sha, languages] of missing)
    if (languages)
      throw new Error(
        'New interface language (' +
          languages +
          ') in ' +
          sha +
          '. Add a changes/<slug>.md file starting with "Languages: " in the same PR. See TRANSLATING.md.',
      );
  if (missing.size)
    throw new Error(
      `Missing changes/<slug>.md entry or Internal reason for ${[...missing.keys()].join(', ')}.`,
    );
  const groups = [];
  for (const [task, title] of Object.entries(tasks)) {
    const bullets = [...notes.values()]
      .filter((entry) => entry.task === task)
      .map((entry) => `- ${entry.text}`);
    if (bullets.length) groups.push(`## ${title}\n\n${bullets.join('\n')}`);
  }
  return groups.join('\n\n');
}
