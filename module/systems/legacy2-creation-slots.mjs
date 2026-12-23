export const styleRules = style => style?.getFlag?.("jujutsu-system", "legacy2") ?? style?.flags?.["jujutsu-system"]?.legacy2 ?? {};

/** Maps a scope phrase ("Proeza Física") to the graph category ("proezas fisicas"). */
const escopoCategoria = escopo => {
  const chave = scopeKey(escopo);
  return chave === "proeza fisica" ? "proezas fisicas" : chave;
};

/** Read the authored initial specialization restriction, including styles with a named path. */
export function creationSpecializationScope(style) {
  const text = String(style?.system?.description?.value ?? "").replace(/<[^>]+>/g, " ")
    .replace(/&quot;|&#34;/g, '"').replace(/&nbsp;|&#160;/g, " ");
  return styleRules(style).espCategoria ?? /Habilidades de Especializaç[aã]o\s*:\s*Você recebe\s*\d+\s*habilidades?\s*de\s*["“]([^"”]+)["”]/i.exec(text)?.[1] ?? null;
}
export const scopeKey = value => String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();

/** Slots de especialização da criação, divididos em grupos restritos. */
export function creationSpecializationSlots(style, caminho = null, species = null) {
  const escopo = creationSpecializationScope(style);
  const grupos = [{ id: "base", quantidade: Math.max(0, Math.floor(Number(styleRules(style).espIniciais) || 0)),
    rotulo: escopo ?? "Especializações", categorias: escopo ? [escopoCategoria(escopo)] : null, nomes: null }];
  // Restringido: escolhe entre Proezas Físicas e Habilidades Especiais — a
  // restrição de caminhos bloqueados (bloqueioDeEstilo) filtra o resto.
  const chaveEstilo = String(style?.system?.identifier ?? style?.name ?? "").toLowerCase().trim();
  if ( chaveEstilo === "restringido" ) {
    grupos[0].categorias = [escopoCategoria("Proezas Físicas"), escopoCategoria("Habilidades Especiais")];
    grupos[0].rotulo = "Proezas Físicas ou Habilidades Especiais";
  }
  if (chaveEstilo === "especialista")
    grupos.push({ id: "manipulacao-feitico", quantidade: 1, rotulo: "Manipulação de Feitiço — Feitiço Inato",
      categorias: [escopoCategoria("Feitiço Inato")], nomes: null });
  if (style && scopeKey(species?.system?.identifier || species?.name) === "imaculado")
    grupos.push({ id: "origem-canalizacao", quantidade: 2, rotulo: "Imaculado — Canalização de Energia",
      categorias: [escopoCategoria("Canalização de Energia")], nomes: null });
  if (style?.system?.identifier === "estrategista" || String(style?.name ?? "").toLowerCase() === "estrategista") {
    if (caminho === "mestre-barreiras")
      grupos.push({ id: "barreiras", quantidade: 3, rotulo: "Técnicas de Barreira",
        categorias: [escopoCategoria("Técnicas de Barreira")], nomes: null });
    if (caminho === "medico-campo")
      grupos.push({ id: "energia-reversa", quantidade: 1, rotulo: "Energia Reversa",
        categorias: [escopoCategoria("Energia Reversa")], nomes: null });
  }
  // Sentinela (Forma Dominada): ganha "Domínio Simples" de graça — obrigatória na criação.
  if (style?.system?.identifier === "sentinela" || String(style?.name ?? "").toLowerCase() === "sentinela")
    grupos.push({ id: "dominio-simples", quantidade: 1, rotulo: "Domínio Simples",
      categorias: [escopoCategoria("Domínio e Anti-Domínio")], nomes: ["Domínio Simples"] });
  return { grupos, total: grupos.reduce((soma, grupo) => soma + grupo.quantidade, 0) };
}

/** Whether a node fits a slot group: exact names first, then category/path scope. */
export function caberNoGrupo(grupo, node) {
  if (!grupo || !node) return false;
  if (Array.isArray(grupo.nomes)) return grupo.nomes.includes(node.nome);
  if (Array.isArray(grupo.categorias)) return grupo.categorias.includes(escopoCategoria(node.categoria))
    || grupo.categorias.includes(escopoCategoria(node.caminho));
  return true;
}

/** Assign each choice to exactly one slot, moving flexible choices when a restricted slot needs them. */
export function creationPayments(grupos, names, porNome) {
  const active = grupos.filter(group => group.quantidade > 0);
  const assigned = new Map(active.map(group => [group.id, []]));
  function assign(node, visited = new Set()) {
    for (const group of active) {
      if (visited.has(group.id) || !caberNoGrupo(group, node)) continue;
      const next = new Set(visited);next.add(group.id);
      const choices = assigned.get(group.id);
      if (choices.length < group.quantidade) { choices.push(node);return true; }
      for (let index = 0; index < choices.length; index++) {
        if (assign(choices[index], next)) { choices[index] = node;return true; }
      }
    }
    return false;
  }
  if (!names.every(name => assign(porNome?.get(name)))) return null;
  const costs = new Map();
  for (const group of active) {
    for (const node of assigned.get(group.id)) costs.set(node.nome, creationCost(group));
  }
  return names.map(nome => ({ nome, custo: costs.get(nome) }));
}

// Keep the same identifiers as the receipts already used by the tree.
export function creationCost(group) {
  if (group.id === "base" && !group.categorias && !group.nomes) return "normal";
  return ({ "energia-reversa": "medico-campo", barreiras: "mestre-barreiras",
    "dominio-simples": "forma-dominada" })[group.id] ?? group.id;
}
