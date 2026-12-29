import { applyExtensionToolPermissions, captureToolPermissionBases, restoreToolPermissionBases } from '../../core/tool-permissions.js';
import chalk from 'chalk';
import path from 'path';
import { hydrateAgentFileSources, loadConfig, saveConfig, type AiFactoryConfig, type ExtensionRecord } from '../../core/config.js';
import { hydrateProjectAgentRegistry } from '../../core/agents.js';
import { prepareSkillTargets, withSkillProjectLock } from '../../core/skills-migration.js';
import {
  resolveExtension,
  removeExtensionFiles,
  getExtensionsDir,
  loadInstalledExtensionManifest,
  loadAllExtensions,
  type InstalledExtensionManifest,
} from '../../core/extensions.js';
import { assertExtensionMcpSettingsRemovable, getConfiguredMcpServerKeys, removeExtensionMcpServers } from '../../core/mcp.js';
import { sanitizeTerminalLine } from '../../utils/text.js';
import {
  collectTrackedExtensionAgentFileTargets,
  removeSkillsForAllAgents,
  collectReplacedSkills,
  collectManifestAgentFileTargets,
  removeAgentFilesForAllAgentsByTargets,
  removeExtensionAgentFilesForAllAgents,
  pruneAgentFileSources,
  pruneInstalledAgentFiles,
  pruneManagedAgentFiles,
  resolveManifestMcpServersForRemoval,
  restoreBaseSkills,
  stripInjectionsForAllAgents,
  removeCustomSkillsForAllAgents,
  commitResolvedExtension,
  refreshExtensions,
  getManifestRuntimeIds,
  assertNoConfiguredRuntimeOrphans,
} from '../../core/extension-ops.js';

async function loadInstalledExtensionsTolerantly(
  projectDir: string,
  records: readonly ExtensionRecord[],
): Promise<{
  valid: InstalledExtensionManifest[];
  validRecords: ExtensionRecord[];
  errors: Map<string, string>;
}> {
  const valid: InstalledExtensionManifest[] = [];
  const validRecords: ExtensionRecord[] = [];
  const errors = new Map<string, string>();
  for (const record of records) {
    try {
      const loaded = await loadAllExtensions(projectDir, [record.name]);
      valid.push(...loaded);
      validRecords.push(record);
    } catch (error) {
      errors.set(record.name, (error as Error).message);
    }
  }
  return { valid, validRecords, errors };
}

async function loadHydratedExtensionConfigWithResult(
  projectDir: string,
  options: { showInitHint?: boolean; tolerant?: boolean } = {},
): Promise<{
  config: AiFactoryConfig;
  tolerantResult?: Awaited<ReturnType<typeof loadInstalledExtensionsTolerantly>>;
}> {
  const config = await loadConfig(projectDir);
  if (!config) {
    console.log(chalk.red('Error: No .ai-factory.json found.'));
    if (options.showInitHint) {
      console.log(chalk.dim('Run "ai-factory init" to set up your project first.'));
    }
    process.exit(1);
  }

  const extensions = config.extensions ?? [];
  if (options.tolerant) {
    const tolerantResult = await loadInstalledExtensionsTolerantly(projectDir, extensions);
    await hydrateProjectAgentRegistry(projectDir, {
      extensionNames: tolerantResult.valid.map(entry => entry.manifest.name),
    });
    return { config, tolerantResult };
  }
  await hydrateProjectAgentRegistry(projectDir, {
    extensionNames: extensions.map(extension => extension.name),
  });
  return { config };
}

async function loadHydratedExtensionConfig(
  projectDir: string,
  options: { showInitHint?: boolean; tolerant?: boolean } = {},
): Promise<AiFactoryConfig> {
  return (await loadHydratedExtensionConfigWithResult(projectDir, options)).config;
}

export async function extensionAddCommand(source: string): Promise<void> {
  return withSkillProjectLock(process.cwd(), () => extensionAddLocked(source));
}

