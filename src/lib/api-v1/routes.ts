export function v1EndpointMethod(path: string): "GET" | "POST" | null {
  if (/^\/api\/v1\/manager\/(?:handshake|sync-registry)$/.test(path)) return "POST";
  if (/^\/api\/v1\/(?:meta|user\/me|manager\/health|collections\/[^/]+(?:\/[^/]+)?)$/.test(path)) return "GET";
  return null;
}
