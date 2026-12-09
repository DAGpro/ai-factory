// Shared harness helpers for the AI Factory spec regression suites.
import assert from 'node:assert/strict';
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