async function extensionAddLocked(source: string): Promise<void> {
  const projectDir = process.cwd();

  console.log(chalk.bold.blue('\n🏭 AI Factory - Install Extension\n'));

  const config = await loadHydratedExtensionConfig(projectDir, { showInitHint: true });

  console.log(chalk.dim(`Installing from: ${source}\n`));

  try {
    const resolved = await resolveExtension(projectDir, source);

    try {
      const { manifest } = await commitResolvedExtension(projectDir, {
        config,
        source,
        resolved,
        log: (level, message) => {
          const safeMessage = sanitizeTerminalLine(message);
          if (level === 'warn') {
            console.log(chalk.yellow(`⚠ ${safeMessage}`));
          } else {
            console.log(chalk.green(`✓ ${safeMessage}`));
          }
        },
      });
      await saveConfig(projectDir, config);

      console.log(chalk.green(`✓ Extension "${sanitizeTerminalLine(manifest.name)}" v${sanitizeTerminalLine(manifest.version)} installed`));
      if (manifest.agents?.length) {
        console.log(chalk.dim(`  Agents provided: ${manifest.agents.map(agent => sanitizeTerminalLine(agent.displayName)).join(', ')}`));
      }
      if (manifest.commands?.length) {
        console.log(chalk.dim(`  Commands provided: ${manifest.commands.map(command => sanitizeTerminalLine(command.name)).join(', ')}`));
      }
      if (manifest.skills?.length) {
        console.log(chalk.dim(`  Skills provided: ${manifest.skills.map(skill => sanitizeTerminalLine(skill)).join(', ')}`));
      }
      console.log('');
    } finally {
      await resolved.cleanup();
    }
  } catch (error) {
    console.log(chalk.red(`Error installing extension: ${sanitizeTerminalLine((error as Error).message)}`));
    process.exit(1);
  }
}

export async function extensionRemoveCommand(name: string): Promise<void> {
  return withSkillProjectLock(process.cwd(), () => extensionRemoveLocked(name));
}

