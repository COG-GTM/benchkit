import { Project } from "~~/models";

export default defineEventHandler(async (event) => {
  const user = await requireUser(event);
  // Only admins see other users' emails, as in the user list.
  const userFields = user.role === "admin" ? "name email" : "name";
  const isAdmin = user.role === "admin";

  try {
    const projectId = getRouterParam(event, "id");

    if (!projectId) {
      throw createError({
        statusCode: 400,
        statusMessage: "Project ID is required",
      });
    }

    const existing = await Project.findById(projectId).select("owner members");
    const callerId = String(user._id);
    const isOwner = !!existing && String(existing.owner) === callerId;
    const isMember =
      !!existing && existing.members.some((id) => String(id) === callerId);

    // Hide projects the caller has no part in, as if they did not exist.
    if (!existing || !(isAdmin || isOwner || isMember)) {
      throw createError({
        statusCode: 404,
        statusMessage: "Project not found",
      });
    }

    const body = (await readBody(event)) || {};
    const method = body._method || "GET";

    if ((method === "DELETE" || method === "PATCH") && !(isAdmin || isOwner)) {
      throw createError({
        statusCode: 403,
        statusMessage: "Only the project owner or an admin can modify it",
      });
    }

    if (method === "DELETE") {
      const result = await Project.findByIdAndDelete(projectId);

      if (!result) {
        throw createError({
          statusCode: 404,
          statusMessage: "Project not found",
        });
      }

      return { success: true, message: "Project deleted successfully" };
    }

    if (method === "PATCH") {
      const updateData: Record<string, unknown> = {};
      for (const field of ["name", "description", "members"]) {
        if (body[field] !== undefined) {
          updateData[field] = body[field];
        }
      }
      // Transferring ownership is an admin action.
      if (isAdmin && body.owner !== undefined) {
        updateData.owner = body.owner;
      }

      const updatedProject = await Project.findByIdAndUpdate(
        projectId,
        { ...updateData, updatedAt: new Date() },
        { new: true, runValidators: true },
      )
        .populate("owner", userFields)
        .populate("members", userFields);

      if (!updatedProject) {
        throw createError({
          statusCode: 404,
          statusMessage: "Project not found",
        });
      }

      return updatedProject;
    }

    // Default GET behavior
    const project = await Project.findById(projectId)
      .populate("owner", userFields)
      .populate("members", userFields);

    if (!project) {
      throw createError({
        statusCode: 404,
        statusMessage: "Project not found",
      });
    }

    return project;
  } catch (error: any) {
    throw createError({
      statusCode: error.statusCode || 500,
      statusMessage: error.statusMessage || "Internal server error",
    });
  }
});
