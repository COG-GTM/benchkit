import { Project } from "~~/models";

export default defineEventHandler(async (event) => {
  const user = await requireUser(event);

  try {
    const filter =
      user.role === "admin"
        ? {}
        : { $or: [{ owner: user._id }, { members: user._id }] };

    const projects = await Project.find(filter)
      .populate("owner", "name email")
      .populate("members", "name email");
    return projects;
  } catch {
    throw createError({
      statusCode: 500,
      statusMessage: "Failed to fetch projects",
    });
  }
});
