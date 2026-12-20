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
// O app do Codex (Windows e Mac) traz o codex sem pô-lo no PATH: procura onde o app instala.
function codexDoApp() {
  const c = [];
  if (WIN) {
    const r = spawnSync('powershell', ['-NoProfile', '-Command', "(Get-AppxPackage OpenAI.Codex | Sort-Object Version -Descending | Select-Object -First 1).InstallLocation"], { encoding: 'utf8', timeout: 20000, windowsHide: true });
    const loc = String(r.stdout || '').trim();
    if (loc) c.push(path.join(loc, 'app', 'resources', 'codex.exe'));
    const bin = path.join(process.env.LOCALAPPDATA || '', 'OpenAI', 'Codex', 'bin');
    try { fs.readdirSync(bin).forEach((x) => c.push(path.join(bin, x, 'codex.exe'))); } catch (e) { /* sem pasta */ }
  } else {
    c.push('/Applications/Codex.app/Contents/Resources/codex', path.join(os.homedir(), 'Applications', 'Codex.app', 'Contents', 'Resources', 'codex'));
  }
  return c.find((x) => { try { return fs.existsSync(x); } catch (e) { return false; } });
}
let cacheCmd = {};
function comando(ferr) {
  if (cacheCmd[ferr]) return cacheCmd[ferr];
  let c = null;
  if (existe(ferr)) c = ferr;
  else if (ferr === 'codex') c = codexDoApp() || null;
  if (c) cacheCmd[ferr] = c;
  return c;
}
function detectar() {
  return ['claude', 'codex'].filter((f) => comando(f));
}
// Caminho completo roda direto (sem shell, por causa de espaços no caminho); nome curto passa pelo shell no Windows.
function chamar(ferr) { const c = comando(ferr) || ferr; return { cmd: c, shell: WIN && !path.isAbsolute(c) }; }
function versao(ferr) {
  const k = chamar(ferr);
  const r = spawnSync(k.cmd, ['--version'], { encoding: 'utf8', shell: k.shell, timeout: 20000, windowsHide: true });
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
      args = ['-p', '--model', process.env.MD_CLAUDE_MODEL || 'opus', '--output-format', 'text', '--disallowedTools', 'Bash,Edit,Write,NotebookEdit,WebFetch,WebSearch,Task'];
    }
    const k = chamar(ferr);
    const p = spawn(k.cmd, args, { cwd: pasta, shell: k.shell, windowsHide: true, env: (() => { const e = Object.assign({}, process.env); delete e.CLAUDECODE; delete e.CLAUDE_CODE_ENTRYPOINT; delete e.CLAUDE_CODE_SSE_PORT; try { const tk = path.join(os.homedir(), '.masterdeployer', 'claude.token'); if (!e.CLAUDE_CODE_OAUTH_TOKEN && fs.existsSync(tk)) e.CLAUDE_CODE_OAUTH_TOKEN = fs.readFileSync(tk, 'utf8').trim(); } catch (x) { /* sem token próprio: usa o login do Claude Code */ } if (WIN && !e.CLAUDE_CODE_GIT_BASH_PATH) { const b = gitBash(); if (b) e.CLAUDE_CODE_GIT_BASH_PATH = b; } return e; })() });
    let out = '', err = '';
    const t = setTimeout(() => { p.kill(); falha(new Error('A IA passou do tempo limite.')); }, limiteMs || 30 * 60 * 1000);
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
module.exports = { detectar, versao, rodar, comando };
