import { User } from "~~/models";

const ADMIN_EDITABLE_FIELDS = ["email", "name", "role", "azureId"] as const;
const SELF_EDITABLE_FIELDS = ["name"] as const;

export default defineEventHandler(async (event) => {
  const caller = await requireUser(event);
  const isAdmin = caller.role === "admin";

  try {
    const userId = getRouterParam(event, "id");

    if (!userId) {
      throw createError({
        statusCode: 400,
        statusMessage: "User ID is required",
      });
    }

    // Only canonical ids, so `isSelf` cannot be dodged with an equivalent
    // spelling of the caller's own id.
    if (!/^[0-9a-f]{24}$/.test(userId)) {
      throw createError({
        statusCode: 404,
        statusMessage: "User not found",
      });
    }

    const isSelf = String(caller._id) === userId;

    if (!isAdmin && !isSelf) {
      throw createError({
        statusCode: 403,
        statusMessage: "You can only access your own user record",
      });
    }

    const body = (await readBody(event)) || {};
    const method = body._method || "GET";

    if (method === "DELETE") {
      // Admins cannot delete themselves, so BenchKit always keeps an admin.
      if (!isAdmin || isSelf) {
        throw createError({
          statusCode: 403,
          statusMessage: isAdmin
            ? "You cannot delete your own account"
            : "Admin role required",
        });
      }

      const result = await User.findByIdAndDelete(userId);

      if (!result) {
        throw createError({
          statusCode: 404,
          statusMessage: "User not found",
        });
      }

      return { success: true, message: "User deleted successfully" };
    }

    if (method === "PATCH") {
      // Nobody changes their own role or Entra ID, so an admin cannot lock
      // themselves (and possibly everyone) out of administration.
      const editableFields =
        isAdmin && !isSelf ? ADMIN_EDITABLE_FIELDS : SELF_EDITABLE_FIELDS;
      const target = await User.findById(userId);
      if (!target) {
        throw createError({
          statusCode: 404,
          statusMessage: "User not found",
        });
      }
      const blockedChange = ADMIN_EDITABLE_FIELDS.find(
        (field) =>
          !(editableFields as readonly string[]).includes(field) &&
          body[field] !== undefined &&
          String(body[field]).trim() !== String(target[field] ?? "").trim(),
      );
      if (blockedChange) {
        throw createError({
          statusCode: 403,
          statusMessage: `You cannot change your own ${blockedChange}`,
        });
      }

      const updateData: Record<string, unknown> = {};
      for (const field of editableFields) {
        if (body[field] !== undefined) {
          updateData[field] = body[field];
        }
      }

      const updatedUser = await User.findByIdAndUpdate(
        userId,
        { ...updateData, updatedAt: new Date() },
        { new: true, runValidators: true },
      );

      if (!updatedUser) {
        throw createError({
          statusCode: 404,
          statusMessage: "User not found",
        });
      }

      return updatedUser;
    }

    // Default GET behavior
    const user = await User.findById(userId);

    if (!user) {
      throw createError({
        statusCode: 404,
        statusMessage: "User not found",
      });
    }

    return user;
  } catch (error: any) {
    throw createError({
      statusCode: error.statusCode || 500,
      statusMessage: error.statusMessage || "Internal server error",
    });
  }
});
