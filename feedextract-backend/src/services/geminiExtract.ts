import { GoogleGenerativeAI, HarmCategory, HarmBlockThreshold } from '@google/generative-ai';
import { z } from 'zod';
import { requireEnv } from '../config/env';
import { ExtractionParseError } from '../middleware/errorHandler';

// ---------------------------------------------------------------------------
// Zod schema — the source of truth for what Gemini must return
// ---------------------------------------------------------------------------

/**
 * Strict schema matching the extraction prompt output contract in the spec.
 * z.safeParse() is used (not parse) so failures are caught and mapped to
 * ExtractionParseError rather than crashing the pipeline.
 */
const KnowledgeCardSchema = z.object({
  title: z
    .string()
    .min(1, 'title must not be empty')
    .max(200, 'title too long'),
  contentType: z.enum(['CODE', 'DEV_TOOL', 'RECIPE', 'PRODUCTIVITY', 'GENERAL'], {
    errorMap: () => ({ message: 'contentType must be one of: CODE, DEV_TOOL, RECIPE, PRODUCTIVITY, GENERAL' }),
  }),
  summaryBullets: z
    .array(z.string().min(1))
    .min(1, 'summaryBullets must have at least 1 item')
    .max(10, 'summaryBullets must have at most 10 items'),
  codeSnippet: z.string().nullable(),
  resourceLinks: z.array(
    z.object({
      title: z.string().min(1),
      url: z.string().url('resourceLinks[].url must be a valid URL'),
    })
  ),
  tags: z
    .array(z.string().min(1).toLowerCase())
    .min(1, 'tags must have at least 1 item')
    .max(5, 'tags must have at most 5 items'),
});

export type ExtractedCard = z.infer<typeof KnowledgeCardSchema>;

// ---------------------------------------------------------------------------
// Gemini system prompt — verbatim from spec, do not modify without updating spec
// ---------------------------------------------------------------------------

const SYSTEM_PROMPT = `You are the Knowledge Extraction Engine for FeedExtract. Analyze the transcript and caption of a short-form video and return a clean, actionable JSON knowledge card.

OUTPUT SCHEMA:
{
  "title": "6-10 words describing the core value",
  "contentType": "CODE" | "DEV_TOOL" | "RECIPE" | "PRODUCTIVITY" | "GENERAL",
  "summaryBullets": ["Takeaway 1", "Takeaway 2", "Takeaway 3"],
  "codeSnippet": "Syntactically valid code block or null",
  "resourceLinks": [{ "title": "Tool Name", "url": "Resolved official URL" }],
  "tags": ["3 to 5 lowercase tags"]
}

Rules: never invent a URL you cannot resolve with confidence. If no code is present, codeSnippet is null. Return ONLY valid JSON. Do not wrap in markdown code fences.`;

// ---------------------------------------------------------------------------
// Gemini extraction function
// ---------------------------------------------------------------------------

/**
 * Calls Gemini 1.5 Flash to extract a structured knowledge card from the
 * transcript and optional caption of a short-form video.
 *
 * Response validation:
 *   - Attempts to strip markdown code fences (Gemini sometimes adds them)
 *   - Parses JSON defensively
 *   - Validates against KnowledgeCardSchema with zod.safeParse
 *   - Throws ExtractionParseError on any validation failure (caught by processReel)
 *
 * @throws NotConfiguredError if GEMINI_API_KEY is not set
 * @throws ExtractionParseError if Gemini returns malformed or schema-invalid JSON
 */
export async function extract(
  transcript: string,
  caption?: string
): Promise<ExtractedCard> {
  // requireEnv throws ConfigurationError → maps to NotConfiguredError in processReel
  // This is the activation gate: set GEMINI_API_KEY in .env to enable this service.
  const apiKey = requireEnv('geminiApiKey');

  // If we reach here, the API key is configured — run the full extraction
  return _extractWithGemini(apiKey, transcript, caption);
}

/**
 * Internal implementation — separated so the public extract() stays clean.
 * When GEMINI_API_KEY is not set, requireEnv() above throws before this runs.
 * When it IS set, this function executes the full Gemini pipeline.
 *
 * To enable: set GEMINI_API_KEY in .env — no code changes needed.
 */
async function _extractWithGemini(
  apiKey: string,
  transcript: string,
  caption?: string
): Promise<ExtractedCard> {
  const genAI = new GoogleGenerativeAI(apiKey);
  const model = genAI.getGenerativeModel({
    model: 'gemini-1.5-flash',
    systemInstruction: SYSTEM_PROMPT,
    generationConfig: {
      // Force JSON output mode for more reliable structured responses
      responseMimeType: 'application/json',
      temperature: 0.2, // Low temp for deterministic extraction
      maxOutputTokens: 1024,
    },
    safetySettings: [
      { category: HarmCategory.HARM_CATEGORY_HARASSMENT, threshold: HarmBlockThreshold.BLOCK_NONE },
      { category: HarmCategory.HARM_CATEGORY_HATE_SPEECH, threshold: HarmBlockThreshold.BLOCK_NONE },
      { category: HarmCategory.HARM_CATEGORY_SEXUALLY_EXPLICIT, threshold: HarmBlockThreshold.BLOCK_NONE },
      { category: HarmCategory.HARM_CATEGORY_DANGEROUS_CONTENT, threshold: HarmBlockThreshold.BLOCK_NONE },
    ],
  });

  const userContent = buildUserPrompt(transcript, caption);
  const result = await model.generateContent(userContent);
  const rawText = result.response.text();

  return parseAndValidateGeminiResponse(rawText);
}

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

function buildUserPrompt(transcript: string, caption?: string): string {
  let prompt = `TRANSCRIPT:\n${transcript.trim()}`;
  if (caption?.trim()) {
    prompt += `\n\nCAPTION:\n${caption.trim()}`;
  }
  return prompt;
}

/**
 * Defensively parses Gemini's response text into a validated ExtractedCard.
 *
 * Handles two common Gemini quirks:
 *   1. Wrapping JSON in ```json ... ``` markdown fences
 *   2. Returning valid JSON but with missing/wrong-typed fields
 */
function parseAndValidateGeminiResponse(rawText: string): ExtractedCard {
  // Strip markdown code fences if present
  const cleaned = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch (jsonErr) {
    throw new ExtractionParseError(
      `Gemini returned invalid JSON. Raw response: "${cleaned.slice(0, 200)}..."`
    );
  }

  const validation = KnowledgeCardSchema.safeParse(parsed);
  if (!validation.success) {
    const firstIssue = validation.error.issues[0];
    throw new ExtractionParseError(
      `Gemini response failed schema validation: ${firstIssue.path.join('.')} — ${firstIssue.message}`
    );
  }

  return validation.data;
}
