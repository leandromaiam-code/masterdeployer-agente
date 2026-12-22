#!/usr/bin/env node
// MasterDeployer by Veriddan — agente local. © 2026 4Profit AI LLC.
'use strict';
process.noDeprecation = true;
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path'), readline = require('readline');
const { spawn, spawnSync } = require('child_process');
const ia = require('../lib/ia'), { avaliar } = require('../lib/avaliar');

const PORTA = 47811;
const DIR = path.join(os.homedir(), '.masterdeployer');
const CFG = path.join(DIR, 'config.json'), LOG = path.join(DIR, 'agente.log');
const WIN = process.platform === 'win32', MAC = process.platform === 'darwin';
const ORIGEM = /^https:\/\/[a-z0-9-]+\.(app\.)?netsuite\.com$/i;
const NOMES = { claude: 'Claude Code', codex: 'Codex' };

const lerCfg = () => { try { return JSON.parse(fs.readFileSync(CFG, 'utf8')); } catch (e) { return null; } };
function log(m) {
  try {
    fs.mkdirSync(DIR, { recursive: true });
    if (fs.existsSync(LOG) && fs.statSync(LOG).size > 512 * 1024) fs.renameSync(LOG, LOG + '.1');
    fs.appendFileSync(LOG, new Date().toISOString() + ' ' + m + '\n');
  } catch (e) { /* sem log */ }
}
function pedir(url, metodo, corpo) {
  return new Promise((ok) => {
    const r = http.request(url, { method: metodo || 'GET', timeout: 3000, headers: { 'content-type': 'application/json' } }, (res) => {
      let d = ''; res.on('data', (c) => { d += c; }); res.on('end', () => { try { ok(JSON.parse(d)); } catch (e) { ok(null); } });
    });
    r.on('error', () => ok(null)); r.on('timeout', () => { r.destroy(); ok(null); });
    r.end(corpo ? JSON.stringify(corpo) : undefined);
  });
}
const perguntar = (q) => new Promise((ok) => { const rl = readline.createInterface({ input: process.stdin, output: process.stdout }); rl.question(q, (a) => { rl.close(); ok(a.trim()); }); });

