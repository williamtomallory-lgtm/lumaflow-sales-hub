import { apiError, apiJson, enforceRateLimit, readValidatedJson, requestId } from "@/lib/server/api-security";
import { authorizeWorkEngineBrowser } from "@/lib/server/work-engine";
import { executeVirtualWindows, virtualWindowsActionSchema } from "@/lib/server/virtual-windows";
export const runtime = "nodejs";
export async function POST(request: Request) {
  const id = requestId(request);
  try {
    authorizeWorkEngineBrowser(request, true); enforceRateLimit(request, 180);
    return apiJson({ data: await executeVirtualWindows(await readValidatedJson(request, virtualWindowsActionSchema, 150000), "user") }, 200, id);
  } catch (error) { return apiError(error, id); }
}
