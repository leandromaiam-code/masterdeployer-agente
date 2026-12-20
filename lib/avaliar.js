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

// contagens feitas por código, para a IA não estimar
function medir(txt) {
  const linhas = String(txt).split(/\r?\n/).filter((l) => l.trim());
  if (!linhas.length) return 'arquivo vazio';
  const cab = linhas[0];
  const sep = [';', ',', '\t', '|'].map((s) => [s, cab.split(s).length]).sort((a, b) => b[1] - a[1])[0];
  if (sep[1] < 2) return linhas.length + ' linhas de texto';
  const n = sep[1], col0 = new Set(linhas.slice(1).map((l) => l.split(sep[0])[0].trim()).filter(Boolean));
  return (linhas.length - 1) + ' linhas de dados (sem o cabeçalho), ' + n + ' colunas: ' + cab.slice(0, 400) + ' | valores distintos na 1ª coluna: ' + col0.size;
}

function montar(pedido) {
  const o = pedido.orientacao || {};
  const P = [PAPEL, '', 'ETAPA: ' + (pedido.nome || pedido.etapa)];
  if (o.objetivo) P.push('', 'OBJETIVO DA ETAPA: ' + o.objetivo);
  if ((o.regua || []).length) P.push('', 'RÉGUA DE AVALIAÇÃO:', ...o.regua.map((x) => '- ' + x));
  if ((o.fora_do_escopo || []).length) P.push('', 'FORA DO ESCOPO DESTA ETAPA (não cobrar, nem como pendência nem no parecer):', ...o.fora_do_escopo.map((x) => '- ' + x));
  if ((o.metodo || []).length) P.push('', 'MÉTODO:', ...o.metodo.map((x, i) => (i + 1) + '. ' + x));
  if ((pedido.fatos || []).length) P.push('', 'FATOS CONFIRMADOS DO PROJETO (valem mais que os arquivos; não contestar nem cobrar de novo):', ...pedido.fatos.map((x) => '- ' + x));
  P.push('', SAIDA, '', 'MATERIAL POR ITEM:', '');
  (pedido.itens || []).forEach((it) => {
    P.push('=== ITEM ' + it.id + ' — ' + it.nome);
    if (it.descricao) P.push('O que é: ' + it.descricao);
    if (it.alimenta) P.push('Alimenta no Design: ' + it.alimenta);
    if (it.criterio) P.push('Pronto quando: ' + it.criterio);
    if (it.como && it.como.length) P.push('Como avaliar:\n' + it.como.map((c, i) => (i + 1) + '. ' + c).join('\n'));
    (it.anexos || []).forEach((a) => {
      if (a.texto == null) { P.push('--- Arquivo: ' + a.nome + ' (não lido: ' + (a.aviso || 'formato sem texto') + ')'); return; }
      P.push('--- Arquivo: ' + a.nome + ' [contagem por código: ' + medir(a.texto) + ']');
      P.push(a.texto);
    });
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

async function avaliar(cfg, pedido) {
  const ini = Date.now();
  const txt = await ia.rodar(cfg.ferramenta, montar(pedido));
  const j = extrairJSON(txt);
  const lst = (v, n) => (Array.isArray(v) ? v : []).slice(0, n).map((x) => String(x).slice(0, 300));
  const itens = {};
  (pedido.itens || []).forEach((it) => {
    const r = (j.itens || {})[it.id];
    if (r) itens[it.id] = { resultado: r.resultado === 'pronto' ? 'pronto' : 'ajustar', parecer: String(r.parecer || '').slice(0, 1500) };
  });
  const algumAjustar = Object.keys(itens).some((k) => itens[k].resultado === 'ajustar');
  return {
    itens,
    resultado: j.resultado === 'pronto' && !algumAjustar ? 'pronto' : 'ajustar',
    titulo: String(j.titulo || '').slice(0, 120), resumo: String(j.resumo || '').slice(0, 900),
    pontos: lst(j.pontos, 6), pendencias: lst(j.pendencias, 8),
    ferramenta: cfg.rotulo, ms: Date.now() - ini,
  };
}
module.exports = { avaliar, montar, medir };
