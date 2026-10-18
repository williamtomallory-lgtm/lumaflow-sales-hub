import { z } from "zod";

const noControlCharacters = (value: string) => !/[\u0000-\u001f\u007f]/.test(value);
const safeAgentId = z.string().trim().min(1).max(80).regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$/);
const safeLabel = (max: number) => z.string().trim().min(1).max(max).refine(noControlCharacters, "不能包含控制字符。");
const safeOptionalDetails = z.string().trim().max(1_000).refine(noControlCharacters, "不能包含控制字符。").optional();

export const workBrowserApprovalDecisionSchema = z.enum(["allow", "always", "deny"]);
export const workBrowserApprovalStatusSchema = z.enum(["pending", "approved", "denied", "expired"]);
export const workBrowserApprovalScopeSchema = z.literal("login");

/** The only user-visible details an Agent may ask to show in an approval card. */
export const workBrowserApprovalInputSchema = z.object({
  origin: z.string().trim().min(1).max(2_000),
  requestId: z.string().uuid().optional(),
  reason: safeLabel(240),
  details: safeOptionalDetails,
  scope: workBrowserApprovalScopeSchema.default("login"),
}).strict();

/** Server-owned identity is attached after validating the local Agent profile. */
export const workBrowserApprovalRequestSchema = workBrowserApprovalInputSchema.extend({
  agentId: safeAgentId,
  agentName: safeLabel(120),
}).strict();

export const workBrowserApprovalRecordSchema = z.object({
  id: z.string().uuid(),
  origin: z.string().url().max(2_000),
  siteName: safeLabel(255),
  agentId: safeAgentId,
  agentName: safeLabel(120),
  reason: safeLabel(240),
  details: safeOptionalDetails,
  scope: workBrowserApprovalScopeSchema,
  status: workBrowserApprovalStatusSchema,
  decision: workBrowserApprovalDecisionSchema.optional(),
  createdAt: z.string().datetime(),
  expiresAt: z.string().datetime(),
  resolvedAt: z.string().datetime().optional(),
}).strict();

export const workBrowserApprovalRequestActionSchema = z.object({
  action: z.literal("request"),
  agentId: safeAgentId,
  ...workBrowserApprovalInputSchema.shape,
}).strict();

export const workBrowserApprovalDecisionActionSchema = z.object({
  action: z.literal("decision"),
  requestId: z.string().uuid(),
  decision: workBrowserApprovalDecisionSchema,
}).strict();

export const workBrowserApprovalRouteBodySchema = z.discriminatedUnion("action", [
  workBrowserApprovalRequestActionSchema,
  workBrowserApprovalDecisionActionSchema,
]);

export const workBrowserApprovalResultSchema = z.object({
  status: z.enum(["needs-approval", "approved", "denied", "expired"]),
  approval: workBrowserApprovalRecordSchema,
}).strict();

export const workBrowserApprovalListSchema = z.object({
  approvals: z.array(workBrowserApprovalRecordSchema).max(50),
}).strict();

export type WorkBrowserApprovalInput = z.infer<typeof workBrowserApprovalInputSchema>;
export type WorkBrowserApprovalRequest = z.infer<typeof workBrowserApprovalRequestSchema>;
export type WorkBrowserApprovalDecision = z.infer<typeof workBrowserApprovalDecisionSchema>;
export type WorkBrowserApprovalStatus = z.infer<typeof workBrowserApprovalStatusSchema>;
export type WorkBrowserApprovalRecord = z.infer<typeof workBrowserApprovalRecordSchema>;
export type WorkBrowserApprovalResult = z.infer<typeof workBrowserApprovalResultSchema>;
