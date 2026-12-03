import { ASSISTANT_TOOLS } from "./tools";

// Two interchangeable LLM providers behind one normalized shape, so the
// route doesn't care which is active. Anthropic is the eventual target
// (better tool-use reliability) but has no permanent free tier; Gemini's
// Flash models do, at the cost of rate limits and slightly less reliable
// tool selection. Swap back once this is profitable enough to justify the
// cost — see ASSISTANT_PROVIDER below, nothing else needs to change.

export type NormalizedToolCall = { name: string; input: Record<string, any> };
export type ProviderResult = { toolCall: NormalizedToolCall | null; text: string };

// Gemini's function-declaration schema is OpenAPI-flavored with UPPERCASE
// type names, unlike Anthropic's (and JSON Schema's) lowercase ones — this
// converts our one canonical tool list (defined in Anthropic's shape in
// tools.ts) into Gemini's shape on the fly, so there's only ever one place
// that defines what the 4 tools actually are.
function toGeminiType(t: string): string {
  switch (t) {
    case "object": return "OBJECT";
    case "string": return "STRING";
    case "integer": return "INTEGER";
    case "number": return "NUMBER";
    case "boolean": return "BOOLEAN";
    case "array": return "ARRAY";
    default: return String(t).toUpperCase();
  }
}

function toGeminiSchema(schema: any): any {
  if (!schema || typeof schema !== "object") return schema;
  const { type, properties, items, ...rest } = schema;
  const converted: any = { ...rest };
  if (type) converted.type = toGeminiType(type);
  if (properties) {
    converted.properties = Object.fromEntries(
      Object.entries(properties).map(([key, value]) => [key, toGeminiSchema(value)])
    );
  }
  if (items) converted.items = toGeminiSchema(items);
  return converted;
}

export async function callAnthropic(apiKey: string, systemPrompt: string, userMessage: string): Promise<ProviderResult> {
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      model: "claude-haiku-4-5-20251001",
      max_tokens: 1024,
      system: systemPrompt,
      tools: ASSISTANT_TOOLS,
      messages: [{ role: "user", content: userMessage }],
    }),
  });

  if (!res.ok) {
    const errBody = await res.text().catch(() => "");
    throw new Error(`Anthropic request failed (${res.status}): ${errBody}`);
  }

  const data = await res.json();
  const content: any[] = data.content ?? [];
  const toolUseBlock = content.find((b) => b.type === "tool_use");
  const text = content.filter((b) => b.type === "text").map((b) => b.text).join(" ");

  return {
    toolCall: toolUseBlock ? { name: toolUseBlock.name, input: toolUseBlock.input } : null,
    text,
  };
}

// Models are tried in order. The lite models answer in about a second and handle
// tool calls fine; gemini-3.6-flash is only the last resort because under free-tier
// load it returned 503s and sometimes stalled for minutes (verified Dec 2026), which
// made the assistant fail and "Scan a list" hang. A retired model answers 404
// (gemini-2.0-flash and 2.5 both did), which also just moves on to the next one.
// generateContent is still fully supported; Google's newer "Interactions API" is
// only the *preferred* surface for new projects, not a requirement.
export const GEMINI_MODELS = ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-3.6-flash"];

// Each attempt gets a deadline, so a stalled model costs seconds, not the whole request.
const GEMINI_TIMEOUT_MS = 10_000;
const GEMINI_IMAGE_TIMEOUT_MS = 25_000;

// Free-tier Gemini models get deprioritized under load and return a transient 503
// ("currently experiencing high demand") fairly often -- not an error in our
// request, just Google shedding load. One quick retry on the same model, then the
// next model.
const RETRYABLE_STATUSES = new Set([503, 429]);
const RETRY_DELAY_MS = 500;

export const GEMINI_BUSY_MESSAGE = "The AI assistant is busy right now. Please try again in a moment.";

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Runs one generateContent request against the model list. Busy / timed-out /
// retired models fall through to the next one; anything else (a bad request, a bad
// key) is thrown straight away, since another model wouldn't change the outcome.
async function geminiGenerate(apiKey: string, requestBody: string, timeoutMs: number): Promise<any> {
  let sawBusy = false;
  let lastNote = "";
  for (const model of GEMINI_MODELS) {
    for (let attempt = 0; attempt < 2; attempt++) {
      let res: Response;
      try {
        res = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
          { method: "POST", headers: { "content-type": "application/json" }, body: requestBody, signal: AbortSignal.timeout(timeoutMs) }
        );
      } catch {
        // Timed out or the network dropped: try the next model rather than retrying this one.
        sawBusy = true;
        lastNote = `${model} did not respond`;
        break;
      }
      if (res.ok) return res.json();

      const errBody = await res.text().catch(() => "");
      if (RETRYABLE_STATUSES.has(res.status)) {
        sawBusy = true;
        lastNote = `${model} is busy (${res.status})`;
        if (attempt === 0) {
          await sleep(RETRY_DELAY_MS);
          continue;
        }
        break;
      }
      if (res.status === 404) {
        lastNote = `${model} is no longer available`;
        break;
      }
      throw new Error(`Gemini request failed (${res.status}): ${errBody}`);
    }
  }
  throw new Error(sawBusy ? GEMINI_BUSY_MESSAGE : `Gemini request failed: ${lastNote || "no model available"}`);
}

