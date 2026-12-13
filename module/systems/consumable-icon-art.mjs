/** Stock IDs and previous artwork match the consumables authored in the equipment compendium. */
export const CONSUMABLE_ICON_ART = Object.freeze([
  ["KAtetNqtgMdxadVI", "ampola-de-anestesia", "icons/consumables/potions/potion-bottle-corked-white.webp"],
  ["mQ2OpzBccTMzTqpS", "antidoto", "icons/consumables/potions/bottle-conical-corked-labeled-shell-cyan.webp"],
  ["gzcdQFdvkFFX43ws", "caixa-de-maquiagem", "icons/containers/boxes/box-gift-white.webp"],
  ["qKllXKmi6gawmPLT", "combustivel-de-maquina", "icons/containers/barrels/barrel-drum-steel-oil.webp"],
  ["as6hLvnnY2YMzE9K", "frasco-de-acido", "icons/consumables/potions/bottle-conical-fumes-green.webp"],
  ["BuJgD0OIgtk3LKiK", "gas-do-sono", "icons/consumables/potions/flask-ornate-skull-green.webp"],
  ["bU2feH6LVTr5Xxlj", "gas-inflamavel", "icons/magic/fire/projectile-smoke-swirl-red.webp"],
  ["MidqHgabh869tyIs", "nucleo-de-energia", "icons/commodities/tech/tube-chamber-lightning.webp"],
  ["j8kxs6lvoQmdqUdp", "pacote-de-isca-de-peixe", "icons/tools/fishing/bobber-red-spiral.webp"],
  ["Ia5495Bz6bptpE8w", "pacote-de-polvora", "icons/containers/bags/coinpouch-leather-grey.webp"],
  ["XAU5sewVDlEGYX17", "pilha-bateria", "icons/commodities/tech/cylinder-blue.webp"],
  ["It4flDanrmagwNdT", "racao-de-viagem", "icons/consumables/grains/breadsticks-crackers-wrapped-ration-brown.webp"],
  ["MP6KYorFLUwp9cJ9", "racao-militar", "icons/consumables/food/steak-aged-brown.webp"],
  ["zPeiX0TFy1CxhNbJ", "racao-para-animais", "icons/consumables/plants/dried-herb-bundle-brown.webp"],
  ["HDmy4ldGI0xmvAVb", "refeicao", "icons/consumables/food/plate-pasta-noodles-white-red.webp"],
  ["Nhl5g4CRmDzqAxMP", "tabaco", "icons/consumables/plants/herb-tied-bundle-dried-yellow.webp"],
  ["F0wbmXHkpbFgcwUH", "tubo-de-ensaio", "icons/tools/laboratory/vial-orange.webp"],
  ["OCskaVcvjAfkcDkO", "veneno-basico", "icons/consumables/potions/bottle-corked-green.webp"]
].map(([id, slug, previousImg]) => Object.freeze({ id, previousImg, type: "consumable", allActivities: true,
  img: `systems/jujutsu-system/assets/consumiveis-pintados-v1/${id.toLowerCase()}-${slug}.webp` })));
