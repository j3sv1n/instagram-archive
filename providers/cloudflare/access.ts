import { createRemoteJWKSet, jwtVerify } from "jose";
type Env = { ACCESS_ISSUER?: string; ACCESS_AUD?: string };
export async function authenticated(env: Partial<Env>, token?: string) {
  const { ACCESS_ISSUER: issuer, ACCESS_AUD: audience } = env;
  if (
    !issuer ||
    !audience ||
    !token ||
    !/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(issuer)
  )
    return false;
  try {
    const keys = createRemoteJWKSet(new URL(issuer + "/cdn-cgi/access/certs"));
    await jwtVerify(token, keys, {
      issuer,
      audience,
      requiredClaims: ["exp"],
      algorithms: ["RS256"],
    });
    return true;
  } catch {
    return false;
  }
}
