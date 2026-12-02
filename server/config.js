const fields = ["apiKey", "authDomain", "projectId", "appId"];

export function firebaseConfig(raw) {
  if (!raw) return null;
  let value;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!fields.every((field) => typeof value?.[field] === "string" && value[field].trim())) return null;
  // Only publish Firebase web config. A provider secret pasted here must stay server-side.
  if (!/^AIza[\w-]{35}$/.test(value.apiKey)
    || !/^[a-z0-9][a-z0-9.-]*$/i.test(value.authDomain)
    || !/^[a-z][a-z0-9-]+$/.test(value.projectId)
    || !/^1:\d+:web:[a-f0-9]+$/i.test(value.appId)) return null;
  return Object.fromEntries(fields.map((field) => [field, value[field]]));
}

export const publicHeaders = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "X-Frame-Options": "DENY",
  "Content-Security-Policy": [
    "default-src 'self'",
    "script-src 'self' https://www.gstatic.com/firebasejs/ https://apis.google.com",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "connect-src 'self' https://*.googleapis.com https://*.firebaseapp.com",
    "frame-src https://*.firebaseapp.com https://accounts.google.com",
    "base-uri 'none'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
  ].join("; "),
};

export function json(status, payload, extra = {}) {
  return Response.json(payload, {
    status,
    headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...extra },
  });
}