// ---------- ouvinte ----------
function ouvir() {
  const cfg = lerCfg();
  if (!cfg) { console.error('Não vinculado. Rode: npx masterdeployer vincular'); process.exit(1); }
  let ocupado = false;
  const tarefas = {};
  const pagina = (id, origem) => `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><title>MasterDeployer · agente</title>
<style>body{font:15px/1.5 system-ui,sans-serif;margin:0;padding:28px;background:#f6f4ee;color:#16302b}b{color:#0f5132}.e{color:#a12}small{color:#667}</style>
<p><b>MasterDeployer</b> · agente deste computador</p><p id="m">Avaliando com ${cfg.rotulo.replace(/[<>&]/g, '')}… pode levar alguns minutos. Deixe esta janela aberta.</p><small id="t"></small>
<script>const ini=Date.now(),O=${JSON.stringify(origem)};
async function v(){ let j; try{ j=await (await fetch('/tarefa/${id}')).json(); }catch(e){ return setTimeout(v,3000); }
 document.getElementById('t').textContent=Math.round((Date.now()-ini)/1000)+' s';
 if(j.status==='rodando') return setTimeout(v,2000);
 const r=j.status==='ok'?j.resultado:{erro:j.erro||'Erro na avaliação'};
 if(window.opener&&!window.opener.closed){ window.opener.postMessage({md:'resultado',etapa:j.etapa,resultado:r},O);
   document.getElementById('m').innerHTML=r.erro?'<span class=e>'+r.erro.replace(/</g,'&lt;')+'</span>':'Avaliação concluída e enviada ao painel.'; setTimeout(()=>window.close(),2500); }
 else document.getElementById('m').textContent='O painel foi fechado antes do fim. Abra o painel e peça a avaliação de novo.'; }
v();</script></html>`;
  const srv = http.createServer((req, res) => {
    const o = req.headers.origin || '';
    const cab = { 'content-type': 'application/json; charset=utf-8' };
    if (o && ORIGEM.test(o)) Object.assign(cab, { 'access-control-allow-origin': o, vary: 'Origin' });
    if (req.method === 'OPTIONS') {
      if (!ORIGEM.test(o)) { res.writeHead(403); return res.end(); }
      res.writeHead(204, Object.assign(cab, { 'access-control-allow-methods': 'GET, POST', 'access-control-allow-headers': 'content-type', 'access-control-allow-private-network': 'true', 'access-control-max-age': '600' }));
      return res.end();
    }
    const guardar = (r) => { try { fs.writeFileSync(path.join(os.homedir(), '.masterdeployer', 'ultimo-resultado.json'), JSON.stringify(r)); } catch (x) { /* só cópia */ } };
    const json = (c, obj) => { res.writeHead(c, cab); res.end(JSON.stringify(obj)); };
    if (o && !ORIGEM.test(o)) return json(403, { erro: 'Origem não permitida.' });
    if (req.method === 'GET' && req.url === '/status') return json(200, { ok: true, agente: 'masterdeployer', ferramenta: cfg.ferramenta, rotulo: cfg.rotulo, ocupado });
    // último resultado pronto: o painel grava mesmo que a aba tenha fechado antes do fim
    if (req.method === 'GET' && req.url === '/ultimo') {
      if (!ORIGEM.test(o)) return json(403, { erro: 'Só o painel do MasterDeployer lê o resultado.' });
      try {
        const f = path.join(DIR, 'ultimo-resultado.json'), r = JSON.parse(fs.readFileSync(f, 'utf8'));
        return json(200, { etapa: String(Object.keys(r.itens || {})[0] || '').split('.')[0], em: fs.statSync(f).mtime.toISOString(), resultado: r });
      } catch (e) { return json(404, { erro: 'Sem resultado guardado.' }); }
    }
    if (req.method === 'POST' && req.url === '/parar' && !o) { json(200, { ok: true }); return setTimeout(() => process.exit(0), 100); }
    const t = req.method === 'GET' && /^\/tarefa\/([a-z0-9]+)$/.exec(req.url);
    if (t) return json(tarefas[t[1]] ? 200 : 404, tarefas[t[1]] || { status: 'erro', erro: 'Avaliação não encontrada neste agente.' });
    if (req.method === 'POST' && req.url === '/avaliar' && /urlencoded/.test(req.headers['content-type'] || '')) {
      if (!ORIGEM.test(o)) { res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' }); return res.end('Só o painel do MasterDeployer no NetSuite pode pedir avaliação.'); }
      let corpo = '';
      req.on('data', (c) => { corpo += c; if (corpo.length > 30 * 1024 * 1024) req.destroy(); });
      req.on('end', () => {
        let pedido; try { pedido = JSON.parse(new URLSearchParams(corpo).get('pedido')); } catch (e) { res.writeHead(400); return res.end('Pedido inválido.'); }
        const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
        tarefas[id] = { status: 'rodando', etapa: pedido.etapa };
        Object.keys(tarefas).slice(0, -20).forEach((k) => delete tarefas[k]);
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }); res.end(pagina(id, o));
        if (ocupado) { tarefas[id] = { status: 'erro', etapa: pedido.etapa, erro: 'Já existe uma avaliação em andamento neste computador.' }; return; }
        ocupado = true; log('avaliar ' + pedido.etapa + ' · ' + (pedido.itens || []).length + ' itens · janela · ' + o);
        avaliar(cfg, pedido).then((r) => { guardar(r); tarefas[id] = { status: 'ok', etapa: pedido.etapa, resultado: r }; log('ok ' + pedido.etapa + ' ' + Math.round(r.ms / 1000) + 's'); })
          .catch((e) => { tarefas[id] = { status: 'erro', etapa: pedido.etapa, erro: String(e.message || e) }; log('erro ' + e.message); })
          .finally(() => { ocupado = false; });
      });
      return;
    }
    if (req.method === 'POST' && req.url === '/avaliar') {
      if (!o) return json(403, { erro: 'Só o painel do MasterDeployer chama esta avaliação.' });
      if (ocupado) return json(409, { erro: 'Já existe uma avaliação em andamento neste computador.' });
      let corpo = '';
      req.on('data', (c) => { corpo += c; if (corpo.length > 20 * 1024 * 1024) req.destroy(); });
      req.on('end', async () => {
        let pedido;
        try { pedido = JSON.parse(corpo); } catch (e) { return json(400, { erro: 'Pedido inválido.' }); }
        ocupado = true; log('avaliar ' + (pedido.etapa || '?') + ' · ' + (pedido.itens || []).length + ' itens · origem ' + o);
        try { const r = await avaliar(cfg, pedido); guardar(r); log('ok ' + pedido.etapa + ' ' + Math.round(r.ms / 1000) + 's'); json(200, r); }
        catch (e) { log('erro ' + e.message); json(500, { erro: String(e.message || e) }); }
        finally { ocupado = false; }
      });
      return;
    }
    json(404, { erro: 'Rota inexistente.' });
  });
  srv.on('error', (e) => { log('ouvinte: ' + e.message); console.error(e.message); process.exit(1); });
  srv.listen(PORTA, '127.0.0.1', () => log('ouvinte no ar em 127.0.0.1:' + PORTA + ' com ' + cfg.rotulo));
}

