const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export default defineEventHandler(async (event) => {
  let pathname: string;
  try {
    pathname = decodeURI(getRequestURL(event).pathname).toLowerCase();
  } catch {
    throw createError({ statusCode: 400, statusMessage: "Malformed URL" });
  }

  // `/api/_nuxt_icon` is @nuxt/icon's public icon endpoint, not app data.
  if (
    !/^\/+api(\/|$)/.test(pathname) ||
    pathname.startsWith("/api/_nuxt_icon/")
  ) {
    return;
  }

  // App Service Authentication signs users in with a cookie, so a cross-site
  // form post would carry the session: reject state changes from other origins.
  const origin = getRequestHeader(event, "origin");
  if (!SAFE_METHODS.has(event.method) && origin) {
    let requestOrigin: string | undefined;
    try {
      requestOrigin = new URL(origin).origin;
    } catch {
      requestOrigin = undefined;
    }
    const serverOrigin = `${getRequestProtocol(event, { xForwardedProto: true })}://${getRequestHost(event, { xForwardedHost: true })}`;
    if (requestOrigin !== serverOrigin) {
      throw createError({
        statusCode: 403,
        statusMessage: "Cross-origin request rejected",
      });
    }
  }

  await requireUser(event);
});
