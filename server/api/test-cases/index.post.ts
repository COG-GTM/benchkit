import { TestCase } from "~~/models";

export default defineEventHandler(async (event) => {
  const user = await requireUser(event);
  // Only admins see other users' emails, as in the user list.
  const userFields = user.role === "admin" ? "name email" : "name";

  try {
    const body = await readBody(event);

    await assertAssignableProjects(user, body.assigned ?? []);

    const testCase = new TestCase({
      inputs: body.inputs,
      original: body.original,
      assigned: body.assigned || [],
      validated: [],
    });

    await testCase.save();

    // Populate related data before returning
    await testCase.populate("assigned.user", userFields);
    await testCase.populate("assigned.project", "name");

    return testCase;
  } catch (error: any) {
    throw createError({
      statusCode: error.statusCode || 500,
      statusMessage: error.statusMessage || "Failed to create test case",
    });
  }
});
