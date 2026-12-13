import { executeCliAdapter, extractDeniedActions, extractDeniedDetails, extractSessionIdFromRecords, resolveResponseText } from './cli-base.js';
import { acpMcpServers, runAcpTurn } from './acp-client.js';
import { resolveExecutable } from './discovery.js';
import { detectRateLimit, type CommandCatalog, extractJsonRecords, type AgentAdapter, type CommandSpec, type RunRequest, type RunResult } from './types.js';

export class AntigravityAdapter implements AgentAdapter {
  readonly provider = 'antigravity' as const;
  // https://antigravity.google/docs/slash-commands y https://antigravity.google/docs/skills
  // Built-ins que resuelve el agente (no los de la interfaz de la terminal como /model o /diff).
  readonly commandCatalog: CommandCatalog = {
    builtins: [
      { name: 'plan', description: 'Explora el código y arma un plan antes de editar' },
      { name: 'grill-me', description: 'Te hace preguntas de a una antes de empezar' },
      { name: 'goal', description: 'Sigue trabajando sin pausas hasta verificar el objetivo' },
      { name: 'boost', description: 'Razonamiento profundo multiagente para bugs difíciles' },
      { name: 'swarm', description: 'Reparte la tarea entre varios agentes y un verificador' },
      { name: 'teamwork', description: 'Equipo de agentes para proyectos largos' },
      { name: 'run-workflow', description: 'Escribe y corre un script que orquesta agentes por fases' },
      { name: 'browser', description: 'Pruebas de UI y capturas con un subagente de navegador' },
      { name: 'schedule', description: 'Vuelve a despertar al agente más tarde' },
      { name: 'btw', description: 'Pregunta al margen sin tocar el historial' },
      { name: 'codesearch', description: 'Busca en el código del proyecto' },
      { name: 'compact', description: 'Resume la conversación para liberar contexto' },
      { name: 'learn', description: 'Convierte correcciones de la sesión en reglas o skills' },
      { name: 'antigravity-guide', description: 'Responde dudas sobre Antigravity con la documentación' },
    ],
    dirs: [
      { base: 'workspace', path: '.agents/skills', kind: 'skills' },
      { base: 'workspace', path: '.agent/skills', kind: 'skills' },
      { base: 'workspace', path: '.agents/workflows', kind: 'commands' },
      { base: 'workspace', path: '.agent/workflows', kind: 'commands' },
      { base: 'home', path: '.gemini/config/skills', kind: 'skills' },
      { base: 'home', path: '.gemini/config/plugins', kind: 'skills' },
      { base: 'home', path: '.gemini/antigravity-cli/skills', kind: 'skills' },
      { base: 'home', path: '.gemini/skills', kind: 'skills' },
    ],
  };

  constructor(private readonly executableOverride?: string) {}

  buildCommand(req: RunRequest): CommandSpec {
    const command = this.executableOverride || resolveExecutable('antigravity') || 'agy';
    const args: string[] = ['-p', req.prompt, '--output-format', 'json'];

    if (req.externalSessionId) {
      args.push('--conversation', req.externalSessionId);
    }
    if (req.agent.model) {
      args.push('--model', req.agent.model);
    }
    if (req.permissionMode === 'plan' && !req.grant?.length) {
      args.push('--mode', 'plan');
    } else if (req.permissionMode === 'auto' && !req.grant?.length) {
      // accept-edits sigue pidiendo aprobación para comandos y en -p eso es una negación. auto los permite,
      // pero exige el sandbox de terminal: sin --sandbox cae al modo normal y niega ediciones y comandos.
      args.push('--mode', 'auto', '--sandbox');
    } else if (req.permissionMode === 'bypass' || req.grant?.length) {
      // agy no tiene flag para permitir una herramienta puntual: al aprobar desde Legion se aprueba el turno.
      args.push('--dangerously-skip-permissions');
    }
    for (const dir of req.extraDirs ?? []) {
      args.push('--add-dir', dir);
    }

    return {
      command,
      args,
      env: {},
    };
  }

  parseOutput(stdout: string, stderr: string, exitCode: number, fallbackSessionId?: string | null): RunResult {
    const records = extractJsonRecords(stdout);
    const sessionId = extractSessionIdFromRecords(records, fallbackSessionId);
    const text = resolveResponseText(records, stdout);
    const combined = `${stdout}\n${stderr}`;
    const rateLimited = detectRateLimit(exitCode !== 0, stderr, text);
    const errorMessage = exitCode !== 0 ? stderr.trim() || text || `agy exited with code ${exitCode}` : null;

    return {
      text,
      externalSessionId: sessionId,
      exitCode,
      rateLimited,
      errorMessage,
      rawOutput: combined.trim(),
      deniedActions: extractDeniedActions(records),
      deniedDetails: extractDeniedDetails(records),
    };
  }

  run(req: RunRequest): Promise<RunResult> {
    if (!req.onPermissionRequest) return executeCliAdapter(this, req);
    // En vivo por ACP (`agy acp`): agy pausa el turno para pedir permiso y Legion le contesta.
    // Modos de agy: default, accept-edits, auto, plan. "Sin preguntar" = auto + Legion aprueba todo.
    return runAcpTurn({
      command: this.executableOverride || resolveExecutable('antigravity') || 'agy',
      args: ['acp'],
      cwd: req.cwd,
      signal: req.signal,
      prompt: req.prompt,
      sessionId: req.externalSessionId,
      modeId: req.permissionMode === 'plan' ? 'plan' : 'auto',
      modelId: req.agent.model || null,
      extraDirs: req.extraDirs,
      mcpServers: acpMcpServers(req.mcp),
      autoApprove: req.permissionMode === 'bypass',
      onPermissionRequest: req.onPermissionRequest,
    });
  }
}
