import { apiError, enforceRateLimit, requestId } from "@/lib/server/api-security";
import { authorizeWorkEngineBrowser } from "@/lib/server/work-engine";
import { virtualWindowsScreen } from "@/lib/server/virtual-windows";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  try {
    authorizeWorkEngineBrowser(request); enforceRateLimit(request, 90);
    return new Response(new Uint8Array(await virtualWindowsScreen()), { headers: { "content-type": "image/jpeg", "cache-control": "no-store" } });
  } catch (error) { return apiError(error, requestId(request)); }
}
