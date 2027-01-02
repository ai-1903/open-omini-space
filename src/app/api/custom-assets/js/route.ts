import { assetResponse, buildCustomJsBundle } from "@/lib/services/custom-assets";

export async function GET(request: Request) {
  const { version, js } = await buildCustomJsBundle();
  return assetResponse(request, version, "application/javascript", js);
}
