import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const helpSections = new Set(['Arguments', 'Commands', 'Options']);

export function parseHelp(text) {
  const help = {
    synopsis: '',
    arguments: [],
    commands: [],
    options: [],
    exitCodes: [],
    notes: [],
  };
  let section, row;
  for (const line of text.trimEnd().split(/\r?\n/)) {
    const trimmed = line.trim();
    if (line.startsWith('Usage: ')) {
      help.synopsis = line.slice('Usage: '.length);
    } else if (helpSections.has(line.slice(0, -1)) && line.endsWith(':')) {
      section = line.slice(0, -1).toLowerCase();
      row = undefined;
    } else if (section && line.startsWith(' ') && trimmed) {
      const isNewRow = section !== 'options' || /^\s{2,6}-/.test(line);
      if (isNewRow) {
        const [name, description = ''] = trimmed.split(/\s{2,}/, 2);
        row = { name, description };
        help[section].push(row);
      } else if (row) {
        row.description = [row.description, trimmed].filter(Boolean).join(' ');
      } else {
        throw new Error(`Unexpected help continuation: ${line}`);
      }
    } else if (trimmed) {
      section = undefined;
      const exitStart = trimmed.indexOf('Exit codes: ');
      if (exitStart >= 0) {
        const intro = trimmed.slice(0, exitStart).trimEnd();
        if (intro) help.notes.push(intro);
        const entries = trimmed
          .slice(exitStart + 'Exit codes: '.length)
          .replace(/\.$/, '');
        help.exitCodes = entries.split(/,\s+(?=\d+\s)/).map((entry) => {
          const match = /^(\d+) (.+)$/.exec(entry);
          if (!match) throw new Error(`Unrecognized exit code: ${entry}`);
          return { name: match[1], description: match[2] };
        });
      } else {
        help.notes.push(trimmed);
      }
    }
  }
  if (!help.synopsis.startsWith('vsf') || help.options.length === 0) {
    throw new Error(`Unrecognized vsf help output:\n${text}`);
  }
  return { ...help, notes: help.notes.join('\n') };
}

export function collectHelp(call) {
  const root = parseHelp(call(['--help']));
  const entries = {};

  function collectSubcommands(parent, help) {
    for (const { name } of help.commands) {
      if (name === 'help') continue;
      const args = [...parent, name];
      const child = parseHelp(call([...args, '--help']));
      entries[args.join(' ')] = child;
      collectSubcommands(args, child);
    }
  }

  collectSubcommands([], root);
  return { root, entries };
}

function main() {
  const executable =
    process.env.VSF_CLI_BIN ??
    fileURLToPath(
      new URL(
        `../../target/debug/vsf${process.platform === 'win32' ? '.exe' : ''}`,
        import.meta.url,
      ),
    );
  const call = (args) =>
    execFileSync(executable, args, {
      encoding: 'utf8',
      env: { ...process.env, NO_COLOR: '1', LC_ALL: 'C', COLUMNS: '120' },
    });
  const version = call(['--version']).trim();
  const result = collectHelp(call);
  const destination = new URL('../src/data/cli-help.json', import.meta.url);
  const contents = JSON.stringify(result, null, 2) + '\n';
  if (process.argv.includes('--check')) {
    if (readFileSync(destination, 'utf8') !== contents) {
      throw new Error(
        'CLI help has drifted. Rebuild vsf and run npm run cli:generate.',
      );
    }
    console.log(
      `CLI help matches ${version} (${Object.keys(result.entries).length} commands).`,
    );
  } else {
    writeFileSync(destination, contents);
    console.log(
      `Generated CLI help from ${version} (${Object.keys(result.entries).length} commands).`,
    );
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
