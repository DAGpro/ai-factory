// Shared harness helpers for the AI Factory spec regression suites.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import Ajv2020 from 'ajv/dist/2020.js';

const validatorCache = new WeakMap();

function getValidator(schemaNode, defs) {
  let byDefs = validatorCache.get(defs);
  if (!byDefs) {
    byDefs = new Map();
    validatorCache.set(defs, byDefs);
  }
  const key = JSON.stringify(schemaNode);
  let validate = byDefs.get(key);
  if (!validate) {
    const ajv = new Ajv2020({ allErrors: true, strict: false, validateFormats: false });
    validate = ajv.compile({
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      $defs: defs,
      ...schemaNode,
    });
    byDefs.set(key, validate);
  }
  return validate;
}

/**
 * Validate a value against a schema node (usually a `$defs/<Name>` entry) with Ajv
 * (JSON Schema draft 2020-12), resolving `$ref` against the provided `$defs`.
 */
export function assertMatchesSchema(value, schemaNode, defs, label) {
  const validate = getValidator(schemaNode, defs);
  if (!validate(value)) {
    assert.fail(`${label}: ${JSON.stringify(validate.errors)}`);
  }
}

/**
 * Build an in-process spec CLI runner that captures stdout/stderr and the exit code
 * without spawning a child process (so tests run fast and keep cwd isolation).
 */
export function createSpecCliRunner({ Command, registerSpecCommands }) {
  return async (cwd, args) => {
    const prevCwd = process.cwd();
    const prevLog = console.log;
    const prevError = console.error;
    const prevExitCode = process.exitCode;
    const stdoutLines = [];
    const stderrLines = [];
    process.exitCode = undefined;
    console.log = (...parts) => stdoutLines.push(parts.map(String).join(' '));
    console.error = (...parts) => stderrLines.push(parts.map(String).join(' '));
    try {
      process.chdir(cwd);
      const program = new Command();
      program.exitOverride();
      registerSpecCommands(program);
      await program.parseAsync(['node', 'ai-factory', 'spec', ...args]);
      return {
        status: process.exitCode ?? 0,
        stdout: `${stdoutLines.join('\n')}${stdoutLines.length ? '\n' : ''}`,
        stderr: `${stderrLines.join('\n')}${stderrLines.length ? '\n' : ''}`,
      };
    } finally {
      process.chdir(prevCwd);
      console.log = prevLog;
      console.error = prevError;
      process.exitCode = prevExitCode;
    }
  };
}

/**
 * Create the standard `.ai-factory/specs` + `.ai-factory/plans` fixture layout.
 */
export function ensureSpecProject(projectDir) {
  ensureSpecsDir(projectDir);
  ensurePlansDir(projectDir);
  return projectDir;
}

export function ensureSpecsDir(projectDir) {
  fs.mkdirSync(path.join(projectDir, '.ai-factory/specs'), { recursive: true });
  return projectDir;
}

export function ensurePlansDir(projectDir) {
  fs.mkdirSync(path.join(projectDir, '.ai-factory/plans'), { recursive: true });
  return projectDir;
}

function writeUnder(projectDir, relPath, content) {
  const target = path.join(projectDir, relPath);
  fs.writeFileSync(target, content);
  return target;
}

export function writeSpecFile(projectDir, fileName, content) {
  return writeUnder(projectDir, path.join('.ai-factory/specs', fileName), content);
}

export function writePlanFile(projectDir, fileName, content) {
  return writeUnder(projectDir, path.join('.ai-factory/plans', fileName), content);
}

export function writeRoadmap(projectDir, content) {
  return writeUnder(projectDir, '.ai-factory/ROADMAP.md', content);
}

export function writeConfig(projectDir, content) {
  return writeUnder(projectDir, '.ai-factory/config.yaml', content);
}

/**
 * Every spec-aware skill must authorize both hashing entrypoints: the CLI and the bundled helper.
 */
export function assertSkillAuthorizesSpecTooling(skillName, source) {
  const specHashAllowances = [...source.matchAll(/Bash\(node ([^)\n]*spec-hash\.mjs \*)\)/g)].map(m => m[1]);
  assert.ok(
    /Bash\(ai-factory spec [^)]*\)/.test(source) &&
      !source.includes('Bash(node *spec-hash.mjs*)') &&
      (source.includes('Bash(node "{{skills_dir}}/aif-roadmap/references/spec-hash.mjs" *)') ||
        source.includes('Bash(node {{skills_dir}}/aif-roadmap/references/spec-hash.mjs *)')) &&
      specHashAllowances.every(allowance => allowance.includes('{{skills_dir}}')),
    `${skillName} must authorize ai-factory spec and {{skills_dir}}-anchored spec-hash.mjs only (no cwd-relative execution)`,
  );
}
