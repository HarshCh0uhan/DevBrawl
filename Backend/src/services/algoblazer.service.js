import { ProblemCatalog } from "../models/problemCatalog.model.js";

const SITEMAP_URL = "https://algoblazer.com/sitemap.xml";
const PROBLEM_API = "https://algoblazer.com/api/v1/problems";
const PROBLEM_URL_RE = /^https:\/\/algoblazer\.com\/learn\/(?!category\/|all$)([a-z0-9-]+)$/;

// Process-local token bucket: 60 requests initially, replenished at one token/sec.
let tokens = 60;
let lastRefillAt = Date.now();

const acquireFetchToken = async () => {
  while (true) {
    const now = Date.now();
    tokens = Math.min(60, tokens + (now - lastRefillAt) / 1000);
    lastRefillAt = now;
    if (tokens >= 1) {
      tokens -= 1;
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, Math.ceil((1 - tokens) * 1000)));
  }
};

const fetchWithToken = async (...args) => {
  await acquireFetchToken();
  return fetch(...args);
};

export async function fetchSitemapSlugs() {
  const res = await fetchWithToken(SITEMAP_URL, {
    headers: { "X-AlgoBlazer-Client": "DevBrawl" },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`Sitemap fetch failed: ${res.status}`);
  const text = await res.text();
  const slugs = new Set();
  // The published endpoint currently serves XML, while accepting the documented
  // plain URL-per-line format as well.
  const xmlUrls = [...text.matchAll(/<loc>\s*(.*?)\s*<\/loc>/gsi)].map((match) => match[1]);
  const urls = xmlUrls.length
    ? xmlUrls
    : text.split("\n").map((line) => line.trim().split(/\s+/)[0]);
  for (const url of urls) {
    const match = url?.match(PROBLEM_URL_RE);
    if (match) slugs.add(match[1]);
  }
  return [...slugs];
}

export async function refreshCatalog() {
  const slugs = await fetchSitemapSlugs();
  if (slugs.length === 0) throw new Error("Sitemap returned zero problem slugs");

  const ops = slugs.map((slug) => ({
    updateOne: {
      filter: { provider: "algoblazer", slug },
      update: {
        $set: { isActive: true },
        $setOnInsert: { title: "", difficultyRaw: "bronze", difficulty: "easy" },
      },
      upsert: true,
    },
  }));
  await ProblemCatalog.bulkWrite(ops, { ordered: false });
  await ProblemCatalog.updateMany(
    { provider: "algoblazer", slug: { $nin: slugs } },
    { $set: { isActive: false } }
  );
  console.log(`[algoblazer] catalog refreshed: ${slugs.length} slugs`);
  return slugs.length;
}

const DIFF_MAP = { bronze: "easy", silver: "medium", gold: "hard", platinum: "hard" };
export const mapDifficulty = (raw) => DIFF_MAP[String(raw || "").toLowerCase()] || "easy";

const splitTopLevel = (value, separator) => {
  const out = [];
  let depth = 0;
  let quote = null;
  let current = "";
  for (const ch of value) {
    if (quote) {
      current += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
      continue;
    }
    if ("[{(".includes(ch)) depth += 1;
    if ("]})".includes(ch)) depth -= 1;
    if (ch === separator && depth === 0) {
      out.push(current);
      current = "";
      continue;
    }
    current += ch;
  }
  if (current.trim()) out.push(current);
  return out;
};

const normalizeOutput = (raw) => {
  const value = String(raw ?? "").trim();
  try {
    return JSON.stringify(JSON.parse(value));
  } catch {
    return value;
  }
};

export function toStdinAndExpected(example) {
  const parts = splitTopLevel(String(example.input || ""), ",");
  const lines = parts.map((part) => {
    const equals = part.indexOf("=");
    return equals === -1 ? part.trim() : part.slice(equals + 1).trim();
  });
  return { input: lines.join("\n"), expectedOutput: normalizeOutput(example.output) };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function fetchProblem(slug, { retries = 1 } = {}) {
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    const res = await fetchWithToken(`${PROBLEM_API}/${encodeURIComponent(slug)}?client=DevBrawl`, {
      headers: { "X-AlgoBlazer-Client": "DevBrawl" },
      signal: AbortSignal.timeout(15000),
    });
    if (res.status === 404) {
      await ProblemCatalog.updateOne({ provider: "algoblazer", slug }, { $set: { isActive: false } });
      const err = new Error(`Problem not found: ${slug}`);
      err.code = "NOT_FOUND";
      throw err;
    }
    if (res.status === 429) {
      const retryAfter = Number(res.headers.get("retry-after") || 5);
      await sleep(Math.min(Number.isFinite(retryAfter) ? retryAfter : 5, 30) * 1000);
      continue;
    }
    if (res.status >= 500 && attempt < retries) {
      await sleep(1000);
      continue;
    }
    if (!res.ok) throw new Error(`AlgoBlazer ${res.status}: ${await res.text()}`);

    const body = await res.json();
    await ProblemCatalog.updateOne(
      { provider: "algoblazer", slug },
      {
        $set: {
          title: body.title,
          difficultyRaw: body.difficulty,
          difficulty: mapDifficulty(body.difficulty),
          url: body.url,
          lastFetchedAt: new Date(),
          isActive: true,
        },
      }
    );
    return body;
  }
  throw new Error(`AlgoBlazer fetch failed after retries: ${slug}`);
}

const shuffle = (items) => {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
};

const stripExamplesSection = (markdown) =>
  String(markdown || "").replace(/^##\s+Examples\b[\s\S]*$/im, "").trim();

export async function getRandomProblem({ excludeSlugs = [] } = {}) {
  const excluded = new Set(excludeSlugs);
  const pool = await ProblemCatalog.find({
    provider: "algoblazer",
    isActive: true,
    slug: { $nin: [...excluded] },
  }).lean();
  if (pool.length === 0) {
    if (excluded.size > 0 && await ProblemCatalog.countDocuments({ provider: "algoblazer", isActive: true })) {
      const err = new Error("No unassigned problems remain in the active catalog");
      err.code = "NO_UNEXCLUDED_PROBLEMS";
      throw err;
    }
    const err = new Error("Problem catalog is empty — run refreshCatalog()");
    err.code = "CATALOG_EMPTY";
    throw err;
  }

  for (const candidate of shuffle(pool)) {
    try {
      const raw = await fetchProblem(candidate.slug);
      const testCases = (raw.examples || []).map((example) => {
        const transformed = toStdinAndExpected(example);
        // AlgoBlazer exposes sample cases only; all are visible and are not hidden anti-cheat tests.
        return { input: transformed.input, expectedOutput: transformed.expectedOutput, isHidden: false, weight: 1 };
      });
      if (testCases.length < 2) throw new Error(`Insufficient examples for ${candidate.slug}`);
      return {
        generatedBy: "algoblazer",
        source: { provider: "algoblazer", slug: raw.slug, url: raw.url },
        // TODO: derive topic from category pages.
        topic: "General Programming",
        difficulty: mapDifficulty(raw.difficulty),
        title: raw.title,
        prompt: stripExamplesSection(raw.description),
        constraints: raw.constraints || "",
        timeLimitMs: 10000,
        testCases,
      };
    } catch (error) {
      if (error.code === "NOT_FOUND") continue;
      throw error;
    }
  }
  throw new Error("All catalog candidates failed");
}
