import { Command } from 'commander';
import chalk from 'chalk';
import { checkSpecs, getSpecStatus, hashSpecFiles } from '../../core/spec.js';

interface SpecCommandOptions {
  json?: boolean;
  strict?: boolean;
  dir?: string;
}

/**
 * Register deterministic specification utilities (`ai-factory spec hash|check|status`).
 */
export function registerSpecCommands(program: Command): void {
  const spec = program
    .command('spec')
    .description('Deterministic helpers for modular Domain-Driven Specifications (paths.specs)');

  spec
    .command('hash [files...]')
    .description('Compute normalized LF SHA-256 digests for spec files (excluding Spec Changelog and volatile metadata)')
    .option('--dir <specsDir>', 'Override paths.specs directory')
    .option('--json', 'Print machine-readable JSON')
    .action(async (files: string[], options: SpecCommandOptions) => {
      try {
        const result = await hashSpecFiles(process.cwd(), files, options.dir);
        if (options.json) {
          console.log(JSON.stringify({ status: 'ok', ...result }, null, 2));
          return;
        }
        if (result.files.length === 0) {
          console.log(chalk.yellow('No active specification files found.'));
          return;
        }
        for (const entry of result.files) {
          console.log(`${entry.sha256}  ${entry.file}`);
        }
      } catch (err) {
        const message = (err as Error).message;
        if (options.json) {
          console.log(JSON.stringify({ status: 'error', error: message }, null, 2));
        } else {
          console.error(chalk.red(`[spec hash] ERROR: ${message}`));
        }
        process.exitCode = 1;
      }
    });

  spec
    .command('check [specsDir]')
    .description('Run deterministic read-only integrity, coverage, and plan-drift checks on paths.specs')
    .option('--dir <specsDir>', 'Override paths.specs directory')
    .option('--json', 'Print machine-readable JSON')
    .option('--strict', 'Treat warnings as failures')
    .action(async (specsDir: string | undefined, options: SpecCommandOptions) => {
      try {
        const report = await checkSpecs(process.cwd(), options.dir ?? specsDir);
        const failCount = report.findings.filter(f => f.level === 'fail').length;
        const warnCount = report.findings.filter(f => f.level === 'warn').length;
        const shouldFail = options.strict ? failCount + warnCount > 0 : failCount > 0;

        if (options.json) {
          console.log(JSON.stringify({
            ...report,
            status: shouldFail ? 'fail' : warnCount > 0 ? 'warn' : 'pass',
          }, null, 2));
        } else {
          console.log(chalk.bold(`Spec Audit (${report.specsDir})`));
          console.log(`Overview: status=${report.overviewStatus ?? 'missing'} version=${report.overviewVersion ?? 'n/a'}`);
          console.log(`Contexts: ${report.contexts.length} | Findings: ${failCount} fail, ${warnCount} warn`);
          for (const f of report.findings) {
            const label = f.level === 'fail' ? chalk.red('FAIL') : chalk.yellow('WARN');
            const loc = [f.file, f.id].filter(Boolean).join(' ');
            console.log(`${label} [${f.code}] ${loc ? `${loc}: ` : ''}${f.message}`);
          }
          if (report.findings.length === 0) {
            console.log(chalk.green('PASS No deterministic spec issues found.'));
          }
        }

        if (shouldFail) {
          process.exitCode = 1;
        }
      } catch (err) {
        const message = (err as Error).message;
        if (options.json) {
          console.log(JSON.stringify({ status: 'error', error: message }, null, 2));
        } else {
          console.error(chalk.red(`[spec check] ERROR: ${message}`));
        }
        process.exitCode = 1;
      }
    });

  spec
    .command('status [specsDir]')
    .description('Show read-only spec coverage counts and plan SHA-256 drift status')
    .option('--dir <specsDir>', 'Override paths.specs directory')
    .option('--json', 'Print machine-readable JSON')
    .action(async (specsDir: string | undefined, options: SpecCommandOptions) => {
      try {
        const report = await getSpecStatus(process.cwd(), options.dir ?? specsDir);
        if (options.json) {
          console.log(JSON.stringify(report, null, 2));
          return;
        }
        console.log(chalk.bold(`Spec Status (${report.specsDir})`));
        console.log(`Active: ${report.active ? 'yes' : 'no'} | Overview: ${report.overviewStatus ?? 'n/a'} v${report.overviewVersion ?? 'n/a'}`);
        for (const ctx of report.contexts) {
          console.log(
            `- ${ctx.slug} (${ctx.status}): MVP=${ctx.mvpCount}, EXT=${ctx.extensionPointCount}, Backlog=${ctx.backlogCount}, OutOfScope=${ctx.outOfScopeCount}, OpenQ=${ctx.openQuestionsCount}`,
          );
        }
        if (report.plans.length > 0) {
          console.log('Linked Plans:');
          for (const plan of report.plans) {
            console.log(`- ${plan.planFile} -> ${plan.specFile}: ${plan.state}`);
          }
        }
      } catch (err) {
        const message = (err as Error).message;
        if (options.json) {
          console.log(JSON.stringify({ status: 'error', error: message }, null, 2));
        } else {
          console.error(chalk.red(`[spec status] ERROR: ${message}`));
        }
        process.exitCode = 1;
      }
    });
}
