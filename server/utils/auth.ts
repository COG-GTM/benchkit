import type { H3Event } from "h3";
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";
import type { HydratedDocument } from "mongoose";
import { Project, User, type IUser } from "~~/models";

export type AuthenticatedUser = HydratedDocument<IUser>;

declare module "h3" {
  interface H3EventContext {
    user?: AuthenticatedUser | null;
  }
}

interface EntraConfig {
  issuer: string;
  audiences: string[];
  jwks: JWTVerifyGetKey;
}

let entraConfig: EntraConfig | null | undefined;

function getEntraConfig(): EntraConfig | null {
  if (entraConfig !== undefined) {
    return entraConfig;
  }

  const tenantId = process.env.AZURE_TENANT_ID;
  const clientId = process.env.AZURE_CLIENT_ID;

  if (!tenantId || !clientId) {
    console.warn(
      "AZURE_TENANT_ID / AZURE_CLIENT_ID are not set; every API request will be rejected as unauthenticated",
    );
    entraConfig = null;
    return entraConfig;
  }

  const authority = `https://login.microsoftonline.com/${tenantId}`;
  entraConfig = {
    issuer: process.env.AZURE_AUTH_ISSUER || `${authority}/v2.0`,
    audiences: [clientId, `api://${clientId}`],
    jwks: createRemoteJWKSet(
      new URL(
        process.env.AZURE_AUTH_JWKS_URI || `${authority}/discovery/v2.0/keys`,
      ),
    ),
  };
  return entraConfig;
}

/**
 * Verifies the caller's Microsoft Entra ID token (an `Authorization: Bearer`
 * header, or the ID token Azure App Service Authentication forwards for the
 * signed-in session) and maps its `oid` claim to a BenchKit user by `azureId`.
 */
async function resolveUser(event: H3Event): Promise<AuthenticatedUser | null> {
  const config = getEntraConfig();
  const bearer = getRequestHeader(event, "authorization")?.match(
    /^Bearer\s+(\S+)$/i,
  )?.[1];
  const token = bearer || getRequestHeader(event, "x-ms-token-aad-id-token");

  if (!config || !token) {
    return null;
  }

  let oid: unknown;
  try {
    const { payload } = await jwtVerify(token, config.jwks, {
      issuer: config.issuer,
      audience: config.audiences,
      algorithms: ["RS256"],
    });
    oid = payload.oid;
  } catch {
    return null;
  }

  if (typeof oid !== "string" || !oid) {
    return null;
  }
  return await User.findOne({ azureId: oid });
}

export async function requireUser(event: H3Event): Promise<AuthenticatedUser> {
  if (event.context.user === undefined) {
    event.context.user = await resolveUser(event);
  }

  if (!event.context.user) {
    throw createError({
      statusCode: 401,
      statusMessage: "Authentication required",
    });
  }

  return event.context.user;
}

export async function requireAdmin(event: H3Event): Promise<AuthenticatedUser> {
  const user = await requireUser(event);

  if (user.role !== "admin") {
    throw createError({
      statusCode: 403,
      statusMessage: "Admin role required",
    });
  }

  return user;
}

/** IDs of the projects the user owns or is a member of. */
export async function getMemberProjectIds(user: AuthenticatedUser) {
  return await Project.distinct("_id", {
    $or: [{ owner: user._id }, { members: user._id }],
  });
}

/**
 * Mongo filter restricting test cases to those the user may see: all for an
 * admin, otherwise those assigned to the user or to one of their projects.
 */
export async function getTestCaseScope(
  user: AuthenticatedUser,
): Promise<Record<string, unknown>> {
  if (user.role === "admin") {
    return {};
  }

  return {
    $or: [
      { "assigned.user": user._id },
      { "assigned.project": { $in: await getMemberProjectIds(user) } },
    ],
  };
}

/**
 * Rejects test case assignments to projects the user is not part of, so a
 * non-admin cannot plant or move test cases into someone else's project, or
 * leave a test case with no assignment (which would hide it from them).
 */
export async function assertAssignableProjects(
  user: AuthenticatedUser,
  assigned: unknown,
): Promise<void> {
  if (user.role === "admin" || assigned === undefined) {
    return;
  }

  if (!Array.isArray(assigned) || assigned.length === 0) {
    throw createError({
      statusCode: 400,
      statusMessage: "assigned must list at least one project",
    });
  }

  const allowed = new Set(
    (await getMemberProjectIds(user)).map((id) => String(id)),
  );
  if (assigned.some((entry) => !allowed.has(String(entry?.project)))) {
    throw createError({
      statusCode: 403,
      statusMessage: "Cannot assign test cases to this project",
    });
  }
}
