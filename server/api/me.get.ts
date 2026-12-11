export default defineEventHandler(async (event) => {
  const user = await requireUser(event);

  return {
    _id: user._id,
    name: user.name,
    email: user.email,
    role: user.role,
  };
});
