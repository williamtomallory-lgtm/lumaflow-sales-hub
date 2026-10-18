import { ApiHttpError, apiError, apiJson, enforceRateLimit, requestId } from "@/lib/server/api-security";
import { authorizeWorkEngineBrowser } from "@/lib/server/work-engine";
import {
  MAX_VIRTUAL_WINDOWS_MULTIPART_BYTES,
  uploadVirtualWindowsFiles,
} from "@/lib/server/virtual-windows-files";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function boundedMultipartRequest(request: Request) {
  const declaredLength = Number(request.headers.get("content-length") ?? 0);
  if (Number.isFinite(declaredLength) && declaredLength > MAX_VIRTUAL_WINDOWS_MULTIPART_BYTES) {
    throw new ApiHttpError(413, "PAYLOAD_TOO_LARGE", "上传请求超过 105 MiB 限制。");
  }
  if (!request.body) return request;
  const reader = request.body.getReader();
  let total = 0;
  const bounded = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const result = await reader.read();
      if (result.done) {
        controller.close();
        return;
      }
      total += result.value.byteLength;
      if (total > MAX_VIRTUAL_WINDOWS_MULTIPART_BYTES) {
        await reader.cancel();
        controller.error(new ApiHttpError(413, "PAYLOAD_TOO_LARGE", "上传请求超过 105 MiB 限制。"));
        return;
      }
      controller.enqueue(result.value);
    },
    cancel(reason) {
      return reader.cancel(reason);
    },
  });
  return new Request(request.url, {
    method: request.method,
    headers: request.headers,
    body: bounded,
    duplex: "half",
  } as RequestInit & { duplex: "half" });
}

export async function POST(request: Request) {
  const id = requestId(request);
  try {
    authorizeWorkEngineBrowser(request, true);
    enforceRateLimit(request, 10);
    let formData: FormData;
    try {
      formData = await boundedMultipartRequest(request).formData();
    } catch (error) {
      if (error instanceof ApiHttpError) throw error;
      throw new ApiHttpError(400, "INVALID_MULTIPART", "无法读取上传表单，请重新选择文件后再试。");
    }
    return apiJson({ data: await uploadVirtualWindowsFiles(formData.getAll("files")) }, 201, id);
  } catch (error) {
    return apiError(error, id);
  }
}
