import { execFileSync } from 'node:child_process';

const tasks = {
  Timing: 'Timing and playback',
  Editing: 'Editing subtitles',
  Checking: 'Checking quality',
  Files: 'Projects and files',
  Review: 'Reviewing changes',
};

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8' }).trimEnd();
}

function resolve(ref) {
  return git('rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`);
}

// Read only committed blobs. An entry cannot be renamed, recycled or silently
// edited after landing, even if it is deleted again before the tag.
function additions(parent, commit) {
  const diff = git(
    'diff',
    '--name-status',
    '--no-renames',
    '-z',
    parent,
    commit,
    '--',
    'changes/',
  );
  const fields = diff.split('\0');
  const entries = [];
  for (let i = 0; i + 1 < fields.length; i += 2) {
    const file = fields[i + 1];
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
  return entries;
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
  const missing = new Set();
  const notes = new Map();
  for (const { sha, parent } of commits) {
    const entries = additions(parent, sha);
    if (!entries.length) missing.add(sha);
    for (const entry of entries) {
      if (entry.covers && !review) {
        const matches = commits.filter(
          (c) => c.sha === entry.covers || c.pr === entry.covers,
        );
        if (matches.length !== 1 || !missing.delete(matches[0].sha))
          throw new Error(
            `Unknown or duplicate coverage for ${entry.covers} in ${entry.file}.`,
          );
      }
      if (entry.task === 'Internal') continue;
      const key = entry.text.replace(/\s+/g, ' ').toLowerCase();
      if (notes.has(key))
        throw new Error(`Duplicate release entry in ${entry.file}.`);
      notes.set(key, entry);
    }
  }
  if (missing.size)
    throw new Error(
      `Missing changes/<slug>.md entry or Internal reason for ${[...missing].join(', ')}.`,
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
