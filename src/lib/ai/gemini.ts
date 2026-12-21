/**
 * Gemini API helper with:
 * 1. Multiple API key rotation (round-robin)
 * 2. Model fallback per key
 * 3. API usage tracking (logs every call to DB)
 */

import { prisma } from "@/lib/db/prisma";

// Try models in order, using the next model if the preferred one fails.
// For images, prioritize Flash models for accurate report extraction.
const VISION_MODELS = [
  "gemini-3.8-flash",
  "gemini-3.6-flash",
  "gemini-3.5-flash-lite",
];

// For text, try the lightweight Flash-Lite model first for faster replies.
const TEXT_MODELS = [
  "gemini-3.5-flash-lite",
  "gemini-3.8-flash",
  "gemini-3.6-flash",
];

let currentKeyIndex = 0;

// Key order matters. The first key in the returned list is tried first
// on every call. We put the *paid* billing-enabled key at slot 0 so all
// AI responses get the higher-quality Tier-1+ throughput and the free
// rotation keys serve as backup when the paid key is rate-limited,
// over-quota, or rejected.
function getApiKeys(): string[] {
  const keys: string[] = [];
  const paid = process.env.GOOGLE_AI_API_KEY_PAID;
  if (paid) keys.push(paid);
  const primary = process.env.GOOGLE_AI_API_KEY;
  if (primary && primary !== paid) keys.push(primary);
  for (let i = 2; i <= 11; i++) {
    const key = process.env[`GOOGLE_AI_API_KEY_${i}`];
    if (key && key !== paid) keys.push(key);
  }
  return keys;
}

export class GeminiRequestError extends Error {
  constructor(message: string, public readonly status: number, public readonly retryAfter?: string) {
    super(message);
  }
}

interface GeminiPart {
  text?: string;
  inlineData?: { mimeType: string; data: string };
}

interface GeminiOptions {
  temperature?: number;
  maxOutputTokens?: number;
  feature?: string; // for tracking: medicine-info, lab-insights, extract, ai-doctor
  userId?: string;
  /** System instruction — separated from user content to prevent prompt injection */
  systemInstruction?: string;
  /** Force JSON output from Gemini (responseMimeType: application/json) */
  jsonMode?: boolean;
  requireCompleteResponse?: boolean;
  /** Limit model/key fallback for time-sensitive requests. */
  maxAttempts?: number;
  /** Bound the combined time spent on model/key attempts. */
  timeoutBudgetMs?: number;
  /** Let the caller handle the single rate-limit retry. */
  returnOnRateLimit?: boolean;
}

// Log API usage to database (fire-and-forget)
function logUsage(data: {
  feature: string;
  model_used: string;
  key_index: number;
  duration: number;
  success: boolean;
  error?: string;
  user_id?: string;
  tokens_in?: number;
  tokens_out?: number;
}) {
  prisma.apiUsage.create({ data: {
    feature: data.feature,
    model_used: data.model_used,
    key_index: data.key_index,
    duration: data.duration,
    success: data.success,
    error: data.error?.slice(0, 200),
    user_id: data.user_id,
    tokens_in: data.tokens_in,
    tokens_out: data.tokens_out,
  }}).catch(() => {}); // fire-and-forget, don't block response
}

