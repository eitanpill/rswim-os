/**
 * The model behind the owner's copilot (brief §6.15). The domain hands it a prompt and tools; the model may only read
 * through those tools and propose actions through them. Nothing it does changes data: proposals wait for the owner.
 */
import { AI_DEFAULT_LEVEL, SYSTEM_PER_REQUEST, aiModelFor } from '@rswim/contracts';
import Anthropic from '@anthropic-ai/sdk';
import { reportUsage } from './usage';

export interface CopilotTool {
  name: string;
  description: string;
  input_schema: {
    type: 'object';
    properties: Record<string, unknown>;
    required: string[];
    additionalProperties: false;
  };
}

export interface CopilotTraceStep {
  tool: string;
  input: unknown;
  /** The tool's answer, or its error code. */
  output: unknown;
  error?: boolean;
}

export interface CopilotRunInput {
  system: string;
  prompt: string;
  tools: CopilotTool[];
  /** Runs one tool; a thrown error becomes an error result the model sees. */
  callTool(name: string, input: unknown): Promise<unknown>;
}

export interface CopilotRunResult {
  answer: string;
  trace: CopilotTraceStep[];
  /** True when the model stopped for a reason other than finishing (turn limit, refusal, length). */
  incomplete: boolean;
}

export interface CopilotModel {
  readonly name: string;
  run(input: CopilotRunInput): Promise<CopilotRunResult>;
}

const CACHE = { type: 'ephemeral' } as const;

/**
 * The system prompt as blocks, with a cache breakpoint after the part every request shares (prompt caching: a cache
 * hit costs 5% of the input price, a write 125%, for five minutes).
 */
export function cachedSystem(system: string): Anthropic.TextBlockParam[] {
  const at = system.lastIndexOf(SYSTEM_PER_REQUEST);
  if (at <= 0) return [{ type: 'text', text: system, cache_control: CACHE }];
  return [
    { type: 'text', text: system.slice(0, at), cache_control: CACHE },
    { type: 'text', text: system.slice(at + 2) },
  ];
}

/** The tools with a cache breakpoint on the last one: the same list for every request, so it is read from the cache. */
export function cachedTools(tools: CopilotTool[]): Anthropic.Tool[] {
  return tools.map((t, i) => (i === tools.length - 1 ? { ...t, cache_control: CACHE } : t));
}

/** Runs a tool and records it, turning a failure into an error result. */
export async function traced(
  input: CopilotRunInput,
  trace: CopilotTraceStep[],
  name: string,
  args: unknown,
): Promise<{ text: string; error: boolean }> {
  try {
    const output = await input.callTool(name, args);
    trace.push({ tool: name, input: args, output });
    return { text: JSON.stringify(output), error: false };
  } catch (e) {
    const code = (e as { code?: unknown }).code;
    const output = typeof code === 'string' ? code : 'copilot.errors.toolFailed';
    trace.push({ tool: name, input: args, output, error: true });
    return { text: JSON.stringify({ error: output }), error: true };
  }
}

/**
 * Claude with the copilot's tools, in a manual loop so every tool runs inside the owner's own database transaction.
 * Used when the copilot policy is on and the web app has ANTHROPIC_API_KEY.
 */
export class ClaudeCopilotModel implements CopilotModel {
  readonly name: string;
  private readonly client: Anthropic;
  private readonly model: string;
  private readonly maxTurns: number;

  constructor(
    opts: { apiKey?: string; model?: string; client?: Anthropic; maxTurns?: number } = {},
  ) {
    this.client = opts.client ?? new Anthropic({ apiKey: opts.apiKey });
    this.model = opts.model ?? aiModelFor('copilot', AI_DEFAULT_LEVEL);
    this.name = `claude:${this.model}`;
    this.maxTurns = opts.maxTurns ?? 8;
  }

  async run(input: CopilotRunInput): Promise<CopilotRunResult> {
    const trace: CopilotTraceStep[] = [];
    const messages: Anthropic.MessageParam[] = [{ role: 'user', content: input.prompt }];
    for (let turn = 0; turn < this.maxTurns; turn++) {
      const response = await this.client.messages.create({
        model: this.model,
        max_tokens: 16000,
        thinking: { type: 'adaptive' },
        // Tools, then the shared system prompt, then (the top-level marker) the conversation so far: each later turn of
        // the same answer reads all of it from the cache.
        cache_control: CACHE,
        system: cachedSystem(input.system),
        tools: cachedTools(input.tools),
        messages,
      });
      reportUsage(this.model, response.usage);
      const text = response.content
        .flatMap((b) => (b.type === 'text' ? [b.text] : []))
        .join('\n')
        .trim();
      if (response.stop_reason !== 'tool_use') {
        return { answer: text, trace, incomplete: response.stop_reason !== 'end_turn' };
      }
      messages.push({ role: 'assistant', content: response.content });
      const results: Anthropic.ToolResultBlockParam[] = [];
      for (const block of response.content) {
        if (block.type !== 'tool_use') continue;
        const r = await traced(input, trace, block.name, block.input);
        results.push({
          type: 'tool_result',
          tool_use_id: block.id,
          content: r.text,
          is_error: r.error,
        });
      }
      messages.push({ role: 'user', content: results });
    }
    return { answer: '', trace, incomplete: true };
  }
}