// ---------- início automático ----------
function inicioAutomatico(alvo) {
  const node = process.execPath;
  if (WIN) {
    const pasta = path.join(process.env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');
    const vbs = path.join(pasta, 'MasterDeployer agente.vbs');
    if (alvo === null) { try { fs.unlinkSync(vbs); } catch (e) { /* já removido */ } return null; }
    fs.writeFileSync(vbs, 'CreateObject("WScript.Shell").Run """' + node + '"" ""' + alvo + '"" ouvir", 0, False\r\n');
    return vbs;
  }
  if (MAC) {
    const plist = path.join(os.homedir(), 'Library', 'LaunchAgents', 'com.veriddan.masterdeployer.plist');
    if (alvo === null) { spawnSync('launchctl', ['unload', plist]); try { fs.unlinkSync(plist); } catch (e) { /* já removido */ } return null; }
    fs.mkdirSync(path.dirname(plist), { recursive: true });
    fs.writeFileSync(plist, `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict><key>Label</key><string>com.veriddan.masterdeployer</string><key>ProgramArguments</key><array><string>${node}</string><string>${alvo}</string><string>ouvir</string></array><key>RunAtLoad</key><true/><key>KeepAlive</key><true/><key>EnvironmentVariables</key><dict><key>PATH</key><string>${process.env.PATH}</string></dict></dict></plist>\n`);
    spawnSync('launchctl', ['unload', plist]);
    return plist;
  }
  const un = path.join(os.homedir(), '.config', 'systemd', 'user', 'masterdeployer.service');
  if (alvo === null) { spawnSync('systemctl', ['--user', 'disable', '--now', 'masterdeployer']); try { fs.unlinkSync(un); } catch (e) { /* já removido */ } return null; }
  fs.mkdirSync(path.dirname(un), { recursive: true });
  fs.writeFileSync(un, `[Unit]\nDescription=MasterDeployer agente local\n[Service]\nExecStart=${node} ${alvo} ouvir\nEnvironment=PATH=${process.env.PATH}\nRestart=on-failure\n[Install]\nWantedBy=default.target\n`);
  spawnSync('systemctl', ['--user', 'daemon-reload']);
  return un;
}
function subir(alvo) {
  if (MAC) { spawnSync('launchctl', ['load', path.join(os.homedir(), 'Library', 'LaunchAgents', 'com.veriddan.masterdeployer.plist')]); return; }
  if (!WIN && spawnSync('systemctl', ['--user', 'enable', '--now', 'masterdeployer']).status === 0) return;
  const p = spawn(process.execPath, [alvo, 'ouvir'], { detached: true, stdio: 'ignore', windowsHide: true });
  p.unref();
}

// ---------- navegador: o NetSuite pode falar com este agente sem o bloqueio de rede local ----------
const SITE = 'https://[*.]app.netsuite.com';
const POLITICAS = ['LoopbackNetworkAllowedForUrls', 'LocalNetworkAccessAllowedForUrls'];
function liberarNavegador(remover) {
  if (!WIN) return [];
  const feitos = new Set();
  for (const [nome, base] of [['Chrome', 'HKCU\\Software\\Policies\\Google\\Chrome\\'], ['Edge', 'HKCU\\Software\\Policies\\Microsoft\\Edge\\']]) {
    for (const pol of POLITICAS) {
      const chave = base + pol;
      const q = spawnSync('reg', ['query', chave], { encoding: 'utf8' });
      const linhas = String(q.stdout || '').split(/\r?\n/).map((l) => l.trim().split(/\s+REG_SZ\s+/)).filter((x) => x.length === 2);
      const ja = linhas.find((x) => x[1] === SITE);
      if (remover) { if (ja) spawnSync('reg', ['delete', chave, '/v', ja[0], '/f']); continue; }
      if (ja) { feitos.add(nome); continue; }
      let n = 1; const usados = new Set(linhas.map((x) => x[0])); while (usados.has(String(n))) n++;
      if (spawnSync('reg', ['add', chave, '/v', String(n), '/t', 'REG_SZ', '/d', SITE, '/f']).status === 0) feitos.add(nome);
    }
  }
  return [...feitos];
}

// ---------- comandos ----------
async function vincular(args) {
  console.log('\nMasterDeployer by Veriddan · vincular este computador\n');
  const tem = ia.detectar();
  if (!tem.length) { console.log('Não achei o Claude Code nem o Codex neste computador.\nInstale um deles e faça o login (claude ou codex login), depois rode de novo.'); process.exit(1); }
  let ferr = (args.find((a) => a.startsWith('--ferramenta=')) || '').split('=')[1];
  if (!ferr) ferr = tem.length === 1 ? tem[0] : ((await perguntar('Usar qual? 1 = Claude Code, 2 = Codex [1]: ')) === '2' ? 'codex' : 'claude');
  if (tem.indexOf(ferr) < 0) { console.log(NOMES[ferr] + ' não está instalado aqui.'); process.exit(1); }
  const ver = ia.versao(ferr);
  console.log('· IA: ' + NOMES[ferr] + (ver ? ' (' + ver + ')' : ''));
  process.stdout.write('· Conferindo o login do ' + NOMES[ferr] + '… ');
  try {
    const t = await ia.rodar(ferr, 'Responda só: ok', 120000);
    if (/not logged in|please run \/login|login/i.test(t) && !/^\s*ok/i.test(t)) throw new Error(t.trim());
    console.log('ok');
  } catch (e) {
    console.log('sem login');
    console.log('\n' + (ferr === 'codex' ? 'Rode "codex login"' : 'Rode "claude", digite /login e entre com a sua conta') + ' e depois rode este comando de novo.\n(' + String(e.message).slice(0, 200) + ')');
    process.exit(1);
  }

  // cópia fixa do agente: o npx roda de uma pasta temporária
  const destino = path.join(DIR, 'app');
  const origem = path.resolve(__dirname, '..');
  if (path.resolve(origem) !== path.resolve(destino)) {
    fs.rmSync(destino, { recursive: true, force: true });
    fs.cpSync(origem, destino, { recursive: true, filter: (s) => !/(^|[\\/])node_modules([\\/]|$)/.test(path.relative(origem, s)) });
  }
  const alvo = path.join(destino, 'bin', 'masterdeployer.js');
  fs.mkdirSync(DIR, { recursive: true });
  fs.writeFileSync(CFG, JSON.stringify({ ferramenta: ferr, rotulo: NOMES[ferr] + ' · ' + os.hostname(), versao: ver, vinculadoEm: new Date().toISOString() }, null, 2));

  await pedir('http://127.0.0.1:' + PORTA + '/parar', 'POST');
  await new Promise((r) => setTimeout(r, 600));
  const auto = inicioAutomatico(alvo);
  console.log('· Início automático: ' + auto);
  subir(alvo);
  const nav = liberarNavegador(false);
  if (nav.length) console.log('· ' + nav.join(' e ') + ': o NetSuite pode chamar este agente (feche e abra o navegador uma vez)');
  let st = null;
  for (let i = 0; i < 20 && !st; i++) { await new Promise((r) => setTimeout(r, 500)); st = await pedir('http://127.0.0.1:' + PORTA + '/status'); }
  if (!st) { console.log('\nO agente não subiu. Veja o registro em ' + LOG); process.exit(1); }
  console.log('· Agente no ar: ' + st.rotulo);
  console.log('\nPronto. Volte ao MasterDeployer e clique em "Pedir avaliação da etapa".');
  console.log('O botão chama o agente deste computador e o resultado aparece no painel.\n');
}
async function status() {
  const c = lerCfg(), st = await pedir('http://127.0.0.1:' + PORTA + '/status');
  console.log(c ? 'Vinculado: ' + c.rotulo + ' desde ' + c.vinculadoEm : 'Não vinculado.');
  console.log(st ? 'Agente no ar' + (st.ocupado ? ' (avaliando agora)' : '') : 'Agente parado.');
}
async function desvincular() {
  await pedir('http://127.0.0.1:' + PORTA + '/parar', 'POST');
  inicioAutomatico(null);
  liberarNavegador(true);
  try { fs.unlinkSync(CFG); } catch (e) { /* já removido */ }
  console.log('Desvinculado: o agente parou e não sobe mais com o computador.');
}

const [cmd, ...args] = process.argv.slice(2);
({ vincular, ouvir, status, desvincular }[cmd] || (() => console.log('Uso: npx masterdeployer vincular | status | desvincular')))(args);
