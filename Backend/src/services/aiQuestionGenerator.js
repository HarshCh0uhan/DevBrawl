import { generateStructuredJSON as groqGenerate, isGroqAvailable } from '../utils/groq.js';
import { generateStructuredJSON as openrouterGenerate, isOpenRouterAvailable } from '../utils/openrouter.js';
import { env } from '../config/env.js';
import { getRandomProblem } from './algoblazer.service.js';

const AI_PROVIDER = env.aiProvider;

const questionResponseSchema = {
  type: "OBJECT",
  properties: {
    title: { type: "STRING" },
    promptLines: { 
      type: "ARRAY", 
      items: { type: "STRING" },
      description: "Each item is a paragraph or line of the problem prompt description text."
    },
    constraintsLines: { 
      type: "ARRAY", 
      items: { type: "STRING" },
      description: "Each item is an individual constraint rule, e.g., '1 <= nums.length <= 10^5'"
    },
    timeLimitMs: { type: "INTEGER" },
    testCases: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          input: { type: "STRING" },
          expectedOutput: { type: "STRING" },
          isHidden: { type: "BOOLEAN" },
          weight: { type: "INTEGER" }
        },
        required: ["input", "expectedOutput", "isHidden", "weight"]
      }
    }
  },
  required: ["title", "promptLines", "constraintsLines", "timeLimitMs", "testCases"]
};

const buildUserPrompt = (topic, difficulty) => {
  if (String(topic).toLowerCase() === "system-design") {
    return `Generate a system design interview challenge. Difficulty: ${difficulty}.
Describe a realistic production scenario (for example a feed, chat system, ride matching or rate limiter).
The promptLines must describe the scenario, the functional requirements and the non-functional requirements.
The constraintsLines must list scale and reliability constraints (traffic, storage, latency, availability).
Include exactly 5 design checkpoints as test cases: each "input" states a scenario/scale, each "expectedOutput" states the key components, data model and tradeoffs a strong answer must cover. Set isHidden: false on the first 2 and true on the last 3.`;
  }

  return `Generate an interview coding challenge. Topic: ${topic}, Difficulty: ${difficulty}. Include exactly 5 test cases (2 sample cases with isHidden: false, 3 edge cases with isHidden: true).`;
};

const SYSTEM_PROMPT = `You are a strict technical problem writer for a competitive programming arena.
Your output must be a single, raw, clean JSON object matching the provided schema.
Never use literal newlines inside any string value. Break paragraphs up into separate array items instead.
Do not include any backticks or markdown fences (\`\`\`json) outside the structural fields.`;

const normalizeQuestion = (parsedData, topic, difficulty) => ({
  title: parsedData.title,
  prompt: parsedData.promptLines.join("\n"),
  constraints: (parsedData.constraintsLines || []).join("\n"),
  timeLimitMs: Number(parsedData.timeLimitMs || 10000),
  testCases: parsedData.testCases,
  topic,
  difficulty,
});

// --- Groq Implementation ---
const generateWithGroq = async (topic, difficulty) => {
  const parsedData = await groqGenerate({
    systemPrompt: SYSTEM_PROMPT,
    userPrompt: buildUserPrompt(topic, difficulty),
    schema: questionResponseSchema,
    temperature: 0.1,
  });
  return normalizeQuestion(parsedData, topic, difficulty);
};

// --- OpenRouter (NVIDIA Nemotron) Implementation ---
const generateWithOpenRouter = async (topic, difficulty) => {
  const parsedData = await openrouterGenerate({
    systemPrompt: SYSTEM_PROMPT,
    userPrompt: buildUserPrompt(topic, difficulty),
    schema: questionResponseSchema,
    temperature: 0.1,
    topic,
    difficulty,
  });
  return normalizeQuestion(parsedData, topic, difficulty);
};

// --- Main Export with Fallback Logic ---
// Provider order: Groq → OpenRouter (Nemotron)
export const generateQuestion = async (topic, difficulty = "medium", problemOptions) => {
  // AlgoBlazer is the DSA source; System Design prompts retain their existing
  // AI generation flow.
  if (String(topic).toLowerCase() !== "system-design") {
    try {
      return await getRandomProblem(problemOptions);
    } catch (err) {
      // AI is only a fallback when no catalog is available, not when an API
      // error occurs for a selected catalog problem.
      if (err.code !== "CATALOG_EMPTY") throw err;
      console.error("[question] AlgoBlazer catalog empty, falling back to AI:", err.message);
    }
  }

  let providers;
  switch (AI_PROVIDER) {
    case 'groq':
      providers = ['groq'];
      break;
    case 'openrouter':
      providers = ['openrouter'];
      break;
    case 'auto':
    default:
      providers = ['groq', 'openrouter'];
  }

  let lastError;

  for (const provider of providers) {
    try {
      if (provider === 'groq') {
        if (!isGroqAvailable()) throw new Error('GROQ_API_KEY not configured');
        console.log('🚀 Generating question with Groq...');
        return await generateWithGroq(topic, difficulty);
      } else if (provider === 'openrouter') {
        if (!isOpenRouterAvailable()) throw new Error('OPENROUTER_API_KEY not configured');
        console.log('🔮 Generating question with OpenRouter (Nemotron)...');
        return await generateWithOpenRouter(topic, difficulty);
      }
    } catch (err) {
      console.warn(`⚠️ ${provider.toUpperCase()} question generation failed:`, err.message);
      lastError = err;
      continue;
    }
  }

  throw new Error(`All AI providers failed. Last error: ${lastError?.message}`);
};