export async function callGemini(
  parts: GeminiPart[],
  options: GeminiOptions = {}
): Promise<string> {
  const apiKeys = getApiKeys();
  if (apiKeys.length === 0) throw new Error("No GOOGLE_AI_API_KEY configured");

  const hasImage = parts.some((p) => p.inlineData);
  const models = hasImage ? VISION_MODELS : TEXT_MODELS;
  const { temperature = 0.1, maxOutputTokens = 2048, feature = "unknown", userId, systemInstruction, jsonMode = false } = options;

  // When a paid (billing-enabled) key is configured it always sits at
  // index 0 and we start every call there — paid tier gives much higher
  // RPM + better model access. Only on failure (429, invalid key, etc.)
  // does the loop fall through to the free rotation keys.
  // Without a paid key, we keep the original round-robin so the free
  // keys spread load evenly.
  const hasPaidPrimary = !!process.env.GOOGLE_AI_API_KEY_PAID;
  const startKeyIndex = hasPaidPrimary
    ? 0
    : currentKeyIndex % apiKeys.length;
  if (!hasPaidPrimary) {
    currentKeyIndex = (currentKeyIndex + 1) % apiKeys.length;
  }

  const errors: string[] = [];
  const startTime = Date.now();
  const invalidKeys = new Set<number>();
  let retryAfter: string | undefined;
  let timedOut = false;
  let attempts = 0;

  modelAttempts: for (let k = 0; k < apiKeys.length; k++) {
    const keyIndex = (startKeyIndex + k) % apiKeys.length;
    if (invalidKeys.has(keyIndex)) continue;
    const apiKey = apiKeys[keyIndex];

    for (const model of models) {
      if (attempts >= (options.maxAttempts ?? Infinity)) break modelAttempts;
      const remainingBudget = (options.timeoutBudgetMs ?? Infinity) - (Date.now() - startTime);
      if (remainingBudget <= 0) {
        timedOut = true;
        break modelAttempts;
      }
      attempts++;
      // Abort stalled upstream requests, including a response body that stops arriving.
      const requestSignal = AbortSignal.timeout(Math.min(35_000, remainingBudget));
      try {
        const callStart = Date.now();
        const response = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
          {
            method: "POST",
            signal: requestSignal,
            headers: {
              "Content-Type": "application/json",
              "x-goog-api-key": apiKey,
            },
            body: JSON.stringify({
              ...(systemInstruction ? {
                system_instruction: { parts: [{ text: systemInstruction }] },
              } : {}),
              contents: [{ parts }],
              generationConfig: {
                temperature,
                maxOutputTokens,
                ...(jsonMode ? { responseMimeType: "application/json" } : {}),
              },
            }),
          }
        );

        if (response.ok) {
          const result = await response.json();
          const candidate = result.candidates?.[0];
          // A truncated combined extraction can silently omit an entire examination.
          if (options.requireCompleteResponse && candidate?.finishReason !== "STOP") {
            errors.push(`K${keyIndex + 1}/${model}: incomplete response (${candidate?.finishReason ?? "unknown"})`);
            continue;
          }
          const text = candidate?.content?.parts
            ?.filter((part: { thought?: boolean; text?: string }) => !part.thought && typeof part.text === "string")
            .map((part: { text: string }) => part.text).join("");
          if (text) {
            // Log success
            logUsage({
              feature,
              model_used: model,
              key_index: keyIndex + 1,
              duration: Date.now() - callStart,
              success: true,
              user_id: userId,
              tokens_in: Math.ceil(JSON.stringify(parts).length / 4),
              tokens_out: Math.ceil(text.length / 4),
            });

            return text;
          }
          errors.push(`K${keyIndex + 1}/${model}: empty`);
          continue; // try next model
        }

        const status = response.status;
        if (status === 408 || status === 504) {
          timedOut = true;
          errors.push(`K${keyIndex + 1}/${model}: request timed out (${status})`);
          break modelAttempts;
        }

        // 403 = key invalid/expired — mark key as bad, skip remaining models
        if (status === 403) {
          errors.push(`K${keyIndex + 1}: invalid/expired`);
          invalidKeys.add(keyIndex);
          break; // try next key
        }

        // 429 = rate limit on THIS specific model. Each Gemini model has its
        // own per-minute quota, so try a DIFFERENT model on the same key first.
        // Only after all models fail on this key do we move to the next key.
        if (status === 429) {
          errors.push(`K${keyIndex + 1}/${model}: 429 rate-limit`);
          const headerDelay = response.headers.get("Retry-After");
          if (options.returnOnRateLimit) {
            retryAfter = headerDelay ?? undefined;
            // The browser owns the short retry, avoiding stacked server retries.
            break modelAttempts;
          }
          const rateLimit = await response.json().catch(() => null);
          const retryInfo = Array.isArray(rateLimit?.error?.details)
            ? rateLimit.error.details.find((detail: { retryDelay?: string }) => typeof detail?.retryDelay === "string")
            : undefined;
          const delay = retryInfo?.retryDelay?.match(/^(\d+(?:\.\d+)?)s$/);
          retryAfter = headerDelay ?? (delay ? String(Math.ceil(Number(delay[1]))) : retryAfter);
          continue; // try next model on same key
        }

        // 4xx (other) = bad request/model not found — try next model with same key
        if (status >= 400 && status < 500) {
          errors.push(`K${keyIndex + 1}/${model}: ${status}`);
          continue; // try next model
        }

        // 5xx = transient server issue — try next model first, then next key
        errors.push(`K${keyIndex + 1}/${model}: ${status}`);
        continue; // try next model on same key
      } catch (err) {
        if (requestSignal.aborted) {
          timedOut = true;
          errors.push(`K${keyIndex + 1}/${model}: request timed out`);
          break modelAttempts;
        }
        errors.push(
          `K${keyIndex + 1}/${model}: ${err instanceof Error ? err.message : String(err)}`
        );
        continue; // try next model
      }
    }
  }

  // Log failure with FULL error trail
  const errorSummary = errors.join(" | ");
  logUsage({
    feature,
    model_used: "none",
    key_index: 0,
    duration: Date.now() - startTime,
    success: false,
    error: errorSummary,
    user_id: userId,
  });

  // Show user a friendlier message; full trail is in server logs
  const userMessage = timedOut ? "AI request timed out. Please try again." : errors.some((e) => e.includes("503") || e.includes("overloaded"))
    ? "AI service is temporarily overloaded. Please try again in a moment."
    : errors.some((e) => e.includes("429") || e.includes("rate-limit"))
      ? "Daily AI quota reached. Please try again later."
      : "AI service is unavailable. Please try again.";

  console.error(`[Gemini] ${errorSummary}`);
  // Preserve the upstream rate-limit status so the page batch can back off.
  const status = timedOut ? 504 : errors.some((e) => e.includes("429 rate-limit")) ? 429 : 502;
  throw new GeminiRequestError(userMessage, status, retryAfter);
}

