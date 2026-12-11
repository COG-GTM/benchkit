import { Project } from "~~/models";

export default defineEventHandler(async (event) => {
  const user = await requireUser(event);
  // Only admins see other users' emails, as in the user list.
  const userFields = user.role === "admin" ? "name email" : "name";

  try {
    const body = await readBody(event);

    const project = new Project({
      name: body.name,
      description: body.description,
      // Only admins may create projects on behalf of someone else.
      owner: user.role === "admin" && body.owner ? body.owner : user._id,
      members: body.members || [],
    });

    await project.save();

    // Populate the owner and members before returning
    await project.populate("owner", userFields);
    await project.populate("members", userFields);

    return project;
  } catch {
    throw createError({
      statusCode: 500,
      statusMessage: "Failed to create project",
    });
  }
});
