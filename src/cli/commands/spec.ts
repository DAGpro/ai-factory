import { Command } from 'commander';
import chalk from 'chalk';
import {
  checkSpecs,
  getSpecStatus,
  hashSpecFiles,
  pinPlanSpecContext,
  traceSpecs,
} from '../../core/spec.js';

interface SpecCommandOptions {
  json?: boolean;
  strict?: boolean;
  dir?: string;
  format?: string;
  specs?: string[];
  context?: string[];
  dryRun?: boolean;
}

type SpecOutputFormat = 'text' | 'json' | 'github';

function escapeGithubAnnotation(text: string, isProperty = false): string {
  const escaped = text.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
  return isProperty ? escaped.replace(/:/g, '%3A').replace(/,/g, '%2C') : escaped;
}

function handleSpecCommandError(
  commandLabel: string,
  format: SpecOutputFormat,
  err: unknown,
  githubTitle?: string,
): void {
  const message = (err as Error).message;
  if (format === 'json') {
    console.log(JSON.stringify({ status: 'error', error: message }, null, 2));
  } else if (format === 'github') {
    console.log(`::error title=${escapeGithubAnnotation(githubTitle ?? `${commandLabel.replace(/\s+/g, '-')}-error`, true)}::${escapeGithubAnnotation(message)}`);
  } else {
    console.error(chalk.red(`[${commandLabel}] ERROR: ${message}`));
  }
  process.exitCode = 1;
}

function collectMultiOption(value: string, previous: string[] = []): string[] {
  return [...previous, value];
}

function normalizeMultiOption(values: string[] | undefined, optionName: string): string[] | undefined {
  if (!values || values.length === 0) return undefined;
  const items = values
    .flatMap(value => value.split(','))
    .map(item => item.trim())
    .filter(Boolean);
  if (items.length === 0) {
    throw new Error(`Option ${optionName} requires at least one non-empty value.`);
  }
  return items;
}

function resolveSpecsDirInput(dirOption?: string, positionalDir?: string): string | undefined {
  if (dirOption !== undefined) {
    if (dirOption.trim() === '') {
      throw new Error('Option --dir requires a non-empty specification directory path.');
    }
    return dirOption;
  }
  if (positionalDir !== undefined) {
    if (positionalDir.trim() === '') {
      throw new Error('Specification directory argument must be non-empty.');
    }
    return positionalDir;
  }
  return undefined;
}

