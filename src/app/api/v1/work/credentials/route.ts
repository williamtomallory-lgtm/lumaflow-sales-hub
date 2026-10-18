import { apiError, apiJson, enforceRateLimit, readValidatedJson, requestId } from "@/lib/server/api-security";
import { authorizeWorkEngineBrowser } from "@/lib/server/work-engine";
import { listWorkCredentials, saveWorkCredential, workCredentialInputSchema } from "@/lib/server/work-credentials";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  const id = requestId(request);
  try { authorizeWorkEngineBrowser(request); return apiJson({ data: { entries: await listWorkCredentials(), protected: process.platform === "win32" } }, 200, id); }
  catch (error) { return apiError(error, id); }
}
export async function POST(request: Request) {
  const id = requestId(request);
  try {
    authorizeWorkEngineBrowser(request, true); enforceRateLimit(request, 20);
    const body = await readValidatedJson(request, workCredentialInputSchema, 12000);
    return apiJson({ data: { entry: await saveWorkCredential(body) } }, 201, id);
  } catch (error) { return apiError(error, id); }
}
