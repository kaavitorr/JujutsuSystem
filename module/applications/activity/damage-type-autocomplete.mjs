const damageTypeQuery = text => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();

/**
 * Suggest configured damage types at the cursor without changing other parts of the formula.
 * @param {HTMLElement} element  The rendered activity or attack dialog.
 */
export function mountDamageTypeAutocomplete(element) {
  const input = element.querySelector('input[name="legacy2.danoAdicional"]');
  const list = element.querySelector(".jj2-damage-type-options");
  if (!input || !list || input.hasAttribute("aria-controls")) return;

  const choices = Object.entries(CONFIG.DND5E.damageTypes)
    .map(([key, { label }]) => ({ key, label: game.i18n.localize(label) }))
    .sort((a, b) => a.label.localeCompare(b.label, "pt-BR"));
  input.setAttribute("aria-controls", list.id);
  let range, matches = [], active = 0;

  function close() {
    list.hidden = true;
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
  }

  function highlight(index) {
    active = (index + matches.length) % matches.length;
    for (const [i, option] of Array.from(list.children).entries()) {
      option.setAttribute("aria-selected", String(i === active));
    }
    const option = list.children[active];
    input.setAttribute("aria-activedescendant", option.id);
    // Scroll only the option list, keeping the input in view.
    if (option.offsetTop < list.scrollTop) list.scrollTop = option.offsetTop;
    const bottom = option.offsetTop + option.offsetHeight;
    if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
  }

  function update() {
    const caret = input.selectionStart;
    const tag = input.value.slice(0, caret).match(/\[([\p{L}\p{M}\p{N}_ -]*)$/u);
    if (!tag || caret !== input.selectionEnd) return close();
    const suffix = input.value.slice(caret).match(/^[\p{L}\p{M}\p{N}_ -]*\]|^[\p{L}\p{M}\p{N}_]*/u)[0];
    range = [tag.index + 1, caret + suffix.length];
    const query = damageTypeQuery(tag[1]);
    matches = choices.filter(({ label }) => damageTypeQuery(label).includes(query));
    if (!matches.length) matches = choices.filter(({ key }) => key.includes(query));
    if (!matches.length) return close();

    const options = matches.map(({ label }, i) => {
      const option = list.ownerDocument.createElement("li");
      option.id = `${list.id}-${i}`;
      option.dataset.index = i;
      option.setAttribute("role", "option");
      option.textContent = label;
      return option;
    });
    list.replaceChildren(...options);
    list.hidden = false;
    list.scrollTop = 0;
    input.setAttribute("aria-expanded", "true");
    highlight(0);
  }

  function select(index) {
    input.setRangeText(`${matches[index].key}]`, ...range, "end");
    close();
  }

  input.addEventListener("input", event => { if (!event.isComposing) update(); });
  input.addEventListener("compositionend", update);
  input.addEventListener("click", update);
  input.addEventListener("blur", close);
  input.addEventListener("keyup", event => {
    if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) update();
  });
  input.addEventListener("keydown", event => {
    if (list.hidden || event.isComposing) return;
    const directions = { ArrowDown: 1, ArrowUp: -1 };
    if (!Object.hasOwn(directions, event.key) && !["Enter", "Escape"].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === "Enter") select(active);
    else if (event.key === "Escape") close();
    else highlight(active + directions[event.key]);
  });
  list.addEventListener("mousedown", event => {
    if (event.target.closest("[role='option']")) event.preventDefault();
  });
  list.addEventListener("click", event => {
    const option = event.target.closest("[data-index]");
    if (option && !list.hidden) select(Number(option.dataset.index));
  });
}