async function extensionRemoveLocked(name: string): Promise<void> {
  const projectDir = process.cwd();

  console.log(chalk.bold.blue('\n🏭 AI Factory - Remove Extension\n'));

  const { config, tolerantResult } = await loadHydratedExtensionConfigWithResult(projectDir, { tolerant: true });
  const extensions = config.extensions ?? [];
  const index = extensions.findIndex(e => e.name === name);

  if (index < 0) {
    console.log(chalk.red(`Extension "${sanitizeTerminalLine(name)}" is not installed.`));
    process.exit(1);
  }

  // loadHydratedExtensionConfigWithResult always populates tolerantResult when tolerant: true.
  const { valid: validInstalledExtensions, validRecords, errors: manifestErrors } = tolerantResult!;
  const manifestError = manifestErrors.get(name);
  if (manifestError) {
    console.log(
      chalk.yellow(
        `⚠ Warning: Extension "${sanitizeTerminalLine(name)}" has an invalid manifest (${sanitizeTerminalLine(manifestError)}); removing recorded state.`,
      ),
    );
  }
  const tolerantConfig: AiFactoryConfig = { ...config, extensions: validRecords };
  await prepareSkillTargets(projectDir, tolerantConfig);
  config.agents = tolerantConfig.agents;
  await hydrateAgentFileSources(projectDir, config, { installedExtensions: validInstalledExtensions });

  const permissionBases = await captureToolPermissionBases(projectDir, config.agents, extensions, { tolerant: true });

  try {
    const extensionDir = path.join(getExtensionsDir(projectDir), name);
    const manifest = validInstalledExtensions.find(entry => entry.manifest.name === name)?.manifest ?? null;
    const extRecord = extensions[index];
    assertNoConfiguredRuntimeOrphans(config, getManifestRuntimeIds(manifest), name, 'remove');
    if (manifest?.mcpServers?.length && extRecord.ownedMcpServers) {
      // Fail before removing skills/agents so a corrupt or unreadable MCP settings file never
      // leaves the extension half-removed on disk while still registered in .ai-factory.json.
      const agentsWithOwnedMcp = config.agents.filter(
        agent => (extRecord.ownedMcpServers?.[agent.id]?.length ?? 0) > 0,
      );
      if (agentsWithOwnedMcp.length > 0) {
        await assertExtensionMcpSettingsRemovable(projectDir, agentsWithOwnedMcp);
      }
    }

    const trackedAgentFileTargets = manifest?.agentFiles?.length
      ? collectManifestAgentFileTargets(manifest)
      : collectTrackedExtensionAgentFileTargets(config.agents, name);

    if (Array.from(trackedAgentFileTargets.values()).some(targets => targets.length > 0)) {
      const removedAgentFiles = manifest?.agentFiles?.length
        ? await removeExtensionAgentFilesForAllAgents(projectDir, config.agents, manifest)
        : await removeAgentFilesForAllAgentsByTargets(projectDir, config.agents, trackedAgentFileTargets);
      pruneInstalledAgentFiles(config.agents, trackedAgentFileTargets);
      pruneAgentFileSources(config.agents, trackedAgentFileTargets);
      pruneManagedAgentFiles(config.agents, trackedAgentFileTargets);
      for (const [agentId, files] of removedAgentFiles) {
        if (files.length > 0) {
          console.log(chalk.green(`✓ Agent files removed for ${agentId}: ${sanitizeTerminalLine(files.join(', '))}`));
        }
      }
    }

    // Strip injections before removing files
    await stripInjectionsForAllAgents(projectDir, config.agents, name, manifest);

    // Remove replacement skills (installed under base names)
    if (extRecord.replacedSkills?.length) {
      const removed = await removeSkillsForAllAgents(projectDir, config.agents, extRecord.replacedSkills);
      for (const [agentId, skills] of removed) {
        if (skills.length > 0) {
          console.log(chalk.green(`✓ Replacement skills removed for ${agentId}: ${sanitizeTerminalLine(skills.join(', '))}`));
        }
      }
    }

    // Remove extension custom skills
    if (manifest) {
      const removed = await removeCustomSkillsForAllAgents(projectDir, config.agents, manifest);
      for (const [agentId, skills] of removed) {
        if (skills.length > 0) {
          console.log(chalk.green(`✓ Skills removed for ${agentId}: ${sanitizeTerminalLine(skills.join(', '))}`));
        }
      }
    }

    // Restore base skills if no other extension replaces them
    if (extRecord.replacedSkills?.length) {
      const stillReplaced = collectReplacedSkills(extensions, name);
      const restored = await restoreBaseSkills(projectDir, config.agents, extRecord.replacedSkills, stillReplaced);
      if (restored.length > 0) {
        console.log(chalk.green(`✓ Restored base skills: ${sanitizeTerminalLine(restored.join(', '))}`));
      }
    }

    // Remove only extension-owned MCP servers (resolve file templates before deleting the extension directory)
    const remainingManifests = validInstalledExtensions.filter(entry => entry.manifest.name !== name);
    const remainingDeclaredKeys = new Set<string>();
    for (const { manifest: otherManifest } of remainingManifests) {
      for (const server of otherManifest.mcpServers ?? []) {
        remainingDeclaredKeys.add(server.key);
      }
    }
    if (manifest?.mcpServers?.length) {
      if (!extRecord.ownedMcpServers) {
        // Legacy 2.x records did not track which MCP servers the extension created:
        // template equality alone cannot prove ownership, so never auto-delete them.
        const keys = manifest.mcpServers
          .map(server => server.key)
          .filter(key => !remainingDeclaredKeys.has(key));
        if (keys.length > 0) {
          console.log(
            chalk.yellow(
              `⚠ Extension "${sanitizeTerminalLine(name)}" has no recorded MCP ownership (legacy install); preserving MCP server(s): ${sanitizeTerminalLine(keys.join(', '))}. Remove unused entries manually if needed.`,
            ),
          );
        }
      } else {
        const mcpServers = await resolveManifestMcpServersForRemoval(extensionDir, manifest.mcpServers);
        const declaredKeys = mcpServers.map(server => server.key).filter(key => !remainingDeclaredKeys.has(key));
        for (const agent of config.agents) {
          const ownedKeys = new Set(extRecord.ownedMcpServers[agent.id] ?? []);
          const agentPreservedKeys = new Set<string>();
          const serversToRemove = mcpServers.filter(server =>
            !remainingDeclaredKeys.has(server.key) && ownedKeys.has(server.key),
          );
          if (serversToRemove.length > 0) {
            await removeExtensionMcpServers(projectDir, agent.id, serversToRemove, {
              onPreserved: key => {
                agentPreservedKeys.add(key);
                console.log(chalk.yellow(`⚠ Preserving user-modified MCP server "${sanitizeTerminalLine(key)}" for ${agent.id}`));
              },
            });
          }
          // Declared servers that survive removal without extension ownership (pre-existing
          // identical entries are never recorded as owned) must be surfaced per agent,
          // regardless of whether other servers were removed or preserved.
          if (declaredKeys.length === 0) continue;
          let configuredKeys: string[] = [];
          try {
            configuredKeys = await getConfiguredMcpServerKeys(projectDir, agent.id);
          } catch {
            // Settings unreadable for an agent without owned keys: removal already validated
            // owned paths, so skip the advisory warning rather than abort the uninstall.
            continue;
          }
          const configuredSet = new Set(configuredKeys);
          const leftover = declaredKeys.filter(key => configuredSet.has(key) && !agentPreservedKeys.has(key));
          if (leftover.length > 0) {
            console.log(
              chalk.yellow(
                `⚠ MCP server(s) declared by "${sanitizeTerminalLine(name)}" remain configured for ${agent.id} but are not recorded as extension-owned (${sanitizeTerminalLine(leftover.join(', '))}); they may be user-owned. Remove unused entries manually if needed.`,
              ),
            );
          }
        }
      }
    } else if (extRecord.ownedMcpServers) {
      // Without a valid manifest we cannot compare templates against user edits:
      // preserve MCP servers and ask the user to remove unused entries manually.
      for (const agent of config.agents) {
        const keys = (extRecord.ownedMcpServers[agent.id] ?? []).filter(key => !remainingDeclaredKeys.has(key));
        if (keys.length > 0) {
          console.log(
            chalk.yellow(
              `⚠ Cannot verify unmodified MCP configuration for ${agent.id} without a valid manifest; preserving MCP server(s): ${sanitizeTerminalLine(keys.join(', '))}. Remove unused entries manually if needed.`,
            ),
          );
        }
      }
    }

    await removeExtensionFiles(projectDir, name);

    extensions.splice(index, 1);
    config.extensions = extensions;
    await applyExtensionToolPermissions(projectDir, config.agents, remainingManifests.map(({ manifest: other }) => ({
      ...other, toolPermissions: other.toolPermissions?.filter(permission => extRecord.replacedSkills?.includes(permission.target)),
    })));
    await restoreToolPermissionBases(
      projectDir,
      config.agents,
      permissionBases,
      extensions.filter(record => record.name !== name),
      { tolerant: true },
    );
    await saveConfig(projectDir, config);

    console.log(chalk.green(`✓ Extension "${sanitizeTerminalLine(name)}" removed`));
    console.log('');
  } catch (error) {
    console.log(chalk.red(`Error removing extension: ${sanitizeTerminalLine((error as Error).message)}`));
    process.exit(1);
  }
}