/**
 * Register deterministic specification utilities (`ai-factory spec hash|check|status|trace|pin`).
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
        const result = await hashSpecFiles(process.cwd(), files, resolveSpecsDirInput(options.dir));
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
        handleSpecCommandError('spec hash', options.json ? 'json' : 'text', err);
      }
    });

  spec
    .command('check [specsDir]')
    .description('Run deterministic read-only integrity, coverage, and plan-drift checks on paths.specs')
    .option('--dir <specsDir>', 'Override paths.specs directory')
    .option('--json', 'Print machine-readable JSON')
    .option('--format <format>', 'Output format: text, json, or github')
    .option('--strict', 'Treat warnings as failures')
    .action(async (specsDir: string | undefined, options: SpecCommandOptions) => {
      const rawFormat = options.format?.toLowerCase();
      const format: SpecOutputFormat = options.json
        ? 'json'
        : rawFormat === 'github' || rawFormat === 'json'
          ? rawFormat
          : 'text';
      try {
        if (rawFormat !== undefined && rawFormat !== 'text' && rawFormat !== 'json' && rawFormat !== 'github') {
          throw new Error(`Unsupported --format "${options.format}" (expected text, json, or github).`);
        }
        if (options.json && rawFormat !== undefined && rawFormat !== 'json') {
          throw new Error(`Cannot combine --json with --format "${options.format}".`);
        }

        const report = await checkSpecs(process.cwd(), resolveSpecsDirInput(options.dir, specsDir));
        const failCount = report.findings.filter(f => f.level === 'fail').length;
        const warnCount = report.findings.filter(f => f.level === 'warn').length;
        const shouldFail = options.strict ? failCount + warnCount > 0 : failCount > 0;

        if (format === 'json') {
          console.log(JSON.stringify({
            ...report,
            status: shouldFail ? 'fail' : warnCount > 0 ? 'warn' : 'pass',
          }, null, 2));
        } else if (format === 'github') {
          for (const f of report.findings) {
            const level = f.level === 'fail' || options.strict ? 'error' : 'warning';
            const props: string[] = [];
            if (f.file) props.push(`file=${escapeGithubAnnotation(f.file, true)}`);
            props.push(`title=${escapeGithubAnnotation(f.code, true)}`);
            const meta = props.length > 0 ? ` ${props.join(',')}` : '';
            const prefix = f.id ? `[${f.id}] ` : '';
            console.log(`::${level}${meta}::${escapeGithubAnnotation(`${prefix}${f.message}`)}`);
          }
          if (report.findings.length === 0) {
            console.log(
              `::notice title=spec-check::PASS (${escapeGithubAnnotation(report.specsDir)}): ${report.contexts.length} context(s) verified.`,
            );
          }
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
        handleSpecCommandError('spec check', format, err, 'spec-check-error');
      }
    });

  spec
    .command('status [specsDir]')
    .description('Show read-only spec coverage counts and plan SHA-256 drift status')
    .option('--dir <specsDir>', 'Override paths.specs directory')
    .option('--json', 'Print machine-readable JSON')
    .action(async (specsDir: string | undefined, options: SpecCommandOptions) => {
      try {
        const report = await getSpecStatus(process.cwd(), resolveSpecsDirInput(options.dir, specsDir));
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
        handleSpecCommandError('spec status', options.json ? 'json' : 'text', err);
      }
    });

  spec
    .command('trace [specsDir]')
    .description('Build CAP -> REQ/INV/NFR/EXT -> AC -> Plan Tasks coverage matrix')
    .option('--dir <specsDir>', 'Override paths.specs directory')
    .option('--json', 'Print machine-readable JSON')
    .option('--strict', 'Exit non-zero when MVP/EXT coverage is incomplete or scope leaks into plans')
    .action(async (specsDir: string | undefined, options: SpecCommandOptions) => {
      try {
        const report = await traceSpecs(process.cwd(), resolveSpecsDirInput(options.dir, specsDir), { strict: options.strict });
        const missingRequiredSpecs = !report.active && report.specPolicy === 'required';

        if (options.json) {
          console.log(JSON.stringify(report, null, 2));
        } else {
          console.log(chalk.bold(`Spec Traceability Matrix (${report.specsDir})`));
          if (!report.active) {
            if (missingRequiredSpecs) {
              const label = options.strict ? chalk.red('FAIL') : chalk.yellow('WARN');
              console.log(
                `${label} [spec-missing] Active modular specifications are required by workflow.spec_policy: required.`,
              );
            } else {
              console.log(chalk.yellow('No active modular specifications found.'));
            }
          } else {
            for (const cap of report.capabilities) {
              const planInfo = cap.leakedInPlans.length > 0
                ? `LEAKED(${cap.leakedInPlans.join(', ')})`
                : cap.plans.length > 0
                  ? cap.plans.join(', ')
                  : '—';
              console.log(
                `- ${cap.capId} [${cap.statusTag ?? 'unknown'}] (${cap.coverage}): Reqs=${cap.linkedReqs.length}, ACs=${cap.linkedAcs.length}, Plans=${planInfo}`,
              );
            }
            console.log(
              `Summary: total=${report.summary.total}, mvpCovered=${report.summary.mvpCovered}, mvpPartial=${report.summary.mvpPartial}, mvpUnlinked=${report.summary.mvpUnlinked}, extCovered=${report.summary.extCovered}, extReserved=${report.summary.extReserved}, extUnlinked=${report.summary.extUnlinked}, leaked=${report.summary.leaked}`,
            );
            if (report.orphanAcs.length > 0) {
              console.log(chalk.yellow(`Orphan ACs: ${report.orphanAcs.join(', ')}`));
            }
          }
        }

        if (options.strict && report.hasGaps) {
          process.exitCode = 1;
        }
      } catch (err) {
        handleSpecCommandError('spec trace', options.json ? 'json' : 'text', err);
      }
    });

  spec
    .command('pin <planPath>')
    .description('Deterministically generate or refresh ## Spec Context (versions, statuses, normalized SHA-256) in a plan')
    .option('--dir <specsDir>', 'Override paths.specs directory')
    .option('--specs <files>', 'Explicit spec file paths to pin (comma-separated or repeatable)', collectMultiOption, [])
    .option('--context <contexts>', 'Context slugs or IDs to pin alongside 00-overview.md (comma-separated or repeatable)', collectMultiOption, [])
    .option('--dry-run', 'Preview generated ## Spec Context without modifying the plan file')
    .option('--json', 'Print machine-readable JSON')
    .action(async (planPath: string, options: SpecCommandOptions) => {
      try {
        const report = await pinPlanSpecContext(process.cwd(), planPath, {
          specs: normalizeMultiOption(options.specs, '--specs'),
          contexts: normalizeMultiOption(options.context, '--context'),
          specsDirOverride: resolveSpecsDirInput(options.dir),
          dryRun: options.dryRun,
        });
        if (options.json) {
          console.log(JSON.stringify({ status: 'ok', ...report }, null, 2));
          return;
        }
        const actionLabel = report.dryRun
          ? 'Dry-run: would pin'
          : report.updated
            ? 'Pinned'
            : 'Already up to date:';
        console.log(
          chalk.green(`${actionLabel} ${report.pinned.length} spec(s) in ${report.planFile}:`),
        );
        for (const p of report.pinned) {
          console.log(`- ${p.file} (${p.version}, ${p.status}, ${p.sha256.slice(0, 12)}...)`);
        }
        for (const item of report.skipped) {
          console.log(chalk.yellow(`WARN [spec-pin-skipped] Skipped "${item.file}" (${item.reason}).`));
        }
      } catch (err) {
        handleSpecCommandError('spec pin', options.json ? 'json' : 'text', err);
      }
    });
}
