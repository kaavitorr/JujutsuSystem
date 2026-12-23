import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import sharp from "sharp";
import { SKILL_GROUPS } from "../module/systems/legacy2-skills.mjs";
import { WEAPON_GROUPS } from "../module/systems/legacy2-proficiencies.mjs";

test("every manga skill and combat proficiency has a unique transparent illustrated WebP", async () => {
  const keys = [...SKILL_GROUPS.flatMap(group => group.skills.map(([key]) => key)), ...WEAPON_GROUPS.map(group => group.key)];
  const hashes = new Set();
  for (const key of keys) {
    const file = new URL(`../assets/ficha/pericias-manga/${key}.webp`, import.meta.url);
    const buffer = await readFile(file);
    const metadata = await sharp(buffer).metadata();
    assert.equal(metadata.format, "webp", key);
    assert.equal(metadata.width, 128, key);
    assert.equal(metadata.height, 128, key);
    assert.equal(metadata.hasAlpha, true, key);
    const { data } = await sharp(buffer).raw().toBuffer({ resolveWithObject: true });
    assert.equal(data[3], 0, `transparent corner: ${key}`);
    assert(data.some((value, index) => index % 4 === 3 && value >= 200), `visible illustration: ${key}`);
    hashes.add(createHash("sha256").update(buffer).digest("hex"));
  }
  assert.equal(hashes.size, keys.length);
});
