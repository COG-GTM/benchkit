export default defineNuxtRouteMiddleware(async () => {
  try {
    const me = await $fetch<{ role: string }>("/api/me", {
      headers: useRequestHeaders([
        "authorization",
        "cookie",
        "x-ms-token-aad-id-token",
      ]),
    });
    if (me.role === "admin") {
      return;
    }
  } catch {
    // Not signed in: fall through to the error below.
  }

  return abortNavigation(
    createError({
      statusCode: 403,
      statusMessage: "Admin access required",
      fatal: true,
    }),
  );
});
