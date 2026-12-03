import { describe, it, expect, vi, afterEach } from "vitest";
import { callGemini, readImageWithGemini, GEMINI_MODELS, GEMINI_BUSY_MESSAGE } from "./providers";

const modelOf = (url: string) => /models\/([^:]+):/.exec(url)![1];

function reply(status: number, body: unknown) {
  return { ok: status >= 200 && status < 300, status, json: async () => body, text: async () => JSON.stringify(body) };
}
const toolCallBody = { candidates: [{ content: { parts: [{ functionCall: { name: "add_goal", args: { title: "Costco" } } }] } }] };
const textBody = { candidates: [{ content: { parts: [{ text: '["Milk"]' }] } }] };
const busy = { error: { code: 503, message: "This model is currently experiencing high demand.", status: "UNAVAILABLE" } };

function stubFetch(handler: (model: string, call: number) => ReturnType<typeof reply> | Promise<never>) {
  const calls: string[] = [];
  const fn = vi.fn(async (url: string) => {
    calls.push(modelOf(url));
    return handler(modelOf(url), calls.length);
  });
  vi.stubGlobal("fetch", fn);
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

describe("callGemini model fallback", () => {
  it("uses the fastest model first and returns its tool call", async () => {
    const calls = stubFetch(() => reply(200, toolCallBody));
    const result = await callGemini("key", "sys", "add costco");
    expect(calls).toEqual([GEMINI_MODELS[0]]);
    expect(result.toolCall).toEqual({ name: "add_goal", input: { title: "Costco" } });
  });

  it("retries a busy model once, then moves on to the next model", async () => {
    const calls = stubFetch((model) => (model === GEMINI_MODELS[0] ? reply(503, busy) : reply(200, toolCallBody)));
    const result = await callGemini("key", "sys", "add costco");
    expect(calls).toEqual([GEMINI_MODELS[0], GEMINI_MODELS[0], GEMINI_MODELS[1]]);
    expect(result.toolCall?.name).toBe("add_goal");
  });

  it("moves on from a retired model (404) without retrying it", async () => {
    const calls = stubFetch((model) => (model === GEMINI_MODELS[0] ? reply(404, { error: { message: "no longer available" } }) : reply(200, toolCallBody)));
    await callGemini("key", "sys", "x");
    expect(calls).toEqual([GEMINI_MODELS[0], GEMINI_MODELS[1]]);
  });

  it("moves on when a model times out or the network drops", async () => {
    const calls = stubFetch((model) => (model === GEMINI_MODELS[0] ? Promise.reject(new DOMException("timed out", "TimeoutError")) : reply(200, toolCallBody)));
    await callGemini("key", "sys", "x");
    expect(calls).toEqual([GEMINI_MODELS[0], GEMINI_MODELS[1]]);
  });

  it("when every model is busy, throws a plain message -- not the raw API JSON", async () => {
    const calls = stubFetch(() => reply(503, busy));
    const err = await callGemini("key", "sys", "x").then(
      () => new Error("expected a rejection"),
      (e: Error) => e
    );
    expect(err.message).toBe(GEMINI_BUSY_MESSAGE);
    expect(err.message).not.toContain("{");
    expect(new Set(calls)).toEqual(new Set(GEMINI_MODELS));
  });

  it("does not try other models for a bad request or bad key", async () => {
    const calls = stubFetch(() => reply(400, { error: { message: "API key not valid" } }));
    await expect(callGemini("key", "sys", "x")).rejects.toThrow(/Gemini request failed \(400\)/);
    expect(calls).toHaveLength(1);
  });
});

describe("readImageWithGemini", () => {
  it("shares the same fallback chain and returns the model's text", async () => {
    const calls = stubFetch((model) => (model === GEMINI_MODELS[0] ? reply(503, busy) : reply(200, textBody)));
    expect(await readImageWithGemini("key", "prompt", "AAAA", "image/jpeg")).toBe('["Milk"]');
    expect(calls).toEqual([GEMINI_MODELS[0], GEMINI_MODELS[0], GEMINI_MODELS[1]]);
  });
});
