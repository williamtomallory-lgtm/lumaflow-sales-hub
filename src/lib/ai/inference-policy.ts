import {
  assistantInferenceProfileSchema,
  assistantReasoningModeSchema,
  type AssistantInferenceProfile,
  type AssistantModelProfileId,
  type AssistantReasoningMode,
} from "../contracts/api";

export const LEGACY_INFERENCE_PROFILES = ["legacy-fast", "legacy-normal", "legacy-deep"] as const;
export type LegacyInferenceProfile = (typeof LEGACY_INFERENCE_PROFILES)[number];

export type InferenceInputBudget = {
  /** Safe user-plus-selected-file正文 budget for an 8K-context runtime. */
  maxContextCharacters: number;
  /** User text is rejected above this value; it is never silently truncated. */
  maxUserCharacters: number;
  /** Remaining正文 budget available to selected knowledge files. */
  maxFileCharacters: number;
};

export type InferenceProfileSettings = {
  thinkingEnabled: boolean;
  maxOutputTokens: number;
  timeoutCeilingMs: number;
  maxContextCharacters: number;
  providerReasoningEffort: "none" | "low" | "medium" | "high" | "max";
};

/**
 * Application-facing profiles map to bounded completion and time budgets.
 * A generic OpenAI-compatible endpoint does not promise native thinking;
 * Light/Medium/Ultra also change the task instructions sent to the model.
 */
export const INFERENCE_PROFILE_SETTINGS: Record<AssistantInferenceProfile, InferenceProfileSettings> = {
  light: {
    thinkingEnabled: false,
    maxOutputTokens: 1_024,
    timeoutCeilingMs: 120_000,
    maxContextCharacters: 4_000,
    providerReasoningEffort: "none",
  },
  instant: {
    thinkingEnabled: false,
    maxOutputTokens: 1_024,
    timeoutCeilingMs: 120_000,
    maxContextCharacters: 4_000,
    providerReasoningEffort: "none",
  },
  medium: {
    thinkingEnabled: true,
    maxOutputTokens: 2_048,
    timeoutCeilingMs: 180_000,
    maxContextCharacters: 4_000,
    providerReasoningEffort: "medium",
  },
  ultra: {
    thinkingEnabled: true,
    maxOutputTokens: 3_072,
    timeoutCeilingMs: 290_000,
    maxContextCharacters: 4_000,
    providerReasoningEffort: "max",
  },
  high: {
    thinkingEnabled: true,
    maxOutputTokens: 2_560,
    timeoutCeilingMs: 240_000,
    maxContextCharacters: 2_000,
    providerReasoningEffort: "high",
  },
  "extra-high": {
    thinkingEnabled: true,
    maxOutputTokens: 4_096,
    timeoutCeilingMs: 300_000,
    maxContextCharacters: 1_500,
    providerReasoningEffort: "max",
  },
  pro: {
    thinkingEnabled: true,
    // The 14B route is the capability upgrade. Keep the completion budget at
    // 4K so an 8K context still has room for instructions, tool schemas and
    // tool results; Pro does not pretend to fit an 8K answer into that window.
    maxOutputTokens: 4_096,
    timeoutCeilingMs: 300_000,
    maxContextCharacters: 1_200,
    providerReasoningEffort: "max",
  },
};

/** The larger local context leaves room for longer user input and answers. */
export function profileBudgetsForContext(profile: AssistantInferenceProfile, contextTokens?: number | null) {
  const settings = INFERENCE_PROFILE_SETTINGS[profile];
  if (!contextTokens || contextTokens < 24_576) return {
    maxContextCharacters: settings.maxContextCharacters,
    maxOutputTokens: settings.maxOutputTokens,
  };
  if (profile === "light" || profile === "instant") return { maxContextCharacters: 8_000, maxOutputTokens: 2_048 };
  if (profile === "medium") return { maxContextCharacters: 10_000, maxOutputTokens: 4_096 };
  if (profile === "ultra") return { maxContextCharacters: 12_000, maxOutputTokens: 6_144 };
  return { maxContextCharacters: settings.maxContextCharacters, maxOutputTokens: settings.maxOutputTokens };
}

const LEGACY_CONTEXT_CHARACTERS = 4_000;
const LEGACY_OUTPUT_BUDGETS: Record<LegacyInferenceProfile, number> = {
  "legacy-fast": 2_048,
  "legacy-normal": 8_192,
  "legacy-deep": 8_192,
};

export type InferencePolicyResolution = {
  requestedMode: AssistantReasoningMode;
  requestedProfile: AssistantInferenceProfile | null;
  resolvedMode: AssistantReasoningMode;
  resolvedProfile: AssistantInferenceProfile | LegacyInferenceProfile;
  requestedModelProfileId: AssistantModelProfileId;
  resolvedModelProfileId: AssistantModelProfileId;
  thinkingEnabled: boolean;
  maxOutputTokens: number;
  timeoutMs: number;
  inputBudget: InferenceInputBudget;
  providerReasoningEffort: InferenceProfileSettings["providerReasoningEffort"] | "legacy";
};

export class InferencePolicyError extends Error {
  constructor(public readonly status: 422 | 503, public readonly code: string, message: string) {
    super(message);
    this.name = "InferencePolicyError";
  }
}

