/** Habilidades de Combate — texto do autor (Guerrilheiro e Mestre das Armas).
 * O catálogo incremental preserva os IDs e o restante do compêndio editado in-game.
 */
export const COMBAT_CATEGORY = Object.freeze({
  "_id": "jj2livfold000001",
  "name": "Habilidades de Combate",
  "color": "#a85637",
  "sort": 550000
});

export const COMBAT_PATHS = Object.freeze([
  {
    "_id": "jj2livfold000003",
    "name": "Guerrilheiro",
    "description": "A segunda disciplina entre as Habilidades de Combate é a de Guerrilheiro. Você aprende a utilizar sua energia amaldiçoada ou Vigor para lutar de forma mais eficiente, desencadeando desde habilidades simples, até as mais poderosas.",
    "sort": 200000,
    "aliases": []
  },
  {
    "_id": "jj2livfold000004",
    "name": "Mestre das Armas",
    "description": "A terceira disciplina entre as Habilidades de Combate é a de Mestre das Armas. Você aprende a tirar o máximo de eficiência do uso de Ferramentas Amaldiçoadas, recebendo diversas manobras.",
    "sort": 300000,
    "aliases": [
      "Perito em Ferramentas"
    ]
  }
]);

/** Remova apenas o vínculo antigo de Acerto Preciso com Guerrilheiro (sem apagar o item ou seus outros caminhos). */
export function combatSpecializationTreeMetadata(doc) {
  const esp = doc.flags?.["jujutsu-system"]?.especializacao;
  if (esp?.categoria !== COMBAT_CATEGORY.name || !(doc.name === "Acerto Preciso"
    || esp.chave === "Acerto Preciso" || doc.system?.identifier === "acerto-preciso")) return esp;
  const extra = esp.caminhosAdicionais ?? [];
  if (esp.caminho !== "Guerrilheiro" && !extra.includes("Guerrilheiro")) return esp;
  const remaining = extra.filter(path => path !== "Guerrilheiro");
  const caminho = esp.caminho === "Guerrilheiro" ? remaining.shift() ?? null : esp.caminho;
  return { ...esp, caminho, caminhosAdicionais: remaining };
}

