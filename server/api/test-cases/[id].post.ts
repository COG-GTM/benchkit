import { Project, TestCase } from "~~/models";

export default defineEventHandler(async (event) => {
  const user = await requireUser(event);
  // Only admins see other users' emails, as in the user list.
  const userFields = user.role === "admin" ? "name email" : "name";

  try {
    const testCaseId = getRouterParam(event, "id");

    if (!testCaseId) {
      throw createError({
        statusCode: 400,
        statusMessage: "Test case ID is required",
      });
    }

    const existing = await TestCase.findOne({
      $and: [{ _id: testCaseId }, await getTestCaseScope(user)],
    }).select("assigned");

    if (!existing) {
      throw createError({
        statusCode: 404,
        statusMessage: "Test case not found",
      });
    }

    const body = (await readBody(event)) || {};
    const method = body._method || "GET";

    // Changing or deleting a case requires owning every project it is
    // assigned to; direct assignees and project members can only read it.
    const assignedProjectIds = [
      ...new Set(
        existing.assigned
          .filter((a) => a.project)
          .map((a) => String(a.project)),
      ),
    ];
    // Projects deleted since the case was assigned no longer count.
    const [ownedProjects, existingProjects] = await Promise.all([
      Project.countDocuments({
        _id: { $in: assignedProjectIds },
        owner: user._id,
      }),
      Project.countDocuments({ _id: { $in: assignedProjectIds } }),
    ]);
    const ownsAssignedProject =
      user.role === "admin" ||
      (ownedProjects > 0 && ownedProjects === existingProjects);

    if (method === "DELETE") {
      if (!ownsAssignedProject) {
        throw createError({
          statusCode: 403,
          statusMessage: "Only a project owner or an admin can delete it",
        });
      }

      await TestCase.findByIdAndDelete(testCaseId);

      return { success: true, message: "Test case deleted successfully" };
    }

    if (method === "PATCH") {
      // Validations are only added through /validate, as the caller.
      const updateData: Record<string, unknown> = {};
      for (const field of ["inputs", "original", "assigned"]) {
        if (body[field] !== undefined) {
          updateData[field] = body[field];
        }
      }

      if (!ownsAssignedProject) {
        throw createError({
          statusCode: 403,
          statusMessage: "Only a project owner or an admin can change it",
        });
      }
      await assertAssignableProjects(user, updateData.assigned);

      const updatedTestCase = await TestCase.findByIdAndUpdate(
        testCaseId,
        { ...updateData, updatedAt: new Date() },
        { new: true, runValidators: true },
      )
        .populate("assigned.project", "name")
        .populate("assigned.user", userFields);

      if (!updatedTestCase) {
        throw createError({
          statusCode: 404,
          statusMessage: "Test case not found",
        });
      }

      return updatedTestCase;
    }

    // Default GET behavior
    const testCase = await TestCase.findById(testCaseId)
      .populate("assigned.project", "name")
      .populate("assigned.user", userFields);

    if (!testCase) {
      throw createError({
        statusCode: 404,
        statusMessage: "Test case not found",
      });
    }

    return testCase;
  } catch (error: any) {
    throw createError({
      statusCode: error.statusCode || 500,
      statusMessage: error.statusMessage || "Internal server error",
    });
  }
});