function clampConfiguredTimeout(timeoutMs: number | undefined) {
  if (!Number.isFinite(timeoutMs)) return 120_000;
  return Math.min(300_000, Math.max(5_000, Math.trunc(timeoutMs as number)));
}

function legacyProfile(mode: "fast" | "normal" | "deep"): LegacyInferenceProfile {
  return mode === "fast" ? "legacy-fast" : mode === "normal" ? "legacy-normal" : "legacy-deep";
}

function inputBudget(maxContextCharacters: number): InferenceInputBudget {
  return {
    maxContextCharacters,
    maxUserCharacters: maxContextCharacters,
    // Route code subtracts the actual user text before loading selected files.
    maxFileCharacters: maxContextCharacters,
  };
}

export function isCurrentInferenceProfile(value: string): value is AssistantInferenceProfile {
  return assistantInferenceProfileSchema.safeParse(value).success;
}

/** Pure shared lookup for UI input-limit hints; it performs no model probing. */
export function getInferenceProfileInputBudget(profile: AssistantInferenceProfile) {
  return INFERENCE_PROFILE_SETTINGS[assistantInferenceProfileSchema.parse(profile)].maxContextCharacters;
}

/**
 * Resolve the public request into a server-owned model/profile policy. The
 * model profile is never taken from a URL, model name, or credential. Pro is
 * intentionally local-only: a configured custom service cannot be silently
 * substituted, and an 8B request is made explicit as a 14B route.
 */
export function resolveInferencePolicy(input: {
  mode: AssistantReasoningMode;
  modelProfileId?: AssistantModelProfileId;
  configuredTimeoutMs?: number;
  modelMaxOutputTokens?: number;
  modelContextTokens?: number | null;
  configuredSupportedModes?: string[];
  modelSupportedModes?: readonly string[];
}): InferencePolicyResolution {
  const mode = assistantReasoningModeSchema.parse(input.mode);
  const requestedModelProfileId = input.modelProfileId ?? "configured";
  const configuredTimeoutMs = input.configuredTimeoutMs === undefined
    ? undefined
    : clampConfiguredTimeout(input.configuredTimeoutMs);

  if (input.modelSupportedModes && !input.modelSupportedModes.includes(mode)) {
    throw new InferencePolicyError(422, "MODEL_PROFILE_MODE_UNSUPPORTED", "当前模型未声明支持该强度档位。");
  }

  if (!isCurrentInferenceProfile(mode)) {
    const profile = legacyProfile(mode);
    return {
      requestedMode: mode,
      requestedProfile: null,
      resolvedMode: mode,
      resolvedProfile: profile,
      requestedModelProfileId,
      resolvedModelProfileId: requestedModelProfileId,
      thinkingEnabled: mode !== "fast",
      maxOutputTokens: input.modelMaxOutputTokens === undefined
        ? LEGACY_OUTPUT_BUDGETS[profile]
        : Math.min(LEGACY_OUTPUT_BUDGETS[profile], input.modelMaxOutputTokens),
      timeoutMs: configuredTimeoutMs ?? 120_000,
      inputBudget: inputBudget(LEGACY_CONTEXT_CHARACTERS),
      providerReasoningEffort: "legacy",
    };
  }

  const settings = INFERENCE_PROFILE_SETTINGS[mode];
  const effectiveBudgets = profileBudgetsForContext(mode, input.modelContextTokens);
  if (requestedModelProfileId === "configured" && !(input.configuredSupportedModes ?? ["light"]).includes(mode)) {
    if (mode === "pro") {
      throw new InferencePolicyError(503, "PRO_MODEL_REQUIRED", "Pro requires the installed local qwen3:14b model; a custom service cannot be used as a silent fallback.");
    }
    throw new InferencePolicyError(422, "MODEL_PROFILE_MODE_UNSUPPORTED", "当前模型未声明支持该强度档位。");
  }

  const resolvedModelProfileId = mode === "pro" && requestedModelProfileId === "local-qwen3-8b"
    ? "local-qwen3-14b"
    : requestedModelProfileId;
  const maxOutputTokens = input.modelMaxOutputTokens === undefined
    ? effectiveBudgets.maxOutputTokens
    : Math.min(effectiveBudgets.maxOutputTokens, input.modelMaxOutputTokens);

  return {
    requestedMode: mode,
    requestedProfile: mode,
    resolvedMode: mode,
    resolvedProfile: mode,
    requestedModelProfileId,
    resolvedModelProfileId,
    thinkingEnabled: settings.thinkingEnabled,
    maxOutputTokens,
    timeoutMs: configuredTimeoutMs === undefined
      ? settings.timeoutCeilingMs
      : Math.min(configuredTimeoutMs, settings.timeoutCeilingMs),
    inputBudget: inputBudget(effectiveBudgets.maxContextCharacters),
    providerReasoningEffort: settings.providerReasoningEffort,
  };
}

/** Apply provider-specific output ceilings while preserving the audit fields. */
export function withModelOutputBudget(policy: InferencePolicyResolution, modelMaxOutputTokens: number) {
  return {
    ...policy,
    maxOutputTokens: Math.min(policy.maxOutputTokens, modelMaxOutputTokens),
  };
}

export function inputBudgetHeader(policy: InferencePolicyResolution) {
  return String(policy.inputBudget.maxContextCharacters);
}

export function inputBudgetDetailsHeader(policy: InferencePolicyResolution) {
  return JSON.stringify(policy.inputBudget);
}
