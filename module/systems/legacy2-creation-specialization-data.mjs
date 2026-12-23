/** Habilidades de Criação — regras fornecidas pelo autor, com IDs estáveis. */
export const CREATION_CATEGORY = Object.freeze({
  _id: "jj2livfold000005", name: "Habilidades de Criação", color: "#50958e", sort: 575000
});

export const CREATION_PATHS = Object.freeze([
  {
    _id: "jj2livfold000006", name: "Ferreiro Jujutsu", sort: 100000,
    description: "A primeira disciplina entre as Habilidades de Criação é a do Ferreiro Jujutsu. Você aprende a reparar, aprimorar e criar Ferramentas Amaldiçoadas."
  },
  {
    _id: "jj2livfold000007", name: "Ciência Amaldiçoada", sort: 200000,
    description: "A segunda disciplina entre as Habilidades de Criação é a da Ciência Amaldiçoada. Essa é uma disciplina totalmente proibida na sociedade jujutsu, onde a descoberta envolve a execução do praticante. Ela permite a criação de Objetos Amaldiçoados, assim como usar experimentos com maldições e humanos para criar novas formas de vida e fazer modificações corporais poderosas."
  }
]);

const wisdom = value => `${value} Pontos de Sabedoria`;
const wisdomOrPresence = value => `${wisdom(value)} ou ${value} Pontos de Presença`;
const icon = slug => `systems/jujutsu-system/assets/skill-tree/especializacoes-v2/${slug}.webp`;

function feat(number, pathIndex, order, name, slug, requirements, description, options = {}) {
  const path = CREATION_PATHS[pathIndex];
  const req = requirements.join(", ");
  return {
    _id: `jj2livfeat${String(number).padStart(6,"0")}`, name, type: "feat", img: icon(slug),
    folder: path._id, sort: order * 100000, effects: options.effects ?? [], ownership: { default: 0 },
    system: {
      identifier: slug, activities: {},
      description: { value: `<p><em><strong>Requisito:</strong> ${req}</em></p>${description}`, chat: "" },
      requirements: req, prerequisites: { level: null, items: [], repeatable: false },
      uses: options.uses ?? { max: "" }
    },
    flags: { "jujutsu-system": { especializacao: {
      categoria: CREATION_CATEGORY.name, caminho: path.name, requisitos: [...requirements], ordem: order
    } } }
  };
}