export function parseJsonResponse(text: string): Record<string, unknown> {
  // Strip markdown code blocks if present (```json ... ```)
  let cleaned = text.trim();
  cleaned = cleaned.replace(/^```(?:json)?\s*\n?/i, "").replace(/\n?```\s*$/i, "");

  const firstBrace = cleaned.indexOf("{");
  const lastBrace = cleaned.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    const slice = cleaned.substring(firstBrace, lastBrace + 1);
    try {
      return JSON.parse(slice);
    } catch {
      // First try: basic close (handles missing brace at end)
      let partial = slice;
      const quoteCount = (partial.match(/(?<!\\)"/g) || []).length;
      if (quoteCount % 2 !== 0) partial += '"';
      const openBrackets = (partial.match(/\[/g) || []).length - (partial.match(/]/g) || []).length;
      const openBraces = (partial.match(/\{/g) || []).length - (partial.match(/}/g) || []).length;
      for (let i = 0; i < openBrackets; i++) partial += "]";
      for (let i = 0; i < openBraces; i++) partial += "}";
      try {
        return JSON.parse(partial);
      } catch {
        // Second try: truncate at the last complete marker object and re-close.
        // Common Gemini truncation looks like:
        //   {"markers":[{...},{...},{"name":"X","value":"1",  <-- cut here
        // Trim back to the last "}," (end of a complete marker), then close.
        const upToFirstBrace = cleaned.substring(firstBrace);
        const lastCompleteItem = Math.max(
          upToFirstBrace.lastIndexOf("},"),
          upToFirstBrace.lastIndexOf("}]"),
        );
        if (lastCompleteItem > 0) {
          let repaired = upToFirstBrace.substring(0, lastCompleteItem + 1);
          const ob = (repaired.match(/\[/g) || []).length - (repaired.match(/]/g) || []).length;
          const oc = (repaired.match(/\{/g) || []).length - (repaired.match(/}/g) || []).length;
          for (let i = 0; i < ob; i++) repaired += "]";
          for (let i = 0; i < oc; i++) repaired += "}";
          try {
            return JSON.parse(repaired);
          } catch {
            // Still failed — return empty
          }
        }
      }
    }
  }
  return {};
}
