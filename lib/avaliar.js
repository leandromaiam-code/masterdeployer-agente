// Avaliação de uma etapa do MasterDeployer: monta o pedido com a orientação da etapa, roda a IA e devolve o resultado em JSON.
'use strict';
const ia = require('./ia');

const PAPEL = [
  'Você é consultor sênior de implantação Oracle NetSuite, com dezenas de implantações em indústria e comércio, avaliando o material que o cliente enviou para uma etapa da implantação.',
  'Seu parecer vai direto para o painel do cliente e da equipe. Ele precisa ser o mesmo que um consultor experiente daria: justo, específico e útil. Cobrar o que não é desta etapa é erro tão grave quanto deixar passar o que falta.',
  'Responda em português do Brasil, direto e curto. Use só o que está no material e nos fatos confirmados; não invente dados. Não cite nomes de pessoas: use cargo ou área.',
].join('\n');

const SAIDA = [
  'SAÍDA. Para cada item: "resultado" = "pronto" ou "ajustar" pela régua acima; "parecer" = até 3 frases com números contados no material (diga de que arquivo), o que está bom e, se "ajustar", o que falta e qual decisão do Design isso bloqueia.',
  'Para a etapa: "resultado" = "pronto" só se nenhum item estiver "ajustar"; "titulo" até 8 palavras, factual; "resumo" até 2 frases; "pontos" até 5 itens curtos do que já permite desenhar; "pendencias" até 6 itens, só o que bloqueia o Design, cada um começando por quem resolve ("Cliente:", "Contabilidade:" ou "Implantação:") e terminando com "(bloqueia: <decisão do Design>)".',
  'Nunca ponha nas pendências algo da lista FORA DO ESCOPO, nem algo já resolvido pelos FATOS CONFIRMADOS.',
  'Responda SOMENTE com um JSON válido, sem texto fora dele:',
  '{"itens":{"<id do item>":{"resultado":"pronto|ajustar","parecer":"..."}},"resultado":"pronto|ajustar","titulo":"...","resumo":"...","pontos":["..."],"pendencias":["..."]}',
].join('\n');

// contagens feitas por código, para a IA não estimar; lista as células "A confirmar"
function medir(txt) {
  const linhas = String(txt).split(/\r?\n/).filter((l) => l.trim());
  if (!linhas.length) return 'arquivo vazio';
  const cab = linhas[0];
  const sep = [';', ',', '\t', '|'].map((s) => [s, cab.split(s).length]).sort((a, b) => b[1] - a[1])[0];
  if (sep[1] < 2) return linhas.length + ' linhas de texto';
  const cols = partir(cab, sep[0]), dados = linhas.slice(1).map((l) => partir(l, sep[0]));
  const col0 = new Set(dados.map((r) => (r[0] || '').trim()).filter(Boolean));
  const pend = [];
  dados.forEach((r) => r.forEach((v, i) => { if (/confirmar/i.test(v)) pend.push('"' + (r[0] || '').trim().slice(0, 40) + '" > ' + (cols[i] || 'coluna ' + (i + 1)) + ': ' + v.trim().slice(0, 60)); }));
  return dados.length + ' linhas de dados (sem o cabeçalho), ' + cols.length + ' colunas: ' + cols.join(' | ').slice(0, 400) +
    ' | valores distintos na 1ª coluna: ' + col0.size + ' | células "A confirmar": ' + (pend.length ? pend.length + ' → ' + pend.slice(0, 25).join('; ') : 'nenhuma');
}
// separa uma linha de CSV respeitando aspas
function partir(l, sep) {
  const out = []; let cur = '', q = false;
  for (let i = 0; i < l.length; i++) {
    const c = l[i];
    if (c === '"') { if (q && l[i + 1] === '"') { cur += '"'; i++; } else q = !q; }
    else if (c === sep && !q) { out.push(cur); cur = ''; }
    else cur += c;
  }
  out.push(cur);
  return out;
}

