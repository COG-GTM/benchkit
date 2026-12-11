import { User } from "~~/models";

export default defineEventHandler(async (event) => {
  const user = await requireUser(event);

  try {
    // Non-admins only need names to pick assignees and members.
    return await User.find().select(user.role === "admin" ? "" : "name role");
  } catch {
    throw createError({
      statusCode: 500,
      statusMessage: "Failed to fetch users",
    });
  }
});
