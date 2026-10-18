import { z } from "zod";
import { apiError, apiJson, enforceRateLimit, readValidatedJson, requestId } from "@/lib/server/api-security";
import { authorizeWorkEngineBrowser } from "@/lib/server/work-engine";
import { getVirtualWindowsControl, setVirtualWindowsControl } from "@/lib/server/virtual-windows-control";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  const id = requestId(request);
  try { authorizeWorkEngineBrowser(request); return apiJson({ data: { control: await getVirtualWindowsControl() } }, 200, id); }
  catch (error) { return apiError(error, id); }
}
export async function POST(request: Request) {
  const id = requestId(request);
  try {
    authorizeWorkEngineBrowser(request, true); enforceRateLimit(request, 90);
    const body = await readValidatedJson(request, z.object({ mode: z.enum(["agent", "user", "paused"]) }).strict(), 1000);
    return apiJson({ data: { control: await setVirtualWindowsControl(body.mode) } }, 200, id);
  } catch (error) { return apiError(error, id); }
}
