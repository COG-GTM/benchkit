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

    if (!isAdmin && String(caller._id) !== userId) {
      throw createError({
        statusCode: 403,
        statusMessage: "You can only access your own user record",
      });
    }

    const body = (await readBody(event)) || {};
    const method = body._method || "GET";

    if (method === "DELETE") {
      if (!isAdmin) {
        throw createError({
          statusCode: 403,
          statusMessage: "Admin role required",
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
      const editableFields = isAdmin
        ? ADMIN_EDITABLE_FIELDS
        : SELF_EDITABLE_FIELDS;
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
