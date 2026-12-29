import { Command } from 'commander';
import path from 'path';
import { pathToFileURL } from 'url';
import { initCommand } from './commands/init.js';
import { updateCommand } from './commands/update.js';
import { upgradeCommand } from './commands/upgrade.js';
import { auditArtifactsCommand } from './commands/audit-artifacts.js';
import { dispatchCommand } from './commands/dispatch.js';
import { registerInstructionCommands } from './commands/instructions.js';
import { commandsCommand } from './commands/commands.js';
import { registerCompletionHookCommands } from './commands/completion-hook.js';
import { worktreeCheckCommand } from './commands/worktree-check.js';
import { registerSwarmCommands } from './commands/swarm.js';
import { extensionAddCommand, extensionRemoveCommand, extensionListCommand, extensionUpdateCommand } from './commands/extension.js';
import { getCurrentVersion, loadConfig } from '../core/config.js';
import { loadAllExtensions } from '../core/extensions.js';
import { sanitizeTerminalLine } from '../utils/text.js';

const program = new Command();

program
  .name('ai-factory')
  .description('CLI tool for automating AI agent context setup')
  .version(getCurrentVersion());

program
  .command('dispatch <phase>')
  .description('Resolve the agent/model for a loop phase and switch or spawn it')
  .option('--prompt <text>', 'Instruction passed to the target agent (fills {prompt})')
  .option('--print', 'Force manual mode: print instructions, never spawn')
  .option('--json', 'Emit one dispatcher result on stdout; send child output to stderr')
  .action(dispatchCommand);

program
  .command('init')
  .description('Initialize ai-factory in current project')
  .option('--agents <agents>', 'Comma-separated list of agents (e.g. claude,codex,codex-app,cursor,chatgpt,openrouter)')
  .option('--mcp <servers>', 'Comma-separated list of MCP servers (e.g. github,playwright,postgres,filesystem,chrome-devtools)')
  .option('--skills <skills>', 'Comma-separated list of skills or "all" for all skills (default: all)')
  .option('--no-skills', 'Skip installing base skills')
  .option('--symlinks', 'Share identical skills in .agents/skills using symlinks')
  .option('--no-symlinks', 'Install independent skill copies')
  .option('--config', 'Create default .ai-factory/config.yaml from template')
  .action(initCommand);

program
  .command('update')
  .description('Update installed skills to latest version')
  .option('--force', 'Force extension refresh and clean reinstall of currently installed base skills')
  .action(updateCommand);

program
  .command('upgrade')
  .description('Upgrade from v1 to v2 (removes old-format skills, installs new)')
  .action(upgradeCommand);

program
  .command('audit-artifacts [paths...]')
  .description('Audit artifact frontmatter links and traceability metadata')
  .option('--json', 'Print machine-readable JSON')
  .option('--strict', 'Treat warnings as failures')
  .action(auditArtifactsCommand);

const ext = program
  .command('extension')
  .description('Manage extensions');

registerInstructionCommands(program);
registerCompletionHookCommands(program);
registerSwarmCommands(program);

program.command('commands [directories...]')
  .description('Catalog declared project commands without executing project code')
  .option('--json', 'Print the same catalog as machine-readable JSON')
  .option('--mapping <file>', 'Read explicit commands from an existing project-owned JSON file')
  .allowExcessArguments(false)
  .action(commandsCommand);

program.command('worktree-check [checkouts...]')
  .description('Diagnose static runtime-resource conflicts between existing checkouts without launching environments')
  .option('--json', 'Print the same diagnostic as machine-readable JSON')
  .option('--mapping <file>', 'Read runtimeResources from this existing project-relative JSON file in each checkout')
  .addHelpText('after', '\nIncomplete coverage is expected for full stacks; isolation is always unverified.')
  .allowExcessArguments(false)
  .action(worktreeCheckCommand);

ext
  .command('add <source>')
  .allowExcessArguments(false)
  .description('Install extension from npm package, git URL, or local path')
  .action(extensionAddCommand);

ext
  .command('remove <name>')
  .description('Remove an installed extension')
  .action(extensionRemoveCommand);

ext
  .command('list')
  .description('List installed extensions')
  .action(extensionListCommand);

ext
  .command('update [name]')
  .description('Update extension(s) from their sources')
  .option('--force', 'Force refresh even if version unchanged')
  .action(extensionUpdateCommand);

