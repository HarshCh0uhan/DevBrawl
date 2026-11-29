import assert from "node:assert/strict";
import { fetchSitemapSlugs, toStdinAndExpected } from "../src/services/algoblazer.service.js";

const slugs = await fetchSitemapSlugs();
const hasCategoryLeak = slugs.some(
  (slug) => slug.includes("category") || slug === "string-matching" || slug === "hash-maps"
);
const hasAllLeak = slugs.includes("all");
const ordinary = toStdinAndExpected({
  input: "nums = [2,7,11,15], target = 9",
  output: "[0,1]",
});
const nested = toStdinAndExpected({
  input: "matrix = [[1,2],[3,4]], k = 2",
  output: "[[1,2]]",
});

assert.equal(hasCategoryLeak, false);
assert.equal(hasAllLeak, false);
assert.ok(slugs.includes("maximum-non-adjacent-sum"));
assert.equal(ordinary.input, "[2,7,11,15]\n9");
assert.equal(ordinary.expectedOutput, "[0,1]");
assert.equal(nested.input, "[[1,2],[3,4]]\n2");
assert.ok(slugs.length > 100, `Expected >100 problem slugs; received ${slugs.length}`);

console.log("slug count:", slugs.length);
console.log("has category leak:", hasCategoryLeak);
console.log("has 'all' leak:", hasAllLeak);
console.log("has maximum-non-adjacent-sum:", slugs.includes("maximum-non-adjacent-sum"));
console.log("sample:", slugs.slice(0, 10));
console.log("transform:", ordinary);
console.log("transform nested:", nested);
