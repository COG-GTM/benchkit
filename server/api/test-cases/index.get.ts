import { TestCase } from "~~/models";

export default defineEventHandler(async (event) => {
  const user = await requireUser(event);
  // Only admins see other users' emails, as in the user list.
  const userFields = user.role === "admin" ? "name email" : "name";

  try {
    const query = getQuery(event);

    // Build filter based on query parameters
    const filter: any = {};

    if (query.project) {
      filter["assigned.project"] = { $in: [query.project].flat().map(String) };
    }

    if (query.user) {
      filter["assigned.user"] = { $in: [query.user].flat().map(String) };
    }

    const testCases = await TestCase.find({
      $and: [filter, await getTestCaseScope(user)],
    })
      .populate("assigned.user", userFields)
      .populate("assigned.project", "name")
      .populate("validated.user", userFields)
      .sort({ createdAt: -1 });

    return testCases;
  } catch {
    throw createError({
      statusCode: 500,
      statusMessage: "Failed to fetch test cases",
    });
  }
});