// cruzamento feito por código: filiais citadas em qualquer arquivo x listas de empresas e locais
const UF = { ACRE: 'AC', ALAGOAS: 'AL', AMAPA: 'AP', AMAZONAS: 'AM', BAHIA: 'BA', CEARA: 'CE', 'DISTRITO FEDERAL': 'DF', 'ESPIRITO SANTO': 'ES', GOIAS: 'GO', MARANHAO: 'MA', 'MATO GROSSO': 'MT', 'MATO GROSSO DO SUL': 'MS', 'MINAS GERAIS': 'MG', PARA: 'PA', PARAIBA: 'PB', PARANA: 'PR', PERNAMBUCO: 'PE', PIAUI: 'PI', 'RIO DE JANEIRO': 'RJ', 'RIO GRANDE DO NORTE': 'RN', 'RIO GRANDE DO SUL': 'RS', RONDONIA: 'RO', RORAIMA: 'RR', 'SANTA CATARINA': 'SC', 'SAO PAULO': 'SP', SERGIPE: 'SE', TOCANTINS: 'TO' };
const semAcento = (x) => String(x || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
function cruzar(pedido) {
  const its = (pedido.itens || []).concat(...(pedido.insumos || []).map((x) => x.itens || []));
  const listas = semAcento(its.filter((it) => /empresas\.(informacoes-gerais|locais)/.test(it.id)).map((it) => (it.anexos || []).map((a) => a.texto || '').join('\n')).join('\n'));
  if (!listas.trim()) return '';
  const tem = (k) => new RegExp('(^|[^A-Z])' + k + '([^A-Z]|$)').test(listas);
  // siglas das cidades das listas (Campo Grande → CG) e UFs presentes
  const iniciais = new Set(); (listas.match(/[A-Z]{3,}(?: [A-Z]{2,})+/g) || []).forEach((c) => iniciais.add(c.split(' ').map((w) => w[0]).join('')));
  const cit = {};
  its.forEach((it) => (it.anexos || []).forEach((a) => {
    const t = semAcento(a.texto), re = /FILIAL[ ]*[-–]?[ ]*([A-Z]{2,}(?: (?:DO|DE|DA) [A-Z]+| [A-Z]+)?)/g; let m;
    while ((m = re.exec(t))) {
      let k = m[1].trim(), w = k.split(' ')[0];
      const uf = UF[k] || UF[w] || (w.length === 2 ? w : null);
      const chave = uf || w;
      if (!chave || chave.length < 2) continue;
      (cit[chave] = cit[chave] || { nomes: new Set(), arqs: new Set() }); cit[chave].nomes.add(k.split(' ').slice(0, 2).join(' ')); cit[chave].arqs.add(a.nome);
    }
  }));
  const ls = Object.keys(cit).sort().map((k) => {
    const c = cit[k], achou = tem(k) || [...c.nomes].some((n) => tem(n.split(' ')[0])), sigla = iniciais.has(k);
    const st = achou ? 'aparece na lista de empresas ou locais' : sigla ? 'é a sigla de uma cidade das listas (não é empresa nova)' : 'NÃO aparece na lista de empresas nem de locais → pendência: confirmar se ainda existe';
    return '- FILIAL ' + k + ' (' + [...c.nomes].slice(0, 3).join(', ') + '): em ' + [...c.arqs].join(', ') + ' → ' + st;
  });
  return ls.length ? 'CRUZAMENTO FEITO POR CÓDIGO (filiais citadas nos arquivos x listas de empresas e locais):\n' + ls.join('\n') : '';
}

function montar(pedido) {
  const vistos = new Set();
  const anexo = (P, a) => {
    if (a.texto == null) { P.push('--- Arquivo: ' + a.nome + ' (não lido: ' + (a.aviso || 'formato sem texto') + ')'); return; }
    if (vistos.has(a.nome)) { P.push('--- Arquivo: ' + a.nome + ' (mesmo arquivo já mostrado acima)'); return; }
    vistos.add(a.nome);
    P.push('--- Arquivo: ' + a.nome + ' [contagem por código: ' + medir(a.texto) + ']');
    P.push(a.texto);
  };
  const o = pedido.orientacao || {};
  const P = [PAPEL, '', 'ETAPA: ' + (pedido.nome || pedido.etapa)];
  if (o.objetivo) P.push('', 'OBJETIVO DA ETAPA: ' + o.objetivo);
  if ((o.regua || []).length) P.push('', 'RÉGUA DE AVALIAÇÃO:', ...o.regua.map((x) => '- ' + x));
  if ((o.fora_do_escopo || []).length) P.push('', 'FORA DO ESCOPO DESTA ETAPA (não cobrar, nem como pendência nem no parecer):', ...o.fora_do_escopo.map((x) => '- ' + x));
  if ((o.metodo || []).length) P.push('', 'MÉTODO:', ...o.metodo.map((x, i) => (i + 1) + '. ' + x));
  if ((pedido.fatos || []).length) P.push('', 'FATOS CONFIRMADOS DO PROJETO (valem mais que os arquivos; não contestar nem cobrar de novo):', ...pedido.fatos.map((x) => '- ' + x));
  (pedido.insumos || []).forEach((ins) => {
    P.push('', '##### MATERIAL E RESULTADO DA ETAPA ' + String(ins.nome || ins.etapa).toUpperCase() + ' (base para esta etapa)');
    if (ins.titulo) P.push('Resultado: ' + (ins.resultado || '') + ' · ' + ins.titulo + (ins.resumo ? ' — ' + ins.resumo : ''));
    if ((ins.pendencias || []).length) P.push('Pendências abertas:', ...ins.pendencias.map((x) => '- ' + x));
    (ins.itens || []).forEach((it) => {
      P.push('', '=== ' + it.nome + ' [' + it.id + ']' + (it.resultado ? ' · avaliado: ' + it.resultado : ''));
      if (it.parecer) P.push('Parecer da avaliação: ' + it.parecer);
      (it.anexos || []).forEach((a) => anexo(P, a));
    });
  });
  const cz = cruzar(pedido);
  if (cz) P.push('', cz);
  if (pedido.definido) P.push('', '##### JÁ DEFINIDO NESTA ETAPA (use exatamente estes nomes de empresas, locais e estruturas; não contradiga)', pedido.definido);
  P.push('', (o.saida && o.saida.length) ? o.saida.join('\n') : SAIDA, '', '##### ITENS DESTA ETAPA:', '');
  (pedido.itens || []).forEach((it) => {
    P.push('=== ITEM ' + it.id + ' — ' + it.nome);
    if (it.descricao) P.push('O que é: ' + it.descricao);
    if (it.alimenta) P.push('Alimenta no Design: ' + it.alimenta);
    if (it.criterio) P.push('Pronto quando: ' + it.criterio);
    if (it.como && it.como.length) P.push('Como:\n' + it.como.map((c, i) => (i + 1) + '. ' + c).join('\n'));
    (it.anexos || []).forEach((a) => anexo(P, a));
    P.push('');
  });
  return P.join('\n');
}

function extrairJSON(txt) {
  const s = String(txt || '');
  const i = s.indexOf('{'), j = s.lastIndexOf('}');
  if (i < 0 || j <= i) throw new Error('A IA não devolveu o resultado no formato esperado: ' + s.slice(0, 300));
  return JSON.parse(s.slice(i, j + 1));
}

async function umaVez(cfg, pedido) {
  const ini = Date.now();
  const txt = await ia.rodar(cfg.ferramenta, montar(pedido));
  try { require('fs').writeFileSync(require('path').join(require('os').homedir(), '.masterdeployer', 'ultima-resposta.txt'), String(txt || '')); } catch (x) { /* só diagnóstico */ }
  const j0 = extrairJSON(txt);
  // a IA às vezes aninha o resumo da etapa (etapa / resumo_etapa / resultado_etapa): junta tudo num nível só
  const sub = [j0.etapa, j0.resumo_etapa, j0.resultado_etapa].find((x) => x && typeof x === 'object' && !Array.isArray(x)) || {};
  const j = Object.assign({}, sub, j0, { titulo: j0.titulo || sub.titulo, resumo: (typeof j0.resumo === 'string' && j0.resumo) || sub.resumo,
    pontos: j0.pontos || sub.pontos, pendencias: j0.pendencias || sub.pendencias, resultado: typeof j0.resultado === 'string' ? j0.resultado : sub.resultado });
  const lst = (v, n) => (Array.isArray(v) ? v : []).slice(0, n).map((x) => String(x).slice(0, 500));
  const itens = {};
  (pedido.itens || []).forEach((it) => {
    const r = (j.itens || {})[it.id];
    if (r) itens[it.id] = { resultado: r.resultado === 'pronto' ? 'pronto' : 'ajustar', parecer: String(r.parecer || '').slice(0, 3000), proposta: String(r.proposta || '').slice(0, 40000) };
  });
  const algumAjustar = Object.keys(itens).some((k) => itens[k].resultado === 'ajustar');
  // sem resumo da etapa, monta pelo resultado dos itens para o painel nunca ficar sem quadro
  if (!j.resumo && Object.keys(itens).length) {
    const nome = (id) => ((pedido.itens || []).find((x) => x.id === id) || {}).nome || id;
    const aj = Object.keys(itens).filter((k) => itens[k].resultado === 'ajustar'), pr = Object.keys(itens).filter((k) => itens[k].resultado === 'pronto');
    j.titulo = j.titulo || (aj.length ? aj.length + ' de ' + Object.keys(itens).length + ' itens a ajustar' : 'Todos os itens prontos');
    j.resumo = pr.length + ' itens prontos' + (aj.length ? ' e ' + aj.length + ' a ajustar: ' + aj.map(nome).join(', ') + '.' : '.');
    if (!(j.pontos || []).length) j.pontos = pr.slice(0, 6).map(nome);
    if (!(j.pendencias || []).length) j.pendencias = aj.slice(0, 8).map((k) => { const f = itens[k].parecer.split(/(?<=\.)\s+/).filter(Boolean); return nome(k) + ': ' + (f[f.length - 1] || 'ajustar'); });
  }
  return {
    itens,
    resultado: j.resultado === 'pronto' && !algumAjustar ? 'pronto' : 'ajustar',
    titulo: String(j.titulo || '').slice(0, 120), resumo: String(j.resumo || '').slice(0, 2000),
    pontos: lst(j.pontos, 6), pendencias: lst(j.pendencias, 8),
    ferramenta: cfg.rotulo, ms: Date.now() - ini,
  };
}

// etapas grandes (dividir: true): o primeiro grupo define a estrutura; os outros rodam em paralelo lendo o que ele definiu
const grupoDe = (id) => String(id).split('.').slice(0, 2).join('.');
async function avaliar(cfg, pedido) {
  const o = pedido.orientacao || {}, its = pedido.itens || [];
  if (!o.dividir || its.length <= 4) return umaVez(cfg, pedido);
  const ini = Date.now(), ordem = [], G = {};
  its.forEach((it) => { const g = grupoDe(it.id); if (!G[g]) { G[g] = []; ordem.push(g); } G[g].push(it); });
  const base = ordem.find((g) => /estrutura/.test(g)) || ordem[0];
  const r0 = await umaVez(cfg, Object.assign({}, pedido, { itens: G[base] }));
  const doc = (lista, r) => lista.map((it) => { const x = r.itens[it.id]; return x ? '=== ' + it.nome + '\n' + x.proposta : ''; }).filter(Boolean).join('\n\n');
  let definido = doc(G[base], r0);
  const res = [r0];
  // o plano de contas ajustado sai em seguida, sozinho, e as contas dele valem para todos os outros itens
  const contas = its.filter((it) => /plano-de-contas-ajustado/.test(it.id) && !G[base].includes(it));
  if (contas.length) {
    const r1 = await umaVez(cfg, Object.assign({}, pedido, { itens: contas, definido }));
    res.push(r1);
    definido += '\n\n##### CONTAS JÁ DEFINIDAS (use exatamente estes códigos, contas novas e reclassificações; não crie outra conta para a mesma finalidade nem use conta que o plano inativa)\n' + doc(contas, r1);
  }
  // grupos grandes viram pedaços de até 2 itens, para nenhuma chamada passar do tempo limite
  const resto = [];
  ordem.filter((g) => g !== base).forEach((g) => { const l = G[g].filter((it) => !contas.includes(it)); for (let i = 0; i < l.length; i += 2) resto.push(l.slice(i, i + 2)); });
  let k = 0;
  const umPedaco = (lista) => umaVez(cfg, Object.assign({}, pedido, { itens: lista, definido }));
  const trab = async () => { while (k < resto.length) { const lista = resto[k++];
    try { res.push(await umPedaco(lista)); } catch (e) { res.push(await umPedaco(lista)); } } };
  await Promise.all([trab(), trab(), trab(), trab()]);
  const itens = {}; res.forEach((r) => Object.assign(itens, r.itens));
  const aj = its.filter((it) => itens[it.id] && itens[it.id].resultado === 'ajustar');
  const junta = (c, n) => [].concat(...res.map((r) => r[c] || [])).slice(0, n);
  return {
    itens,
    resultado: aj.length ? 'ajustar' : 'pronto',
    titulo: aj.length ? 'Design recomendado; ' + aj.length + (aj.length > 1 ? ' itens dependem do cliente' : ' item depende do cliente') : 'Design recomendado e pronto para aprovar',
    resumo: res.slice(0, 2).map((r) => String(r.resumo || '').split(/(?<=\.)\s+(?=[A-ZÀ-Ú])/)[0]).filter(Boolean).join(' ').slice(0, 2000),
    pontos: junta('pontos', 8), pendencias: junta('pendencias', 200),
    ferramenta: cfg.rotulo, ms: Date.now() - ini,
  };
}
module.exports = { avaliar, montar, medir };
