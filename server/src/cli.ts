import { PASSWORD_PROBLEM_TEXT, checkPasswordPolicy } from '@ki-firma/shared';
import { createInterface } from 'node:readline';
import { backupNow, pruneBackups } from './backup.ts';
import { createContext, type AppContext } from './context.ts';
import { loadEnv } from './env.ts';
import { AppError } from './errors.ts';

const USAGE = `KI-Firma Admin-CLI

  admin create <name>            Admin anlegen (Passwort wird abgefragt)
  admin reset-password <name>    Admin-Passwort neu setzen
  admin list                     Admins auflisten
  account create <name> [Anzeigename]
                                 Spieler-Account anlegen (muss Passwort beim 1. Login ändern)
  account list                   Spieler-Accounts auflisten
  backup now                     Sofort ein Datenbank-Backup erstellen

Im Container: docker compose exec ki-firma node dist/cli.js <befehl>`;

/** Reads one line from stdin; hides typing when stdin is a terminal. */
function ask(question: string, hidden: boolean): Promise<string> {
  const { stdin, stdout } = process;
  if (!stdin.isTTY) {
    // Piped input (scripts): read line by line.
    return new Promise((resolve) => {
      const rl = createInterface({ input: stdin });
      rl.once('line', (line) => {
        resolve(line); // before close(): the close handler below would resolve with ''
        rl.close();
      });
      rl.once('close', () => resolve(''));
    });
  }
  return new Promise((resolve) => {
    stdout.write(question);
    let input = '';
    stdin.setRawMode(hidden);
    stdin.resume();
    stdin.setEncoding('utf8');
    const onData = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off('data', onData);
          stdout.write('\n');
          return resolve(input);
        }
        if (ch === '\u0003') {
          stdout.write('\n');
          process.exit(130);
        }
        if (ch === '\u007f' || ch === '\b') input = input.slice(0, -1);
        else input += ch;
      }
    };
    stdin.on('data', onData);
  });
}

async function askNewPassword(): Promise<string> {
  for (;;) {
    const pw = await ask('Passwort: ', true);
    const problems = checkPasswordPolicy(pw);
    if (problems.length) {
      console.error(
        `Passwort zu schwach: ${problems.map((p) => PASSWORD_PROBLEM_TEXT[p]).join(', ')}`,
      );
      if (!process.stdin.isTTY) process.exit(1);
      continue;
    }
    if (process.stdin.isTTY && (await ask('Passwort wiederholen: ', true)) !== pw) {
      console.error('Die Passwörter stimmen nicht überein.');
      continue;
    }
    return pw;
  }
}

const fmt = (ms: number | null) => (ms ? new Date(ms).toLocaleString('de-DE') : '–');

async function run(ctx: AppContext, args: string[]): Promise<void> {
  const [group, cmd, name, ...rest] = args;
  const system = { type: 'system' as const, name: 'cli' };

  switch (`${group} ${cmd}`) {
    case 'admin create': {
      if (!name) throw new Error('Name fehlt: admin create <name>');
      const admin = await ctx.admins.create(name, await askNewPassword());
      ctx.audit({ actor: system, action: 'admin_created', target: admin.username });
      console.log(`Admin „${admin.username}“ angelegt.`);
      return;
    }
    case 'admin reset-password': {
      const admin = name && ctx.admins.byUsername(name);
      if (!admin) throw new Error(`Admin „${name ?? ''}“ nicht gefunden.`);
      await ctx.admins.setPassword(admin.id, await askNewPassword());
      ctx.adminSessions.destroyAllFor(admin.id);
      ctx.audit({ actor: system, action: 'admin_password_reset', target: admin.username });
      console.log(`Passwort von „${admin.username}“ gesetzt, alle Admin-Sitzungen beendet.`);
      return;
    }
    case 'admin list':
      for (const a of ctx.admins.list())
        console.log(`${a.username}\tletzter Login: ${fmt(a.lastLoginAt)}`);
      return;
    case 'account create': {
      if (!name) throw new Error('Name fehlt: account create <name> [Anzeigename]');
      const acc = await ctx.accounts.create(name, rest.join(' ') || name, await askNewPassword());
      ctx.audit({ actor: system, action: 'account_created', target: acc.username });
      console.log(
        `Account „${acc.username}“ angelegt. Passwortwechsel beim ersten Login ist Pflicht.`,
      );
      return;
    }
    case 'account list':
      for (const a of ctx.accounts.list()) {
        const flags = [
          a.isLocked && 'GESPERRT',
          a.mustChangePassword && 'Passwortwechsel offen',
        ].filter(Boolean);
        console.log(
          `${a.username}\t${a.displayName}\tletzter Login: ${fmt(a.lastLoginAt)}\t${flags.join(', ')}`,
        );
      }
      return;
    case 'backup now': {
      const file = await backupNow(ctx, 'manual');
      pruneBackups(ctx);
      ctx.audit({ actor: system, action: 'backup_created', target: file });
      console.log(`Backup erstellt: ${file}`);
      return;
    }
    default:
      console.log(USAGE);
      if (group && !['help', '--help', '-h'].includes(group)) process.exitCode = 2;
  }
}

const args = process.argv.slice(2);
if (args.length === 0 || ['help', '--help', '-h'].includes(args[0]!)) {
  console.log(USAGE);
} else {
  const ctx = createContext(loadEnv());
  try {
    await run(ctx, args);
  } catch (err) {
    if (err instanceof AppError) {
      console.error(`Fehler: ${err.message}${err.problems ? ` (${err.problems.join(', ')})` : ''}`);
    } else {
      console.error(`Fehler: ${(err as Error).message}`);
    }
    process.exitCode = 1;
  } finally {
    ctx.close();
  }
}
