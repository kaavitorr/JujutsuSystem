/** Native equipment catalog IDs keep utility artwork portable across compendium imports. */
export const UTENSIL_ICON_ART = Object.freeze([
  ["lo7gGNxsoiRFn2gT", "asa-delta", "Imagens/CoolClips_vc063720.png"],
  ["15SKxH5DAM7O4ffB", "bau", "icons/containers/chest/chest-simple-walnut.webp"],
  ["QjEApPvu4bSFs9o8", "cofre", "icons/containers/chest/chest-reinforced-stone.webp"],
  ["VKDV3nLtQba72BqN", "telefone", "Imagens%20Hunter/telefone.webp"],
  ["t194VwbC3qvuZhQg", "celular", "Imagens%20Hunter/4866880.webp"],
  ["cOHFGncHOJOiQjxP", "chip-de-criptografia", "Imagens%20Hunter/2838005.webp"],
  ["LSK47xB3ucy2GFiF", "camera-fotografica", "Imagens%20Hunter/project-preview-large-2.webp"],
  ["OlwwXUBs4zIECy25", "rastreador", "Imagens%20Hunter/11451182.webp"],
  ["s8ozOAyZgvrjD9q0", "computador", "Imagens%20Hunter/4703650.webp"],
  ["wvMcFXtRVXPigr6k", "notebook", "Imagens%20Hunter/3616729.webp"],
  ["InwYeLRpevOgH0fq", "gps", "Imagens%20Hunter/2117057.webp"],
  ["hjcxX9fXfvQkjkaH", "bussola", "icons/tools/navigation/compass-brass-blue-red.webp"],
  ["q60zFssOuHeYaBT9", "terno", "Imagens%20Hunter/3bc710c872fb31508b8ec737a60b538d.webp"],
  ["aTwrXNOZsKhbFUOa", "colete-de-kevlar", "Imagens%20Hunter/4177473.webp"],
  ["1crKnMxuQUTQJgGr", "roupa-de-gala", "icons/equipment/chest/robe-layered-teal.webp"],
  ["0343uTU8eOsCswLj", "roupa-especial", "icons/equipment/chest/robe-layered-purple.webp"]
].map(([id, slug, previousImg]) => Object.freeze({ id, previousImg, type: "loot", allActivities: true,
  img: `systems/jujutsu-system/assets/utensilios-pintados-v1/${id.toLowerCase()}-${slug}.webp` })));
