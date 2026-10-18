import { z } from "zod";
import { apiError, apiJson, enforceRateLimit, readValidatedJson, requestId } from "@/lib/server/api-security";
import { authorizeWorkEngineBrowser } from "@/lib/server/work-engine";
import { getVirtualWindowsStatus, startVirtualWindows } from "@/lib/server/virtual-windows";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  const id = requestId(request);
  try { authorizeWorkEngineBrowser(request); enforceRateLimit(request, 120); return apiJson({ data: await getVirtualWindowsStatus() }, 200, id); }
  catch (error) { return apiError(error, id); }
}
export async function POST(request: Request) {
  const id = requestId(request);
  try {
    authorizeWorkEngineBrowser(request, true); enforceRateLimit(request, 10);
    await readValidatedJson(request, z.object({ action: z.literal("start") }).strict(), 1000);
    return apiJson({ data: await startVirtualWindows("user") }, 200, id);
  } catch (error) { return apiError(error, id); }
}
