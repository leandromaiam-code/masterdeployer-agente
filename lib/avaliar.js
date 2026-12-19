// Avaliação de uma etapa do MasterDeployer: monta o pedido, roda a IA e devolve o resultado em JSON.
'use strict';
const ia = require('./ia');

const REGRAS = [
  'Você é consultor sênior de implantação Oracle NetSuite e avalia o material que o cliente enviou para uma etapa da implantação.',
  'Responda em português do Brasil. Seja direto e curto. Use só o que está no material; não invente dados.',
  'Para cada item: "resultado" = "pronto" se o material atende ao item, senão "ajustar"; "parecer" = até 2 frases com números (quantos registros, quantos com problema), só a avaliação, sem copiar o material.',
  'Depois, o resultado da etapa: "resultado" = "pronto" só se nenhum item impedir a etapa seguinte; "titulo" até 8 palavras; "resumo" até 2 frases; "pontos" até 5 itens curtos do que está pronto; "pendencias" até 6 itens curtos do que falta, cada um começando por quem resolve: "Cliente:", "Contabilidade:" ou "Implantação:".',
  'Não cite nomes de pessoas.',
  'Responda SOMENTE com um JSON válido, sem texto fora dele, no formato:',
  '{"itens":{"<id do item>":{"resultado":"pronto|ajustar","parecer":"..."}},"resultado":"pronto|ajustar","titulo":"...","resumo":"...","pontos":["..."],"pendencias":["..."]}',
].join('\n');

function montar(pedido) {
  const partes = [REGRAS, '', 'Etapa: ' + (pedido.nome || pedido.etapa), ''];
  (pedido.itens || []).forEach((it) => {
    partes.push('=== ITEM ' + it.id + ' — ' + it.nome);
    if (it.descricao) partes.push('O que é: ' + it.descricao);
    if (it.como && it.como.length) partes.push('Como avaliar:\n' + it.como.map((c, i) => (i + 1) + '. ' + c).join('\n'));
    (it.anexos || []).forEach((a) => {
      partes.push('--- Arquivo: ' + a.nome + (a.texto == null ? ' (não lido: ' + (a.aviso || 'formato sem texto') + ')' : ''));
      if (a.texto != null) partes.push(a.texto);
    });
    partes.push('');
  });
  return partes.join('\n');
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
  const lst = (v, n) => (Array.isArray(v) ? v : []).slice(0, n).map((x) => String(x).slice(0, 240));
  const itens = {};
  (pedido.itens || []).forEach((it) => {
    const r = (j.itens || {})[it.id];
    if (r) itens[it.id] = { resultado: r.resultado === 'pronto' ? 'pronto' : 'ajustar', parecer: String(r.parecer || '').slice(0, 1500) };
  });
  return {
    itens,
    resultado: j.resultado === 'pronto' ? 'pronto' : 'ajustar',
    titulo: String(j.titulo || '').slice(0, 120), resumo: String(j.resumo || '').slice(0, 900),
    pontos: lst(j.pontos, 6), pendencias: lst(j.pendencias, 8),
    ferramenta: cfg.rotulo, ms: Date.now() - ini,
  };
}
module.exports = { avaliar, montar };