export const CREATION_SPECIALIZATIONS = Object.freeze([
  feat(30, 0, 1, "Manutenção de Ferramentas", "manutencao-de-ferramentas", [wisdom(6)],
    `<p>Você se torna capaz de reparar e aumentar a durabilidade e eficiência das Ferramentas Amaldiçoadas. Ao consumir 20 Pontos de Energia Amaldiçoada em um processo de 10 minutos por arma, você concede os seguintes benefícios:</p>
<ul><li>Você repara qualquer dano causado à Ferramenta por qualquer fonte;</li><li>Você aumenta o acerto e dano da Ferramenta em +1;</li><li>Caso algo possa danificar sua ferramenta, ela recebe 50 Pontos de Armadura contra danos futuros.</li></ul>
<p>Os benefícios acima duram até seu próximo descanso longo.</p>`),
  feat(31, 0, 2, "Criar Componentes", "criar-componentes", [wisdom(7)],
    `<p>Você se torna capaz de forjar componentes que podem ser utilizados em barreiras e feitiços por criaturas para aprimorar sua força. Ao consumir 40 Pontos de Energia Amaldiçoada e 4 horas, você pode forjar um item qualquer que pode ter um dos seguintes efeitos:</p>
<ul><li><strong>Catalisador de Barreira:</strong> Você dobra a quantidade de Pontos de Vida da Barreira.</li><li><strong>Cristal de Amplificação:</strong> Você reduz o custo de um feitiço a 1 Ponto de Energia Amaldiçoada (máximo de 30 PA de redução) ou faz com que o dano dele seja considerado um crítico (não soma com outros críticos).</li></ul>
<p>Os itens acima são consumíveis e desaparecem após utilizados uma única vez. Você só pode manter um número deles criados igual à metade do seu atributo de Sabedoria (arredondado para baixo).</p>`),
  feat(32, 0, 3, "Forja Amaldiçoada", "forja-amaldicoada", ["Criar Componentes", wisdom(7)],
    `<p>Sua maestria sobre forjar com energia amaldiçoada cresceu o suficiente para permitir que você crie verdadeiras ferramentas. Ao receber a ajuda de uma criatura, ou apenas sozinho, você pode colocar uma ou mais partes do Feitiço dela dentro de um objeto, criando uma ferramenta amaldiçoada.</p>
<p>Você pode criar acessórios ou armas como Ferramentas, e o nível delas depende da força da criatura que te ajudou e da sua maestria de criação:</p>
<table><thead><tr><th>Grau</th><th>Nível da criatura</th><th>CD</th><th>Multiplicador de custo</th></tr></thead><tbody><tr><td>4º Grau</td><td>5 ou inferior</td><td>18</td><td>1</td></tr><tr><td>3º Grau</td><td>6 a 10</td><td>21</td><td>5</td></tr><tr><td>2º Grau</td><td>11 a 14</td><td>23</td><td>20</td></tr><tr><td>1º Grau</td><td>15 a 19</td><td>26</td><td>100</td></tr><tr><td>Grau Especial</td><td>20 ou superior</td><td>30</td><td>1.000</td></tr></tbody></table>
<p>Cada tentativa consome uma quantidade de Yen igual a 100.000 vezes o grau referente da Ferramenta, conforme o multiplicador de custo acima.</p>
<p>Para cada tentativa, você deve realizar um Teste de Atributo de Feitiçaria especial. O cálculo do bônus dele é feito utilizando seu atributo de (Agilidade + Sabedoria) / 2.</p>`),
  feat(33, 0, 4, "Evolução do Aço", "evolucao-do-aco", ["Forja Amaldiçoada", wisdom(8)],
    `<p>Suas habilidades em criar ferramentas também permitem que você possa aprimorá-las. Ao usar metade da sua energia amaldiçoada em um processo de 8 horas, você pode realizar um Teste de Atributo de Feitiçaria Especial usando o mesmo cálculo da “Forja Amaldiçoada”. Com CD 15 para tentar modificar uma de 4º grau, aumentando +3 para cada grau acima.</p>
<p>Em caso de sucesso, você reforja a arma com 1 grau acima. Entretanto, uma falha faz com que a arma não possa mais ser reforjada.</p><p>Você só pode aprimorar uma arma dessa forma uma vez.</p>`),
  feat(34, 0, 5, "Obra-Prima", "obra-prima", ["Evolução do Aço", wisdom(10)],
    `<p>Você sente que se preparou por toda sua vida por esse momento e está pronto para criar uma obra de arte como nunca vista. Ao pedir a ajuda de um feiticeiro, você pode usar um processo de 7 dias para criar uma Ferramenta de Grau Especial com 100% de chance de sucesso.</p>
<p>Essa ferramenta pode conter o Feitiço Básico e Estendido completo do feiticeiro dentro dela, junto de todas as suas habilidades.</p><p>Você nunca mais pode criar outra obra-prima.</p>`,
    { uses: { max: "1", spent: 0, recovery: [] } }),
  feat(35, 1, 1, "Entendimento Profundo", "entendimento-profundo", [wisdomOrPresence(6)],
    `<p>Você entendeu a natureza superficial dos mecanismos por trás da alma dos indivíduos. Enquanto isso não te dá grandes habilidades de combate, ela te permite manipular o suficiente da alma para criar objetos amaldiçoados.</p>
<p>Ao adquirir essa característica, você recebe 5 Pontos de Resistência a dano na Alma adicionais aos que já possuir e qualquer habilidade que afete sua alma que possa ultrapassar defesas de alguma forma é barrada normalmente pela sua energia amaldiçoada, permitindo que você se proteja tão bem quanto poderia contra ataques físicos.</p>
<p>Você também é capaz de voltar como um Espírito Amaldiçoado caso não seja morto por um Feiticeiro.</p>`,
    { effects: [{ _id: "jj2createfx00001", name: "Resistência 5 (Alma)", img: icon("entendimento-profundo"),
      type: "base", system: { changes: [{ key: "system.legacy2.resistances.soul.value", type: "add", value: 5,
        priority: 20, phase: "initial" }] },
      disabled: false, transfer: true, statuses: [], flags: {} }] }),
  feat(36, 1, 2, "Criação de Objetos Amaldiçoados", "criacao-de-objetos-amaldicoados", ["Entendimento Profundo", wisdomOrPresence(6)],
    `<p>Você aprendeu a concentrar a essência das criaturas, sejam feiticeiros ou espíritos, para criar objetos amaldiçoados. Esses objetos não têm sempre uma finalidade ruim, podendo ser uma forma de selar uma criatura impossível de ser derrotada ou apenas prender um espírito em um local específico.</p>
<p>Quando um Espírito Amaldiçoado cair a menos de 25 Pontos de Vida ou um Feiticeiro cair inconsciente, você pode usar 6 Pontos de Ação [⬢⬢⬢⬢⬢⬢] e 10 Pontos de Energia para selar a essência dele em um objeto qualquer ao realizar um Teste de Atributo de Sobrenatural CD 6 + ND da criatura.</p>
<p>Um objeto amaldiçoado é indestrutível, fazendo com que a criatura presa a ele possa aparecer e se mover até 100 metros de distância dele, mas nunca pode carregar o objeto ela mesma.</p>
<p>Se a criatura for reduzida a 0 Pontos de Vida, ela volta para dentro do objeto e recupera 1 Ponto de Vida por hora, até chegar ao valor máximo e poder sair novamente.</p><p>O objeto pode ser selado para impedir que a criatura saia.</p>`),
  feat(37, 1, 3, "Experimentos Mortais", "experimentos-mortais", ["Criação de Objetos Amaldiçoados", wisdomOrPresence(7)],
    `<p>Seu entendimento sobre a alma e a energia amaldiçoada permitem que você realize experimentos proibidos para aumentar sua própria força. Ao integrar um objeto amaldiçoado ao seu corpo, você é capaz de receber um dos seguintes benefícios:</p>
<ul><li>Você recebe 1 Ponto de Vida;</li><li>Você recebe 2 Pontos de Energia Amaldiçoada;</li><li>Você recebe o equivalente a 1 Treinamento Intenso.</li></ul>
<p>Ao integrar um objeto dessa forma, você pode escolher uma habilidade do arquétipo da criatura que ela pudesse utilizar e que você possa executar só com sua energia amaldiçoada ou corpo físico e aprendê-la.</p>
<p>Você só pode manter uma dessas por vez e sempre deve escolher uma do último objeto integrado.</p><p>A partir do 5º objeto integrado, seus olhos ficam negros e veias negras começam a se espalhar a partir do seu coração.</p>`),
  feat(38, 1, 4, "Modificação Tenebrosa", "modificacao-tenebrosa", ["Experimentos Mortais", wisdomOrPresence(7)],
    `<p>Você passou muito tempo estudando como o corpo humano funciona, como gera energia amaldiçoada e como as almas interagem na busca de achar uma forma de evolução seja para si mesmo, outra criatura ou para atingir um objetivo específico.</p>
<p>Você se torna capaz de transformar uma criatura em um Receptáculo em um processo lento e doloroso, assim como modificar uma pessoa o suficiente para que a prole dela tenha as características de um. Ao sacrificar 100 vidas no processo de estudo, você é capaz de criar um dos seguintes benefícios:</p>
<ul><li>Você transforma uma criatura em um Receptáculo, podendo ser a si mesmo;</li><li>Você pode criar Fetos Amaldiçoados, colocando o Feitiço que desejar e tiver acesso neles;</li><li>Você pode pegar uma criatura que morreu na sua frente e aprisionar sua alma, dando vida a uma maldição com as memórias dela após 30 dias.</li></ul>
<p>Você deve sacrificar 100 vidas humanas toda vez que quiser usar um dos benefícios acima.</p>`),
  feat(39, 1, 5, "Criação Profana", "criacao-profana", ["Modificação Tenebrosa", wisdomOrPresence(9)],
    `<p>Após muito estudo, experimentos e sacrifícios em busca do conhecimento, você se tornou capaz de criar criaturas perfeitas para o Jujutsu, desde que as condições sejam cumpridas.</p>
<p>Você pode pegar dois irmãos e após 30 dias de experimentos, realizar um Teste de Atributo de Sobrenatural CD 25. Em caso de sucesso, você cria uma criatura com a “Estrutura Corporal Anômala”.</p><p>Se as criaturas utilizadas forem gêmeos, você tem sucesso automático no procedimento ao fim dos 30 dias.</p>`)
]);
