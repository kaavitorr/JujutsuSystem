export function canEditJapan() {
  const user = globalThis.game?.user;
  return user?.isGM === true && user.can?.("SETTINGS_MODIFY") === true;
}

export const japanReadOnly = "Somente leitura. É preciso permissão para alterar as configurações do mundo.";

// Um mundo já aberto pode servir a lista anterior de estilos até reiniciar.
export function ensureJapanStyle(name) {
  const url = new URL(`../../less/jujutsu-${name}.css`, import.meta.url);
  if (Array.from(document.styleSheets).some(sheet => sheet.href && !sheet.disabled
    && new URL(sheet.href).pathname === url.pathname)) return;
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = url.href;
  link.addEventListener("error", () => console.error("Jujutsu | Falha ao carregar CSS", link.href), {once:true});
  document.head.append(link);
}

// Os atalhos podem ser ativados em qualquer ordem pelo Legacy Hub.
export function japanHud() {
  const top = document.getElementById("ui-top");
  if (!top) return null;
  let row = top.querySelector("#jj-navigation-hud");
  if (!row) {
    row = document.createElement("div");
    row.id = "jj-navigation-hud";
    row.setAttribute("role", "group");
    row.setAttribute("aria-label", "Navegação pelo Japão");
    top.append(row);
  }
  return row;
}
