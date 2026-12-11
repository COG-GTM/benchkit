import { Types } from "mongoose";
import { TestCase } from "~~/models";

export default defineEventHandler(async (event) => {
  const user = await requireUser(event);
  // Only admins see other users' emails, as in the user list.
  const userFields = user.role === "admin" ? "name email" : "name";

  try {
    const testCaseId = getRouterParam(event, "id");
    const body = await readBody(event);

    const testCase = await TestCase.findOne({
      $and: [{ _id: testCaseId }, await getTestCaseScope(user)],
    });

    if (!testCase) {
      throw createError({
        statusCode: 404,
        statusMessage: "Test case not found",
      });
    }

    // Add validation to the test case, attributed to the signed-in user
    testCase.validated.push({
      timestamp: new Date(),
      user: new Types.ObjectId(String(user._id)),
      comment: body.comment,
      data: body.data,
    });

    await testCase.save();

    // Populate related data before returning
    await testCase.populate("assigned.user", userFields);
    await testCase.populate("assigned.project", "name");
    await testCase.populate("validated.user", userFields);

    return testCase;
  } catch (error: any) {
    throw createError({
      statusCode: error.statusCode || 500,
      statusMessage: error.statusMessage || "Failed to validate test case",
    });
  }
});