export async function extensionListCommand(): Promise<void> {
  const projectDir = process.cwd();

  const config = await loadHydratedExtensionConfig(projectDir, { tolerant: true });

  const extensions = config.extensions ?? [];

  if (extensions.length === 0) {
    console.log(chalk.dim('\nNo extensions installed.\n'));
    return;
  }

  console.log(chalk.bold('\nInstalled extensions:\n'));

  for (const ext of extensions) {
    console.log(`  ${chalk.bold(sanitizeTerminalLine(ext.name))} ${chalk.dim(`v${sanitizeTerminalLine(ext.version)}`)}`);
    console.log(chalk.dim(`    Source: ${sanitizeTerminalLine(ext.source)}`));

    const extensionDir = path.join(getExtensionsDir(projectDir), ext.name);
    let manifest: Awaited<ReturnType<typeof loadInstalledExtensionManifest>> = null;
    try {
      manifest = await loadInstalledExtensionManifest(extensionDir);
    } catch (error) {
      console.log(chalk.yellow(`    ⚠ Invalid manifest: ${sanitizeTerminalLine((error as Error).message)}`));
    }
    if (manifest) {
      if (manifest.description) {
        console.log(chalk.dim(`    ${sanitizeTerminalLine(manifest.description)}`));
      }
      const features: string[] = [];
      if (manifest.commands?.length) features.push(`${manifest.commands.length} command(s)`);
      if (manifest.agents?.length) features.push(`${manifest.agents.length} agent(s)`);
      if (manifest.injections?.length) features.push(`${manifest.injections.length} injection(s)`);
      if (manifest.skills?.length) features.push(`${manifest.skills.length} skill(s)`);
      if (manifest.mcpServers?.length) features.push(`${manifest.mcpServers.length} MCP server(s)`);
      if (features.length > 0) {
        console.log(chalk.dim(`    Provides: ${features.join(', ')}`));
      }
    }
  }
  console.log('');
}

