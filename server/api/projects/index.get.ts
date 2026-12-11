import { Project } from "~~/models";

export default defineEventHandler(async (event) => {
  const user = await requireUser(event);
  // Only admins see other users' emails, as in the user list.
  const userFields = user.role === "admin" ? "name email" : "name";

  try {
    const filter =
      user.role === "admin"
        ? {}
        : { $or: [{ owner: user._id }, { members: user._id }] };

    const projects = await Project.find(filter)
      .populate("owner", userFields)
      .populate("members", userFields);
    return projects;
  } catch {
    throw createError({
      statusCode: 500,
      statusMessage: "Failed to fetch projects",
    });
  }
});
