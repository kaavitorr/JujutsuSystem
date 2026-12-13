import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { ICONES_CATEGORIA, ICONES_CAMINHO } from "../module/applications/actor/jj/skill-tree-map-2.mjs";
import { ORDEM_CATEGORIAS } from "../module/systems/especializacoes-2.mjs";

const root = new URL("../", import.meta.url);
const packaging = JSON.parse(readFileSync(new URL("foundryvtt.json", root), "utf8"));
const icons = [...Object.entries(ICONES_CATEGORIA), ...Object.entries(ICONES_CAMINHO)];

test("all tree icons use portable ASCII paths that survive legacy ZIP extraction", () => {
  assert.deepEqual(Object.keys(ICONES_CATEGORIA), ORDEM_CATEGORIAS);
  for (const [name, url] of icons) {
    assert.match(url, /^systems\/jujutsu-system\/assets\/skill-tree\/[a-z0-9-]+\.webp$/, name);
  }
});

test("each tree icon is an actual WebP inside the system distribution", () => {
  for (const [name, url] of icons) {
    const relative = decodeURIComponent(url.replace(/^\/?systems\/jujutsu-system\//, ""));
    const data = readFileSync(new URL(relative, root));
    assert.equal(data.subarray(0, 4).toString(), "RIFF", name);
    assert.equal(data.subarray(8, 12).toString(), "WEBP", name);
    assert(packaging.includes.some(directory => relative.startsWith(directory)), `${name} must be packaged`);
  }
});