// Enxurrada de Golpes é a primeira habilidade do Guerrilheiro; preserve a ordem dos itens já publicados.
export const COMBAT_SPECIALIZATIONS = Object.freeze([
  {
    "_id": "jj2livfeat000014",
    "name": "Enxurrada de Golpes",
    "type": "feat",
    "img": "systems/jujutsu-system/assets/skill-tree/especializacoes-v2/ataque-cadenciado.webp",
    "folder": "jj2livfold000003",
    "sort": 200000,
    "effects": [],
    "ownership": {
      "default": 0
    },
    "system": {
      "identifier": "enxurrada-de-golpes",
      "activities": {},
      "description": {
        "value": "<p>Você aprendeu a combinar suas técnicas e feitiços em sequências de ataques. Ao utilizar essa característica, você pode escolher até 3 técnicas para formar um combo, estabelecendo uma ordem de ativação em cadeia, na qual cada técnica deve ser utilizada antes que a próxima possa ser ativada.</p><p>Sempre que utilizar uma técnica de dano que tenha outra técnica de dano como requisito, sendo afetada por essa característica, você pode reduzir seu custo de ativação em 1 Ponto de Ação [⬢]. Caso uma terceira técnica tenha as duas anteriores como requisito, seu custo de ativação é reduzido em 2 Pontos de Ação [⬢⬢]. Nenhuma técnica pode ter seu custo de ativação reduzido para menos de 1 Ponto de Ação.</p><p>Após utilizar o combo, os requisitos estabelecidos para a sequência são removidos, e você não pode utilizar essa característica novamente até concluir um descanso longo.</p>",
        "chat": ""
      },
      "requirements": "",
      "prerequisites": {
        "level": null,
        "items": [],
        "repeatable": false
      },
      "uses": {
        "max": ""
      }
    },
    "flags": {
      "jujutsu-system": {
        "especializacao": {
          "categoria": "Habilidades de Combate",
          "caminho": "Guerrilheiro",
          "requisitos": [],
          "ordem": 2
        }
      }
    }
  },
  {
    "_id": "jj2livfeat000015",
    "name": "Surto do Guerrilheiro",
    "type": "feat",
    "img": "systems/jujutsu-system/assets/skill-tree/especializacoes-v2/aceleracao-subita.webp",
    "folder": "jj2livfold000003",
    "sort": 300000,
    "effects": [],
    "ownership": {
      "default": 0
    },
    "system": {
      "identifier": "surto-do-guerrilheiro",
      "activities": {},
      "description": {
        "value": "<p>Uma vez por turno, quando você anunciar a ativação de uma técnica e você não tiver Pontos de Ação para usar, você pode, receber 2 Pontos de Ação [⬢⬢] adicionais, mas você começa o próximo turno com 2 Pontos de Ação a menos.</p><p>Você só tem 3 usos dessa característica que são recuperados ao fim de um descanso longo.</p>",
        "chat": ""
      },
      "requirements": "",
      "prerequisites": {
        "level": null,
        "items": [],
        "repeatable": false
      },
      "uses": {
        "max": ""
      }
    },
    "flags": {
      "jujutsu-system": {
        "especializacao": {
          "categoria": "Habilidades de Combate",
          "caminho": "Guerrilheiro",
          "requisitos": [],
          "ordem": 3
        }
      }
    }
  },
  {
    "_id": "jj2livfeat000016",
    "name": "Lançamento Brutal",
    "type": "feat",
    "img": "systems/jujutsu-system/assets/skill-tree/especializacoes-v2/impacto-concussivo.webp",
    "folder": "jj2livfold000003",
    "sort": 400000,
    "effects": [],
    "ownership": {
      "default": 0
    },
    "system": {
      "identifier": "lancamento-brutal",
      "activities": {},
      "description": {
        "value": "<p>Ao usar 2 Pontos de Ação [⬢⬢] e 3 Pontos de Energia amaldiçoada, você desfere um chute contra o queixo da criatura inimiga, lançando-a para o alto, mas sem causar dano.</p><p>No momento que ela for cair no chão, você pode usar uma técnica contra o alvo. Ao atingir, ele sofre o dano normal da técnica com 1 dado adicional e é atirada uma quantidade de metros igual a 3 metros para cada 2 Pontos de Energia Amaldiçoada que a técnica utilizou. Em acerto crítico, ele é empurrado o dobro da distância.</p><p>Se a criatura colidir com um objeto ou estrutura de 1 metro de raio ou maior, ela sofre 1d6 de dano Contundente adicional para cada 3 metros que foi ou seria empurrada.</p>",
        "chat": ""
      },
      "requirements": "",
      "prerequisites": {
        "level": null,
        "items": [],
        "repeatable": false
      },
      "uses": {
        "max": ""
      }
    },
    "flags": {
      "jujutsu-system": {
        "especializacao": {
          "categoria": "Habilidades de Combate",
          "caminho": "Guerrilheiro",
          "requisitos": [],
          "ordem": 4
        }
      }
    }
  },
  {
    "_id": "jj2livfeat000017",
    "name": "Troca Letal",
    "type": "feat",
    "img": "systems/jujutsu-system/assets/skill-tree/especializacoes-v2/troca-arriscada.webp",
    "folder": "jj2livfold000003",
    "sort": 500000,
    "effects": [],
    "ownership": {
      "default": 0
    },
    "system": {
      "identifier": "troca-letal",
      "activities": {},
      "description": {
        "value": "<p>Quando uma criatura realizar uma jogada de ataque ou técnica, você pode escolher ser atingido automaticamente pelo ataque e ela rola só para definir um crítico que não pode ser negado por características se recebido dessa forma.</p><p>Quando isso ocorrer, você pode gastar 1 Ponto de Ação [⬢] e 3 Pontos de Energia Amaldiçoada como Reação para receber resistência 5 contra o tipo de dano do ataque. Se for um ataque ou técnica corpo-a-corpo, você golpeia os membros do alvo em pontos sensíveis, causando seu dano normal e impondo 4 desvantagens na próxima jogada de acerto que ela realizar.</p><p>Em caso de uma técnica a distância, você dispersa parte do ataque e atira essa energia dispersa em uma criatura a sua escolha a até 10 metros de distância. Em caso de acerto, ela sofre metade do dano do ataque, até um máximo igual 3 vezes o seu Atributo de Constituição.</p><p>Você só pode utilizar essa característica uma vez por turno.</p>",
        "chat": ""
      },
      "requirements": "",
      "prerequisites": {
        "level": null,
        "items": [],
        "repeatable": false
      },
      "uses": {
        "max": ""
      }
    },
    "flags": {
      "jujutsu-system": {
        "especializacao": {
          "categoria": "Habilidades de Combate",
          "caminho": "Guerrilheiro",
          "requisitos": [],
          "ordem": 5
        }
      }
    }
  },
  {
    "_id": "jj2livfeat000018",
    "name": "Ímpeto do Bastião",
    "type": "feat",
    "img": "systems/jujutsu-system/assets/skill-tree/especializacoes-v2/bastiao.webp",
    "folder": "jj2livfold000003",
    "sort": 600000,
    "effects": [],
    "ownership": {
      "default": 0
    },
    "system": {
      "identifier": "impeto-do-bastiao",
      "activities": {},
      "description": {
        "value": "<p><em><strong>Requisito:</strong> Constituição 7 ou superior.</em></p><p>Você é uma criatura incrivelmente resiliente e utiliza da dor como fonte de poder. Desde que seu Atributo de Constituição seja igual ou superior ao seu atributo principal atual, toda vez que você sofrer dano de 8 ou superior, você recebe 1 Ponto de Resiliência. Você recebe 2 Pontos de Resiliência em caso de sofrer um crítico.</p><p>Você pode gastar 1 Ponto de Resiliência para receber 1 vantagem em uma rolagem de acerto, Salvaguarda ou Teste de Atributo, até um máximo de 6 usados por vez.</p><p>Você pode ter um número máximo de Pontos de Resiliência igual a metade do seu nível de personagem e eles só acumulam em combates contra criaturas inimigas.</p>",
        "chat": ""
      },
      "requirements": "7 Pontos de Constituição",
      "prerequisites": {
        "level": null,
        "items": [],
        "repeatable": false
      },
      "uses": {
        "max": ""
      }
    },
    "flags": {
      "jujutsu-system": {
        "especializacao": {
          "categoria": "Habilidades de Combate",
          "caminho": "Guerrilheiro",
          "requisitos": [
            "7 Pontos de Constituição"
          ],
          "ordem": 6
        }
      }
    }
  },
  {
    "_id": "jj2livfeat000019",
    "name": "Esquiva Milimétrica",
    "type": "feat",
    "img": "systems/jujutsu-system/assets/skill-tree/especializacoes-v2/evasao-de-contra-ataque.webp",
    "folder": "jj2livfold000003",
    "sort": 700000,
    "effects": [],
    "ownership": {
      "default": 0
    },
    "system": {
      "identifier": "esquiva-milimetrica",
      "activities": {},
      "description": {
        "value": "<p><em><strong>Requisito:</strong> Agilidade 6 ou Superior</em></p><p>Uma vez por turno, quando uma criatura causar um acerto crítico ao te atacar, você pode gastar 1 Ponto de Ação [⬢] e 8 PA como Reação para desviar da maior parte do dano, transformando em dano comum e desferir uma jogada de ataque (Comum) corpo-a-corpo contra a cabeça do alvo.</p><p>Em caso de acerto, ele deve realizar uma Salvaguarda de Vontade para não receber a condição “Exposto” até o início do próximo turno dele.</p><p>Essa característica não afeta um Fulgor Negro.</p>",
        "chat": ""
      },
      "requirements": "6 Pontos de Agilidade",
      "prerequisites": {
        "level": null,
        "items": [],
        "repeatable": false
      },
      "uses": {
        "max": ""
      }
    },
    "flags": {
      "jujutsu-system": {
        "especializacao": {
          "categoria": "Habilidades de Combate",
          "caminho": "Guerrilheiro",
          "requisitos": [
            "6 Pontos de Agilidade"
          ],
          "ordem": 7
        }
      }
    }
  },
  {
    "_id": "jj2livfeat000020",
    "name": "Furacão de Energia",
    "type": "feat",
    "img": "systems/jujutsu-system/assets/skill-tree/especializacoes-v2/resistencia-superior.webp",
    "folder": "jj2livfold000003",
    "sort": 800000,
    "effects": [],
    "ownership": {
      "default": 0
    },
    "system": {
      "identifier": "furacao-de-energia",
      "activities": {},
      "description": {
        "value": "<p><em><strong>Requisito:</strong> Constituição 7 ou Superior</em></p><p>Sua habilidade de resistir a dor é reforçada por quantidades imensas de Energia Amaldiçoada. Você pode escolher consumir metade do seu valor de Refinamento para receber resistência 15 a todos os tipos de dano que duram até o início do seu próximo turno.</p><p>Essa característica não consome ações e pode ser usada como Reação, mas não pode ser ativada novamente até o início do próximo encontro.</p>",
        "chat": ""
      },
      "requirements": "7 Pontos de Constituição",
      "prerequisites": {
        "level": null,
        "items": [],
        "repeatable": false
      },
      "uses": {
        "max": ""
      }
    },
    "flags": {
      "jujutsu-system": {
        "especializacao": {
          "categoria": "Habilidades de Combate",
          "caminho": "Guerrilheiro",
          "requisitos": [
            "7 Pontos de Constituição"
          ],
          "ordem": 8
        }
      }
    }
  },
  {
    "_id": "jj2livfeat000021",
    "name": "Ataque Predatório",
    "type": "feat",
    "img": "systems/jujutsu-system/assets/skill-tree/especializacoes-v2/ataque-cruel.webp",
    "folder": "jj2livfold000003",
    "sort": 900000,
    "effects": [],
    "ownership": {
      "default": 0
    },
    "system": {
      "identifier": "ataque-predatorio",
      "activities": {},
      "description": {
        "value": "<p><em><strong>Requisito:</strong> 20 Habilidades de Especialização</em></p><p>Quando uma criatura tiver sofrido um efeito negativo ou condição negativa, que não tenha sido causada por você, desde o início da rodada anterior e ainda estiver sendo afetada, você pode avançar contra ela consumindo 4 Pontos de Ação [⬢⬢⬢⬢] e 8 PA, desferindo 4 ataques Comuns contra ela.</p><p>Se você atingir os 4, ela deve realizar uma Salvaguarda de Fortitude para não receber a condição “Atordoado” até o fim do próximo turno dela e todas as condições ou efeitos negativos que estavam afetando o corpo dela antes são removidos.</p><p>O atordoado causado por essa característica não serve como efeito negativo para ativar ela própria, seja de si mesmo ou outra criatura.</p>",
        "chat": ""
      },
      "requirements": "20 Habilidades de Especialização",
      "prerequisites": {
        "level": null,
        "items": [],
        "repeatable": false
      },
      "uses": {
        "max": ""
      }
    },
    "flags": {
      "jujutsu-system": {
        "especializacao": {
          "categoria": "Habilidades de Combate",
          "caminho": "Guerrilheiro",
          "requisitos": [
            "20 Habilidades de Especialização"
          ],
          "ordem": 9
        }
      }
    }
  },
  {
    "_id": "jj2livfeat000022",
    "name": "Aparo Preciso",
    "type": "feat",
    "img": "systems/jujutsu-system/assets/skill-tree/especializacoes-v2/defesa-absoluta.webp",
    "folder": "jj2livfold000004",
    "sort": 100000,
    "effects": [],
    "ownership": {
      "default": 0
    },
    "system": {
      "identifier": "aparo-preciso",
      "activities": {},
      "description": {
        "value": "<p><em><strong>Requisito:</strong> Ferramenta Amaldiçoada</em></p><p>Você aprendeu a utilizar sua ferramenta com maestria para defesa. Até 3 vezes por encontro, quando você for alvo de uma rolagem de acerto, você pode usar 1 Ponto de Ação [⬢] como Reação, para aumentar sua Classe de Resistência em um valor adicional igual metade do seu Atributo de Intelecto contra aquele ataque.</p><p>Você também pode usar essa característica como Reação, para aumentar sua Classe de Resistência em +2, podendo ver o resultado da rolagem antes. Essa forma não possui limite de usos.</p>",
        "chat": ""
      },
      "requirements": "Ferramenta Amaldiçoada",
      "prerequisites": {
        "level": null,
        "items": [],
        "repeatable": false
      },
      "uses": {
        "max": ""
      }
    },
    "flags": {
      "jujutsu-system": {
        "especializacao": {
          "categoria": "Habilidades de Combate",
          "caminho": "Mestre das Armas",
          "requisitos": [
            "Ferramenta Amaldiçoada"
          ],
          "ordem": 1
        }
      }
    }
  },
  {
    "_id": "jj2livfeat000023",
    "name": "Desviar Ataque",
    "type": "feat",
    "img": "systems/jujutsu-system/assets/skill-tree/especializacoes-v2/reflexo-marcial.webp",
    "folder": "jj2livfold000004",
    "sort": 200000,
    "effects": [],
    "ownership": {
      "default": 0
    },
    "system": {
      "identifier": "desviar-ataque",
      "activities": {},
      "description": {
        "value": "<p><em><strong>Requisito:</strong> Ferramenta Amaldiçoada</em></p><p>Toda vez que uma criatura errar um ataque contra você, seja naturalmente ou pelo “Aparo Preciso”, você pode, como Reação, usar 1 Ponto de Ação [⬢] para desviar o ataque para uma criatura a até 1 metro da criatura. Você não pode fazer o ataque atingir ela própria.</p>",
        "chat": ""
      },
      "requirements": "Ferramenta Amaldiçoada",
      "prerequisites": {
        "level": null,
        "items": [],
        "repeatable": false
      },
      "uses": {
        "max": ""
      }
    },
    "flags": {
      "jujutsu-system": {
        "especializacao": {
          "categoria": "Habilidades de Combate",
          "caminho": "Mestre das Armas",
          "requisitos": [
            "Ferramenta Amaldiçoada"
          ],
          "ordem": 2
        }
      }
    }
  },
  {
    "_id": "jj2livfeat000024",
    "name": "Defletir",
    "type": "feat",
    "img": "systems/jujutsu-system/assets/skill-tree/especializacoes-v2/defesa-desesperada.webp",
    "folder": "jj2livfold000004",
    "sort": 300000,
    "effects": [],
    "ownership": {
      "default": 0
    },
    "system": {
      "identifier": "defletir",
      "activities": {},
      "description": {
        "value": "<p><em><strong>Requisito:</strong> Ferramenta Amaldiçoada, Desviar Ataque</em></p><p>Você pode gastar 2 Pontos de Ação [⬢⬢] como Reação, para fazer uma jogada de acerto. Até o início do seu próximo turno, todo ataque a distância ou técnicas de ataque a distância com 4 dados de dano principal ou menor e que tenha um resultado final da rolagem menor que o resultado na sua rolagem de acerto, você deflete, negando o dano.</p><p>Se o ataque usar projéteis físicos e o erro seria um crítico contra sua Classe de Resistência, você pode enviar o ataque de volta a criatura inimiga fazendo uma nova rolagem de acerto.</p>",
        "chat": ""
      },
      "requirements": "Ferramenta Amaldiçoada, Desviar Ataque",
      "prerequisites": {
        "level": null,
        "items": [],
        "repeatable": false
      },
      "uses": {
        "max": ""
      }
    },
    "flags": {
      "jujutsu-system": {
        "especializacao": {
          "categoria": "Habilidades de Combate",
          "caminho": "Mestre das Armas",
          "requisitos": [
            "Ferramenta Amaldiçoada",
            "Desviar Ataque"
          ],
          "ordem": 3
        }
      }
    }
  },
  {
    "_id": "jj2livfeat000025",
    "name": "Sempre Preparado",
    "type": "feat",
    "img": "systems/jujutsu-system/assets/skill-tree/especializacoes-v2/leitura-perfeita.webp",
    "folder": "jj2livfold000004",
    "sort": 400000,
    "effects": [],
    "ownership": {
      "default": 0
    },
    "system": {
      "identifier": "sempre-preparado",
      "activities": {},
      "description": {
        "value": "<p><em><strong>Requisito:</strong> Ferramenta Amaldiçoada, Defletir</em></p><p>Você sempre possui uma vantagem contra criaturas abaixo de você na iniciativa. Caso uma criatura tiver uma característica similar à do “Emboscada”, você a nega sobre si mesmo.</p>",
        "chat": ""
      },
      "requirements": "Ferramenta Amaldiçoada, Defletir",
      "prerequisites": {
        "level": null,
        "items": [],
        "repeatable": false
      },
      "uses": {
        "max": ""
      }
    },
    "flags": {
      "jujutsu-system": {
        "especializacao": {
          "categoria": "Habilidades de Combate",
          "caminho": "Mestre das Armas",
          "requisitos": [
            "Ferramenta Amaldiçoada",
            "Defletir"
          ],
          "ordem": 4
        }
      }
    }
  },
  {
    "_id": "jj2livfeat000026",
    "name": "Controle Sobrenatural",
    "type": "feat",
    "img": "systems/jujutsu-system/assets/skill-tree/especializacoes-v2/dispersao-de-energia.webp",
    "folder": "jj2livfold000004",
    "sort": 500000,
    "effects": [],
    "ownership": {
      "default": 0
    },
    "system": {
      "identifier": "controle-sobrenatural",
      "activities": {},
      "description": {
        "value": "<p><em><strong>Requisito:</strong> Ferramenta Amaldiçoada, Defletir</em></p><p>Você aprendeu a utilizar os ataques dos inimigos como poder para si mesmo ao dominar a energia amaldiçoada inimiga e imbuir em sua arma. Quando uma criatura errar uma técnica que tenha você como alvo desde o fim do seu turno anterior, você pode gastar 1 Ponto de Ação [⬢] no seu turno para absorver a energia amaldiçoada dispersa da criatura na sua arma, fazendo sua arma receber dano adicional igual a metade do custo de PA que a criatura consumiu, até um máximo igual seu nível de personagem.</p><p>Esse efeito dura até o fim do seu próximo turno ou você pode consumir metade do seu valor de refinamento para aumentar a duração para 1 minuto enquanto você mantiver a Concentração.</p><p>Se o ataque era elemental, você pode transformar até metade do seu dano causado com a arma em dano do mesmo tipo do ataque absorvido.</p>",
        "chat": ""
      },
      "requirements": "Ferramenta Amaldiçoada, Defletir",
      "prerequisites": {
        "level": null,
        "items": [],
        "repeatable": false
      },
      "uses": {
        "max": ""
      }
    },
    "flags": {
      "jujutsu-system": {
        "especializacao": {
          "categoria": "Habilidades de Combate",
          "caminho": "Mestre das Armas",
          "requisitos": [
            "Ferramenta Amaldiçoada",
            "Defletir"
          ],
          "ordem": 5
        }
      }
    }
  },
  {
    "_id": "jj2livfeat000027",
    "name": "Fúria de Metal",
    "type": "feat",
    "img": "systems/jujutsu-system/assets/skill-tree/especializacoes-v2/lamina-partida.webp",
    "folder": "jj2livfold000004",
    "sort": 600000,
    "effects": [],
    "ownership": {
      "default": 0
    },
    "system": {
      "identifier": "furia-de-metal",
      "activities": {},
      "description": {
        "value": "<p><em><strong>Requisito:</strong> Ferramenta Amaldiçoada, Defletir</em></p><p>Toda vez que você realizar uma jogada de ataque corpo-a-corpo ou a distância contra uma criatura ou uma Técnica de 5 ou menos dados de dano, você pode se mover 3 metros para uma direção qualquer. Se você parar no alcance de outra criatura, você pode usar a mesma rolagem para realizar um ataque contra ela usando as mesmas ações.</p>",
        "chat": ""
      },
      "requirements": "Ferramenta Amaldiçoada, Defletir",
      "prerequisites": {
        "level": null,
        "items": [],
        "repeatable": false
      },
      "uses": {
        "max": ""
      }
    },
    "flags": {
      "jujutsu-system": {
        "especializacao": {
          "categoria": "Habilidades de Combate",
          "caminho": "Mestre das Armas",
          "requisitos": [
            "Ferramenta Amaldiçoada",
            "Defletir"
          ],
          "ordem": 6
        }
      }
    }
  },
  {
    "_id": "jj2livfeat000028",
    "name": "Maestria do Aço",
    "type": "feat",
    "img": "systems/jujutsu-system/assets/skill-tree/especializacoes-v2/deus-da-lamina.webp",
    "folder": "jj2livfold000004",
    "sort": 700000,
    "effects": [],
    "ownership": {
      "default": 0
    },
    "system": {
      "identifier": "maestria-do-aco",
      "activities": {},
      "description": {
        "value": "<p><em><strong>Requisito:</strong> Ferramenta Amaldiçoada, Fúria de Metal</em></p><p>Todas as suas perícias com armas recebem a mesma quantidade de Pontos de Perícia que a sua perícia de arma com o maior valor, com exceção de Natural e Desarmado. Por exemplo, se você for tiver 3 Pontos de Proficiência distribuídos em “Leve”, todas as outras também recebem proficiência equivalente a 3 pontos.</p>",
        "chat": ""
      },
      "requirements": "Ferramenta Amaldiçoada, Fúria de Metal",
      "prerequisites": {
        "level": null,
        "items": [],
        "repeatable": false
      },
      "uses": {
        "max": ""
      }
    },
    "flags": {
      "jujutsu-system": {
        "especializacao": {
          "categoria": "Habilidades de Combate",
          "caminho": "Mestre das Armas",
          "requisitos": [
            "Ferramenta Amaldiçoada",
            "Fúria de Metal"
          ],
          "ordem": 7
        }
      }
    }
  },
  {
    "_id": "jj2livfeat000029",
    "name": "Aceleração Bélica",
    "type": "feat",
    "img": "systems/jujutsu-system/assets/skill-tree/especializacoes-v2/explosao-de-velocidade.webp",
    "folder": "jj2livfold000004",
    "sort": 800000,
    "effects": [],
    "ownership": {
      "default": 0
    },
    "system": {
      "identifier": "aceleracao-belica",
      "activities": {},
      "description": {
        "value": "<p><em><strong>Requisito:</strong> Ferramenta Amaldiçoada, Maestria do Aço, 20 Habilidades de Especialização</em></p><p>Toda vez que você causar crítico com uma técnica usando sua Ferramenta Amaldiçoada na proficiência “Mestre”, você recebe a condição “Acelerado” até o fim do seu turno seguinte.</p>",
        "chat": ""
      },
      "requirements": "Ferramenta Amaldiçoada, Maestria do Aço, 20 Habilidades de Especialização",
      "prerequisites": {
        "level": null,
        "items": [],
        "repeatable": false
      },
      "uses": {
        "max": ""
      }
    },
    "flags": {
      "jujutsu-system": {
        "especializacao": {
          "categoria": "Habilidades de Combate",
          "caminho": "Mestre das Armas",
          "requisitos": [
            "Ferramenta Amaldiçoada",
            "Maestria do Aço",
            "20 Habilidades de Especialização"
          ],
          "ordem": 8
        }
      }
    }
  }
]);

