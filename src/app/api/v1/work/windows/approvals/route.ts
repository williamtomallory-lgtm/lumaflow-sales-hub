import { ApiHttpError, apiError, apiJson, enforceRateLimit, readValidatedJson, requestId } from "@/lib/server/api-security";
import { authorizeWorkEngineBrowser } from "@/lib/server/work-engine";
import { getCowAgentProfile } from "@/lib/server/cowagent-client";
import { workBrowserApprovalRouteBodySchema } from "@/lib/contracts/work-browser-approval";
import { decideWorkBrowserApproval, listWorkBrowserApprovals, requestWorkBrowserApproval } from "@/lib/server/work-browser-approvals";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const id = requestId(request);
  try {
    authorizeWorkEngineBrowser(request);
    enforceRateLimit(request, 60);
    const agentId = new URL(request.url).searchParams.get("agentId") || undefined;
    return apiJson({ data: { approvals: await listWorkBrowserApprovals(agentId) } }, 200, id);
  } catch (error) {
    return apiError(error, id);
  }
}

export async function POST(request: Request) {
  const id = requestId(request);
  try {
    authorizeWorkEngineBrowser(request, true);
    enforceRateLimit(request, 60);
    const body = await readValidatedJson(request, workBrowserApprovalRouteBodySchema, 12_000);
    if (body.action === "request") {
      const profile = await getCowAgentProfile(body.agentId);
      if (profile.type !== "local") throw new ApiHttpError(403, "LOCAL_AGENT_REQUIRED", "网站授权只允许本地 Agent 请求。");
      const input = { origin: body.origin, ...(body.requestId ? { requestId: body.requestId } : {}), reason: body.reason, ...(body.details ? { details: body.details } : {}), scope: body.scope };
      const result = await requestWorkBrowserApproval({ ...input, agentId: profile.id, agentName: profile.name });
      return apiJson({ data: result }, result.status === "needs-approval" ? 202 : 200, id);
    }
    const result = await decideWorkBrowserApproval(body.requestId, body.decision);
    return apiJson({ data: result }, 200, id);
  } catch (error) {
    return apiError(error, id);
  }
}