export async function callGemini(apiKey: string, systemPrompt: string, userMessage: string): Promise<ProviderResult> {
  const requestBody = JSON.stringify({
    system_instruction: { parts: [{ text: systemPrompt }] },
    contents: [{ role: "user", parts: [{ text: userMessage }] }],
    tools: [
      {
        function_declarations: ASSISTANT_TOOLS.map((tool) => ({
          name: tool.name,
          description: tool.description,
          parameters: toGeminiSchema(tool.input_schema),
        })),
      },
    ],
  });

  const data = await geminiGenerate(apiKey, requestBody, GEMINI_TIMEOUT_MS);
  const parts: any[] = data.candidates?.[0]?.content?.parts ?? [];
  const functionCallPart = parts.find((p) => p.functionCall);
  const text = parts.filter((p) => typeof p.text === "string").map((p) => p.text).join(" ");

  return {
    toolCall: functionCallPart
      ? { name: functionCallPart.functionCall.name, input: functionCallPart.functionCall.args ?? {} }
      : null,
    text,
  };
}

// --- Vision: read a photo/screenshot of a list. Returns the model's raw text
// reply; parsing/cleanup lives in scanList.ts. ---

export async function readImageWithAnthropic(apiKey: string, prompt: string, imageBase64: string, mimeType: string): Promise<string> {
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({
      model: "claude-haiku-4-5-20251001",
      max_tokens: 2048,
      messages: [
        {
          role: "user",
          content: [
            { type: "image", source: { type: "base64", media_type: mimeType, data: imageBase64 } },
            { type: "text", text: prompt },
          ],
        },
      ],
    }),
  });
  if (!res.ok) {
    const errBody = await res.text().catch(() => "");
    throw new Error(`Anthropic request failed (${res.status}): ${errBody}`);
  }
  const data = await res.json();
  return ((data.content ?? []) as any[]).filter((b) => b.type === "text").map((b) => b.text).join("\n");
}

export async function readImageWithGemini(apiKey: string, prompt: string, imageBase64: string, mimeType: string): Promise<string> {
  const requestBody = JSON.stringify({
    contents: [{ role: "user", parts: [{ inline_data: { mime_type: mimeType, data: imageBase64 } }, { text: prompt }] }],
    generationConfig: { responseMimeType: "application/json" },
  });
  const data = await geminiGenerate(apiKey, requestBody, GEMINI_IMAGE_TIMEOUT_MS);
  const parts: any[] = data.candidates?.[0]?.content?.parts ?? [];
  return parts.filter((p) => typeof p.text === "string").map((p) => p.text).join("\n");
}

export type AssistantProvider = "gemini" | "anthropic";

export function getActiveProvider(): AssistantProvider {
  const raw = (process.env.ASSISTANT_PROVIDER ?? "gemini").toLowerCase();
  return raw === "anthropic" ? "anthropic" : "gemini";
}

export function getProviderApiKeyEnvVar(provider: AssistantProvider): string {
  return provider === "anthropic" ? "ANTHROPIC_API_KEY" : "GEMINI_API_KEY";
}

export function callProvider(
  provider: AssistantProvider,
  apiKey: string,
  systemPrompt: string,
  userMessage: string
): Promise<ProviderResult> {
  return provider === "anthropic"
    ? callAnthropic(apiKey, systemPrompt, userMessage)
    : callGemini(apiKey, systemPrompt, userMessage);
}

export function readImage(
  provider: AssistantProvider,
  apiKey: string,
  prompt: string,
  imageBase64: string,
  mimeType: string
): Promise<string> {
  return provider === "anthropic"
    ? readImageWithAnthropic(apiKey, prompt, imageBase64, mimeType)
    : readImageWithGemini(apiKey, prompt, imageBase64, mimeType);
}