export async function extensionUpdateCommand(name?: string, options?: { force?: boolean }): Promise<void> {
  return withSkillProjectLock(process.cwd(), () => extensionUpdateLocked(name, options));
}

async function extensionUpdateLocked(name?: string, options?: { force?: boolean }): Promise<void> {
  const projectDir = process.cwd();
  const force = options?.force ?? false;

  console.log(chalk.bold.blue('\n🏭 AI Factory - Update Extensions\n'));

  if (force) {
    console.log(chalk.dim('Force mode: refreshing all extensions regardless of version\n'));
  }

  const { config, tolerantResult } = await loadHydratedExtensionConfigWithResult(projectDir, { showInitHint: true, tolerant: true });
  const prepareConfig: AiFactoryConfig = tolerantResult
    ? { ...config, extensions: tolerantResult.validRecords }
    : config;
  await prepareSkillTargets(projectDir, prepareConfig);
  if (prepareConfig !== config) {
    const savedExtensions = config.extensions;
    Object.assign(config, prepareConfig, { extensions: savedExtensions });
  }

  const extensions = config.extensions ?? [];

  if (extensions.length === 0) {
    console.log(chalk.dim('No extensions installed.\n'));
    return;
  }

  if (name && !extensions.find((e) => e.name === name)) {
    console.log(chalk.red(`Extension "${sanitizeTerminalLine(name)}" is not installed.`));
    console.log(chalk.dim(`Installed extensions: ${extensions.map((e) => sanitizeTerminalLine(e.name)).join(', ')}`));
    process.exit(1);
  }

  const targetNames = name ? [name] : undefined;

  const summary = await refreshExtensions(projectDir, config, {
    targetNames,
    force,
    log: (level, message) => {
      const safeMessage = sanitizeTerminalLine(message);
      if (level === 'warn') {
        console.log(chalk.yellow(safeMessage));
      } else {
        console.log(chalk.dim(safeMessage));
      }
    },
  });

  if (summary.updated.length > 0) {
    for (const r of summary.updated) {
      console.log(chalk.green(`  ✓ ${sanitizeTerminalLine(r.name)}: v${sanitizeTerminalLine(r.oldVersion)} → v${sanitizeTerminalLine(r.newVersion ?? undefined)}`));
    }
  }

  for (const r of summary.unchanged) {
    console.log(chalk.dim(`  - ${sanitizeTerminalLine(r.name)}: v${sanitizeTerminalLine(r.oldVersion)} (unchanged)`));
  }

  for (const r of summary.skipped) {
    const safeName = sanitizeTerminalLine(r.name);
    if (r.failureReason === 'rate-limited') {
      console.log(chalk.yellow(`  ⚠ ${safeName}: GitHub API rate limited, skipping`));
    } else if (r.failureReason === 'lookup-failed') {
      console.log(chalk.yellow(`  ⚠ ${safeName}: version check failed, retry or use --force`));
    } else if (r.failureReason === 'source-type-requires-force') {
      console.log(
        chalk.yellow(`  ⚠ ${safeName}: source type requires --force to refresh`),
      );
    } else {
      console.log(chalk.dim(`  - ${safeName}: ${sanitizeTerminalLine(r.failureReason)}`));
    }
  }

  for (const r of summary.failed) {
    console.log(chalk.red(`  ✗ ${sanitizeTerminalLine(r.name)}: ${sanitizeTerminalLine(r.failureReason)}`));
  }

  await saveConfig(projectDir, config);

  console.log('');
  console.log(chalk.bold('Summary:'));
  console.log(chalk.green(`  Updated: ${summary.updated.length}`));
  console.log(chalk.dim(`  Unchanged: ${summary.unchanged.length}`));
  console.log(chalk.dim(`  Skipped: ${summary.skipped.length}`));
  if (summary.failed.length > 0) {
    console.log(chalk.red(`  Failed: ${summary.failed.length}`));
  }
  console.log('');

  if (summary.failed.length > 0) {
    process.exit(1);
  }
}