async function loadExtensionCommands(): Promise<void> {
  try {
    const projectDir = process.cwd();
    const config = await loadConfig(projectDir);
    if (!config?.extensions?.length) return;

    const registeredNames = config.extensions.map(e => e.name);
    const extensions = await loadAllExtensions(projectDir, registeredNames, {
      tolerant: true,
      onError: (name, error) => {
        console.error(`Warning: Skipping invalid extension "${sanitizeTerminalLine(name)}": ${sanitizeTerminalLine(error.message)}`);
      },
    });
    for (const { dir, manifest } of extensions) {
      if (!manifest.commands?.length) continue;
      for (const cmd of manifest.commands) {
        try {
          const modulePath = pathToFileURL(path.resolve(dir, cmd.module)).href;
          const mod = await import(modulePath);
          if (typeof mod.register === 'function') {
            mod.register(program);
          }
        } catch (err) {
          console.error(`Warning: Failed to load command "${sanitizeTerminalLine(cmd.name)}" from extension "${sanitizeTerminalLine(manifest.name)}": ${sanitizeTerminalLine((err as Error).message)}`);
        }
      }
    }
  } catch (err) {
    console.error(`Warning: Failed to load extension commands: ${sanitizeTerminalLine((err as Error).message)}`);
  }
}

// Commands that must never import project extension modules (discovery, spec checks,
// completion hooks); the list has to stay in sync with command registration below.
const BUILTIN_EXTENSION_FREE_COMMANDS = new Set([
  'audit-artifacts',
  'commands',
  'worktree-check',
  'completion-hook',
  'swarm',
  'extension',
]);
const builtinCommandNames = new Set<string>(['help']);
for (const cmd of program.commands) {
  builtinCommandNames.add(cmd.name());
  for (const alias of cmd.aliases()) {
    builtinCommandNames.add(alias);
  }
}
const argv = process.argv.slice(2);
const doubleDashIndex = argv.indexOf('--');
const cliFlagsAndArgs = doubleDashIndex >= 0 ? argv.slice(0, doubleDashIndex) : argv;
const positionalArgs = cliFlagsAndArgs.filter(argument => !argument.startsWith('-'));
const invokedSubcommand = positionalArgs[0] ?? '';
const helpTarget = invokedSubcommand === 'help' ? (positionalArgs[1] ?? '') : '';
const isKnownRootOrBuiltin =
  invokedSubcommand === '' ||
  builtinCommandNames.has(invokedSubcommand) ||
  BUILTIN_EXTENSION_FREE_COMMANDS.has(invokedSubcommand);
const isVersionFlag = isKnownRootOrBuiltin && cliFlagsAndArgs.some(argument => ['-V', '--version'].includes(argument));
const isHelpFlag = cliFlagsAndArgs.some(argument => ['-h', '--help'].includes(argument));
const isHelpForExtensionCommand =
  invokedSubcommand === 'help' &&
  helpTarget !== '' &&
  !builtinCommandNames.has(helpTarget) &&
  !BUILTIN_EXTENSION_FREE_COMMANDS.has(helpTarget);
// Root help/version and built-in command help/execution must never execute extension code;
// extension subcommands load even with `--help`/`-h` or `help <ext-cmd>` so their help works.
const skipExtensionsForInvocation =
  argv.length === 0 ||
  invokedSubcommand === '' ||
  (invokedSubcommand === 'help' && !isHelpForExtensionCommand) ||
  isVersionFlag ||
  BUILTIN_EXTENSION_FREE_COMMANDS.has(invokedSubcommand) ||
  (invokedSubcommand !== 'help' && builtinCommandNames.has(invokedSubcommand));
// Await async actions so a rejected command surfaces as one clean error line instead of an
// unhandled rejection with a raw Node stack (e.g. an invalid MCP settings JSON file).
// Extension command loading already reports its own failures as warnings inside the handler.
try {
  if (!skipExtensionsForInvocation) {
    if (isHelpFlag && process.env.LOG_LEVEL?.toLowerCase() === 'debug') {
      console.error('[FIX] Loading extension commands for extension help request', { invokedSubcommand });
    }
    await loadExtensionCommands();
  }
  await program.parseAsync();
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`Error: ${sanitizeTerminalLine(message)}`);
  if (error instanceof Error && error.stack && process.env.LOG_LEVEL?.toLowerCase() === 'debug') {
    console.error(error.stack);
  }
  process.exitCode = 1;
}
