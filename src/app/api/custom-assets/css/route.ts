import { assetResponse, buildCustomCssBundle } from "@/lib/services/custom-assets";

export async function GET(request: Request) {
  const { version, css } = await buildCustomCssBundle();
  return assetResponse(request, version, "text/css", css);
}
