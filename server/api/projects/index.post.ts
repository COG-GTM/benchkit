import { Project } from "~~/models";

export default defineEventHandler(async (event) => {
  const user = await requireUser(event);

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
    await project.populate("owner", "name email");
    await project.populate("members", "name email");

    return project;
  } catch {
    throw createError({
      statusCode: 500,
      statusMessage: "Failed to create project",
    });
  }
});
