// Roda o Claude Code ou o Codex deste computador, sem ferramentas, e devolve o texto da resposta.
'use strict';
const { spawn, spawnSync } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');

const WIN = process.platform === 'win32';
function existe(cmd) {
  const r = spawnSync(WIN ? 'where' : 'which', [cmd], { encoding: 'utf8', shell: WIN });
  return r.status === 0 && String(r.stdout).trim().length > 0;
}
function gitBash() {
  const c = ['C:\\Program Files\\Git\\bin\\bash.exe', 'C:\\Program Files (x86)\\Git\\bin\\bash.exe', path.join(os.homedir(), 'AppData', 'Local', 'Programs', 'Git', 'bin', 'bash.exe')];
  const r = spawnSync('where', ['git'], { encoding: 'utf8', shell: true });
  String(r.stdout || '').split(/\r?\n/).filter(Boolean).forEach((g) => c.push(path.join(path.dirname(path.dirname(g.trim())), 'bin', 'bash.exe')));
  return c.find((x) => { try { return fs.existsSync(x); } catch (e) { return false; } });
}
function detectar() {
  const f = [];
  if (existe('claude')) f.push('claude');
  if (existe('codex')) f.push('codex');
  return f;
}
function versao(ferr) {
  const r = spawnSync(ferr, ['--version'], { encoding: 'utf8', shell: WIN, timeout: 20000 });
  return String(r.stdout || '').trim().split('\n')[0];
}

function rodar(ferr, prompt, limiteMs) {
  return new Promise((ok, falha) => {
    const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'md-agente-'));
    let args, saida = null;
    if (ferr === 'codex') {
      saida = path.join(pasta, 'resposta.txt');
      args = ['exec', '--skip-git-repo-check', '--sandbox', 'read-only', '--output-last-message', saida, '-'];
    } else {
      args = ['-p', '--output-format', 'text', '--disallowedTools', 'Bash,Edit,Write,NotebookEdit,WebFetch,WebSearch,Task'];
    }
    const p = spawn(ferr, args, { cwd: pasta, shell: WIN, windowsHide: true, env: (() => { const e = Object.assign({}, process.env); delete e.CLAUDECODE; delete e.CLAUDE_CODE_ENTRYPOINT; delete e.CLAUDE_CODE_SSE_PORT; try { const tk = path.join(os.homedir(), '.masterdeployer', 'claude.token'); if (!e.CLAUDE_CODE_OAUTH_TOKEN && fs.existsSync(tk)) e.CLAUDE_CODE_OAUTH_TOKEN = fs.readFileSync(tk, 'utf8').trim(); } catch (x) { /* sem token próprio: usa o login do Claude Code */ } if (WIN && !e.CLAUDE_CODE_GIT_BASH_PATH) { const b = gitBash(); if (b) e.CLAUDE_CODE_GIT_BASH_PATH = b; } return e; })() });
    let out = '', err = '';
    const t = setTimeout(() => { p.kill(); falha(new Error('A IA passou do tempo limite.')); }, limiteMs || 15 * 60 * 1000);
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { err += d; });
    p.on('error', (e) => { clearTimeout(t); falha(e); });
    p.stdin.on('error', () => { /* a IA fechou antes de ler; o erro vem no close */ });
    p.on('close', (code) => {
      clearTimeout(t);
      let txt = out;
      if (saida && fs.existsSync(saida)) txt = fs.readFileSync(saida, 'utf8');
      try { fs.rmSync(pasta, { recursive: true, force: true }); } catch (e) { /* pasta temporária */ }
      if (code !== 0 && !txt.trim()) return falha(new Error((err || 'A IA terminou com erro ' + code).slice(-500)));
      if (!txt.trim() && err) return falha(new Error(err.slice(-500)));
      ok(txt);
    });
    p.stdin.end(prompt);
  });
}
module.exports = { detectar, versao, rodar };
