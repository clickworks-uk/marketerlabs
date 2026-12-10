import { generateObject, generateText, type LanguageModel } from "ai";
import { z } from "zod";
import { aiEnabled, config } from "@/lib/config";

/**
 * Model access, via the Vercel AI Gateway.
 *
 * Every AI feature in this module has a deterministic counterpart and reports
 * which one produced a given result, so the platform is fully usable with no
 * model configured and never presents rule-based output as model output.
 */

export type Engine = "ai" | "deterministic";

export function model(fast = false): LanguageModel {
  return (fast ? config.ai.fastModel : config.ai.model) as LanguageModel;
}

export const isAiAvailable = aiEnabled;

/**
 * Asks the model for a structured object. Returns `undefined` rather than
 * throwing when no model is configured or the call fails, so every caller is
 * forced to have a non-AI path.
 */
export async function tryGenerateObject<T extends z.ZodType>(options: {
  schema: T;
  system: string;
  prompt: string;
  fast?: boolean;
  maxRetries?: number;
}): Promise<z.infer<T> | undefined> {
  if (!aiEnabled) return undefined;
  try {
    const { object } = await generateObject({
      model: model(options.fast),
      schema: options.schema,
      system: options.system,
      prompt: options.prompt,
      maxRetries: options.maxRetries ?? 1,
    });
    return object as z.infer<T>;
  } catch (error) {
    console.warn("[ai] structured generation failed, falling back to rules:", error);
    return undefined;
  }
}

/** Asks the model for prose. Returns `undefined` on any failure. */
export async function tryGenerateText(options: {
  system: string;
  prompt: string;
  fast?: boolean;
}): Promise<string | undefined> {
  if (!aiEnabled) return undefined;
  try {
    const { text } = await generateText({
      model: model(options.fast),
      system: options.system,
      prompt: options.prompt,
      maxRetries: 1,
    });
    return text.trim() || undefined;
  } catch (error) {
    console.warn("[ai] text generation failed, falling back to rules:", error);
    return undefined;
  }
}

/**
 * The honesty rules every prompt in this module inherits. These are not
 * stylistic preferences: a prospecting tool that invents facts about real
 * businesses, or invents a relationship with a stranger, causes real harm to
 * the recipient and real legal exposure for the sender.
 */
export const HONESTY_RULES = `
Rules you must follow without exception:
- Never state a fact about a company or person that is not in the data you were given.
- Never invent a weakness, a figure, a statistic, a customer count, a revenue, a review or an award.
- Never imply a previous conversation, meeting, introduction, mutual connection, shared
  acquaintance or existing relationship. There is none.
- Never claim to have used, bought from, visited or been referred to the recipient's business.
- Never promise a result, a ranking, a revenue figure, a timescale or a guarantee.
- Never state a price, discount, or contractual term unless it is given to you as quotable.
- If you want to say something you cannot evidence, mark it clearly as an assumption
  instead of asserting it.
- Where data is missing, say less. A shorter, duller, true message is the correct output.
`.trim();
