import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { fetch, setup, url } from "@nuxt/test-utils/e2e";
import { exportJWK, generateKeyPair, SignJWT, type CryptoKey } from "jose";
import mongoose from "mongoose";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Project, TestCase, User } from "../models";

// Regression tests for the missing authentication/authorization layer: the
// API used to serve every route, including user admin and the database wipe
// at /api/seed, to anonymous callers.

type Doc = { _id: string } & Record<string, unknown>;

const CLIENT_ID = "benchkit-test-client";
let issuer = "";
let signingKey: CryptoKey;
let jwksServer: Server;
let mongod: ChildProcess;
let dbPath: string;

const ids = {
  admin: new mongoose.Types.ObjectId(),
  alice: new mongoose.Types.ObjectId(),
  bob: new mongoose.Types.ObjectId(),
  aliceProject: new mongoose.Types.ObjectId(),
  bobProject: new mongoose.Types.ObjectId(),
  bobTestCase: new mongoose.Types.ObjectId(),
  aliceTestCase: new mongoose.Types.ObjectId(),
};

async function getFreePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

async function tokenFor(oid: string, key: CryptoKey = signingKey) {
  return await new SignJWT({ oid })
    .setProtectedHeader({ alg: "RS256", kid: "test" })
    .setIssuer(issuer)
    .setAudience(CLIENT_ID)
    .setIssuedAt()
    .setExpirationTime("10m")
    .sign(key);
}

async function api(
  path: string,
  options: { as?: string; token?: string; body?: unknown } = {},
) {
  const token =
    options.token ?? (options.as ? await tokenFor(options.as) : undefined);
  const res = await fetch(path, {
    method: options.body === undefined ? "GET" : "POST",
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const text = await res.text();
  let data: Doc[] | Doc | string;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  return { status: res.status, data: data as Doc[] };
}

beforeAll(async () => {
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  signingKey = privateKey;
  const jwks = {
    keys: [{ ...(await exportJWK(publicKey)), kid: "test", alg: "RS256" }],
  };
  jwksServer = createServer((_req, res) => {
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify(jwks));
  });
  await new Promise<void>((resolve) =>
    jwksServer.listen(0, "127.0.0.1", resolve),
  );
  const jwksBase = `http://127.0.0.1:${(jwksServer.address() as AddressInfo).port}`;
  issuer = `${jwksBase}/issuer`;

  const mongoPort = await getFreePort();
  dbPath = mkdtempSync(join(tmpdir(), "benchkit-test-db-"));
  mongod = spawn(
    process.env.MONGOD_BIN || "mongod",
    [
      "--dbpath",
      dbPath,
      "--port",
      String(mongoPort),
      "--bind_ip",
      "127.0.0.1",
      "--quiet",
      "--logpath",
      join(dbPath, "mongod.log"),
    ],
    { stdio: "ignore" },
  );
  const mongoUri = `mongodb://127.0.0.1:${mongoPort}/benchkit-test`;

  Object.assign(process.env, {
    MONGODB_URI: mongoUri,
    NUXT_MONGOOSE_URI: mongoUri,
    AZURE_TENANT_ID: "test-tenant",
    AZURE_CLIENT_ID: CLIENT_ID,
    AZURE_AUTH_ISSUER: issuer,
    AZURE_AUTH_JWKS_URI: `${jwksBase}/jwks`,
  });

  for (let attempt = 0; ; attempt++) {
    try {
      await mongoose.connect(mongoUri, { serverSelectionTimeoutMS: 500 });
      break;
    } catch (error) {
      if (attempt > 40) throw error;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }

  await User.create([
    {
      _id: ids.admin,
      name: "Admin",
      email: "admin@example.test",
      role: "admin",
      azureId: "oid-admin",
    },
    {
      _id: ids.alice,
      name: "Alice",
      email: "alice@example.test",
      role: "user",
      azureId: "oid-alice",
    },
    {
      _id: ids.bob,
      name: "Bob",
      email: "bob@example.test",
      role: "user",
      azureId: "oid-bob",
    },
  ]);
  await Project.create([
    {
      _id: ids.aliceProject,
      name: "Alice project",
      owner: ids.alice,
      members: [ids.bob],
    },
    { _id: ids.bobProject, name: "Bob project", owner: ids.bob, members: [] },
  ]);
  await TestCase.create({
    _id: ids.bobTestCase,
    inputs: [{ type: "txt", file: "bob.txt", filename: "bob.txt" }],
    original: { answer: "secret" },
    assigned: [{ user: ids.bob, project: ids.bobProject }],
    validated: [],
  });
});

await setup({
  rootDir: fileURLToPath(new URL("..", import.meta.url)),
  server: true,
  browser: false,
});

afterAll(async () => {
  await mongoose.disconnect();
  mongod?.kill();
  await new Promise((resolve) => jwksServer?.close(resolve));
  rmSync(dbPath, { recursive: true, force: true });
});

describe("unauthenticated callers", () => {
  it.each([
    ["GET", "/api/users", undefined],
    ["GET", "/api/projects", undefined],
    ["GET", "/api/test-cases", undefined],
    ["GET", "/api/me", undefined],
    [
      "POST",
      "/api/users",
      { name: "x", email: "x@example.test", role: "admin" },
    ],
    ["POST", `/api/users/${ids.bob}`, { _method: "DELETE" }],
    ["POST", `/api/projects/${ids.bobProject}`, { _method: "DELETE" }],
    ["POST", `/api/test-cases/${ids.bobTestCase}`, { _method: "GET" }],
    ["POST", `/api/test-cases/${ids.bobTestCase}/validate`, { data: {} }],
    ["POST", "/api/seed", {}],
    ["GET", "/API/users", undefined],
    ["GET", "//api/users", undefined],
  ])("%s %s returns 401", async (_method, path, body) => {
    const res = await api(path, { body });
    expect(res.status).toBe(401);
  });

  it("rejects tokens not signed by the identity provider", async () => {
    const { privateKey } = await generateKeyPair("RS256");
    const res = await api("/api/users", {
      token: await tokenFor("oid-admin", privateKey),
    });
    expect(res.status).toBe(401);
  });

  it("rejects tokens for identities without a BenchKit user", async () => {
    expect((await api("/api/users", { as: "oid-unknown" })).status).toBe(401);
  });

  it("leaves the data in place", async () => {
    expect(await User.countDocuments()).toBe(3);
    expect(await Project.countDocuments()).toBe(2);
    expect(await TestCase.countDocuments()).toBe(1);
  });
});

describe("non-admin users", () => {
  it("cannot create users", async () => {
    const res = await api("/api/users", {
      as: "oid-alice",
      body: { name: "Mallory", email: "mallory@example.test", role: "admin" },
    });
    expect(res.status).toBe(403);
    expect(await User.exists({ email: "mallory@example.test" })).toBeNull();
  });

  it("cannot delete users, even themselves", async () => {
    const res = await api(`/api/users/${ids.alice}`, {
      as: "oid-alice",
      body: { _method: "DELETE" },
    });
    expect(res.status).toBe(403);
    expect(await User.exists({ _id: ids.alice })).not.toBeNull();
  });

  it("cannot run the seed / wipe endpoint", async () => {
    const res = await api("/api/seed", { as: "oid-alice", body: {} });
    expect(res.status).toBe(403);
    expect(await User.countDocuments()).toBe(3);
    expect(await TestCase.exists({ _id: ids.bobTestCase })).not.toBeNull();
  });

  it("do not see emails or Azure IDs in the user list", async () => {
    const res = await api("/api/users", { as: "oid-alice" });
    expect(res.status).toBe(200);
    expect(res.data).toHaveLength(3);
    for (const user of res.data) {
      expect(user).not.toHaveProperty("email");
      expect(user).not.toHaveProperty("azureId");
    }
  });

  it("cannot open the /manage admin console", async () => {
    const res = await fetch("/manage", {
      headers: { authorization: `Bearer ${await tokenFor("oid-alice")}` },
    });
    expect(res.status).toBe(403);
    expect((await fetch("/manage")).status).toBe(403);
  });
});

describe("cross-user access", () => {
  it("a user cannot read or change another user's record", async () => {
    expect(
      (await api(`/api/users/${ids.bob}`, { as: "oid-alice", body: {} }))
        .status,
    ).toBe(403);

    const res = await api(`/api/users/${ids.bob}`, {
      as: "oid-alice",
      body: { _method: "PATCH", name: "pwned", azureId: "oid-alice" },
    });
    expect(res.status).toBe(403);
    const bob = await User.findById(ids.bob);
    expect(bob?.name).toBe("Bob");
    expect(bob?.azureId).toBe("oid-bob");
  });

  it("a user cannot promote themselves to admin", async () => {
    const res = await api(`/api/users/${ids.alice}`, {
      as: "oid-alice",
      body: {
        _method: "PATCH",
        name: "Alice A.",
        role: "admin",
        azureId: "oid-admin",
      },
    });
    expect(res.status).toBe(403);
    const renamed = await api(`/api/users/${ids.alice}`, {
      as: "oid-alice",
      body: { _method: "PATCH", name: "Alice A.", role: "user" },
    });
    expect(renamed.status).toBe(200);
    const alice = await User.findById(ids.alice);
    expect(alice?.name).toBe("Alice A.");
    expect(alice?.role).toBe("user");
    expect(alice?.azureId).toBe("oid-alice");
  });

  it("a user cannot see or change projects they are not part of", async () => {
    const list = await api("/api/projects", { as: "oid-alice" });
    expect(list.data.map((p) => p._id)).toEqual([String(ids.aliceProject)]);

    for (const body of [
      {},
      { _method: "PATCH", name: "pwned" },
      { _method: "DELETE" },
    ]) {
      expect(
        (
          await api(`/api/projects/${ids.bobProject}`, {
            as: "oid-alice",
            body,
          })
        ).status,
      ).toBe(404);
    }
    expect((await Project.findById(ids.bobProject))?.name).toBe("Bob project");
  });

  it("a project member can read but not modify the project", async () => {
    expect(
      (
        await api(`/api/projects/${ids.aliceProject}`, {
          as: "oid-bob",
          body: {},
        })
      ).status,
    ).toBe(200);
    const res = await api(`/api/projects/${ids.aliceProject}`, {
      as: "oid-bob",
      body: { _method: "PATCH", owner: String(ids.bob) },
    });
    expect(res.status).toBe(403);
    expect(String((await Project.findById(ids.aliceProject))?.owner)).toBe(
      String(ids.alice),
    );
  });

  it("a user cannot create projects owned by someone else", async () => {
    const res = await api("/api/projects", {
      as: "oid-alice",
      body: { name: "Spoofed", owner: String(ids.bob) },
    });
    expect(res.status).toBe(200);
    expect(String((await Project.findOne({ name: "Spoofed" }))?.owner)).toBe(
      String(ids.alice),
    );
  });

  it("test cases are scoped to the caller's assignments and projects", async () => {
    const list = await api("/api/test-cases", { as: "oid-alice" });
    expect(list.status).toBe(200);
    expect(list.data).toEqual([]);

    const filtered = await api(`/api/test-cases?project=${ids.bobProject}`, {
      as: "oid-alice",
    });
    expect(filtered.data).toEqual([]);

    for (const body of [
      {},
      { _method: "PATCH", original: { answer: "pwned" } },
      { _method: "DELETE" },
    ]) {
      expect(
        (
          await api(`/api/test-cases/${ids.bobTestCase}`, {
            as: "oid-alice",
            body,
          })
        ).status,
      ).toBe(404);
    }
    expect(
      (
        await api(`/api/test-cases/${ids.bobTestCase}/validate`, {
          as: "oid-alice",
          body: { data: {} },
        })
      ).status,
    ).toBe(404);

    const testCase = await TestCase.findById(ids.bobTestCase);
    expect(testCase?.original).toEqual({ answer: "secret" });
    expect(testCase?.validated).toHaveLength(0);
  });

  it("a project member cannot move a test case out of the owner's project", async () => {
    await TestCase.create({
      _id: ids.aliceTestCase,
      inputs: [{ type: "txt", file: "alice.txt", filename: "alice.txt" }],
      original: { answer: "alice" },
      assigned: [{ project: ids.aliceProject }],
      validated: [],
    });
    await Project.updateOne(
      { _id: ids.bobProject },
      { $addToSet: { members: ids.bob } },
    );

    const res = await api(`/api/test-cases/${ids.aliceTestCase}`, {
      as: "oid-bob",
      body: {
        _method: "PATCH",
        assigned: [{ project: String(ids.bobProject) }],
      },
    });
    expect(res.status).toBe(403);
    const deleted = await api(`/api/test-cases/${ids.aliceTestCase}`, {
      as: "oid-bob",
      body: { _method: "DELETE" },
    });
    expect(deleted.status).toBe(403);
    const testCase = await TestCase.findById(ids.aliceTestCase);
    expect(String(testCase?.assigned[0]?.project)).toBe(
      String(ids.aliceProject),
    );
    await TestCase.deleteOne({ _id: ids.aliceTestCase });
  });

  it("non-admins do not see other users' emails through projects", async () => {
    const res = await api(`/api/projects/${ids.aliceProject}`, {
      as: "oid-bob",
      body: {},
    });
    expect(res.status).toBe(200);
    expect(JSON.stringify(res.data)).not.toContain("@example.test");
  });

  it("repeated filters are accepted", async () => {
    const res = await api(
      `/api/test-cases?project=${ids.aliceProject}&project=${ids.bobProject}`,
      { as: "oid-bob" },
    );
    expect(res.status).toBe(200);
  });

  it("readers and partial owners cannot change or delete a shared test case", async () => {
    await TestCase.create({
      _id: ids.aliceTestCase,
      inputs: [{ type: "txt", file: "shared.txt", filename: "shared.txt" }],
      original: { answer: "shared" },
      assigned: [{ project: ids.aliceProject }, { project: ids.bobProject }],
      validated: [],
    });
    for (const body of [
      { _method: "PATCH", original: { answer: "pwned" } },
      { _method: "DELETE" },
    ]) {
      const res = await api(`/api/test-cases/${ids.aliceTestCase}`, {
        as: "oid-bob",
        body,
      });
      expect(res.status).toBe(403);
    }
    const testCase = await TestCase.findById(ids.aliceTestCase);
    expect(testCase?.original).toEqual({ answer: "shared" });
    await TestCase.deleteOne({ _id: ids.aliceTestCase });
  });

  it("owners of every remaining project can still change a case after a project is deleted", async () => {
    const deletedProject = new mongoose.Types.ObjectId();
    await TestCase.create({
      _id: ids.aliceTestCase,
      inputs: [{ type: "txt", file: "orphan.txt", filename: "orphan.txt" }],
      original: { answer: "old" },
      assigned: [{ project: ids.bobProject }, { project: deletedProject }],
      validated: [],
    });
    const res = await api(`/api/test-cases/${ids.aliceTestCase}`, {
      as: "oid-bob",
      body: { _method: "PATCH", original: { answer: "new" } },
    });
    expect(res.status).toBe(200);
    await TestCase.deleteOne({ _id: ids.aliceTestCase });
  });

  it("a user cannot plant test cases in another user's project", async () => {
    const res = await api("/api/test-cases", {
      as: "oid-alice",
      body: {
        inputs: [],
        original: {},
        assigned: [{ project: String(ids.bobProject) }],
      },
    });
    expect(res.status).toBe(403);
    expect(await TestCase.countDocuments()).toBe(1);
  });

  it("validations are attributed to the signed-in user, not the request body", async () => {
    const res = await api(`/api/test-cases/${ids.bobTestCase}/validate`, {
      as: "oid-bob",
      body: { user: String(ids.admin), data: { answer: "ok" } },
    });
    expect(res.status).toBe(200);
    const testCase = await TestCase.findById(ids.bobTestCase);
    expect(String(testCase?.validated[0]?.user)).toBe(String(ids.bob));
  });
});

describe("admins", () => {
  it("see full user records and can administer other users", async () => {
    const list = await api("/api/users", { as: "oid-admin" });
    expect(list.data.find((u) => u._id === String(ids.bob))).toMatchObject({
      email: "bob@example.test",
      azureId: "oid-bob",
    });

    const res = await api(`/api/users/${ids.bob}`, {
      as: "oid-admin",
      body: { _method: "PATCH", role: "reviewer" },
    });
    expect(res.status).toBe(200);
    expect((await User.findById(ids.bob))?.role).toBe("reviewer");
  });

  it("cannot demote, unlink or delete themselves", async () => {
    for (const change of [{ role: "user" }, { azureId: "" }]) {
      const res = await api(`/api/users/${ids.admin}`, {
        as: "oid-admin",
        body: { _method: "PATCH", ...change },
      });
      expect(res.status).toBe(403);
    }
    const renamed = await api(`/api/users/${ids.admin}`, {
      as: "oid-admin",
      body: {
        _method: "PATCH",
        name: "Admin",
        role: "admin",
        azureId: "oid-admin",
      },
    });
    expect(renamed.status).toBe(200);
    for (const id of [String(ids.admin), String(ids.admin).toUpperCase()]) {
      const deleted = await api(`/api/users/${id}`, {
        as: "oid-admin",
        body: { _method: "DELETE" },
      });
      expect(deleted.status).not.toBe(200);
    }
    const admin = await User.findById(ids.admin);
    expect(admin?.role).toBe("admin");
    expect(admin?.azureId).toBe("oid-admin");
  });

  it("can open /manage", async () => {
    const res = await fetch("/manage", {
      headers: { authorization: `Bearer ${await tokenFor("oid-admin")}` },
    });
    expect(res.status).toBe(200);
  });

  it("can see every project and test case", async () => {
    expect(
      (await api("/api/projects", { as: "oid-admin" })).data.length,
    ).toBeGreaterThanOrEqual(2);
    expect(
      (await api("/api/test-cases", { as: "oid-admin" })).data,
    ).toHaveLength(1);
  });

  it("cross-origin state changes are rejected even with a valid session", async () => {
    const res = await fetch("/api/users", {
      method: "POST",
      headers: {
        authorization: `Bearer ${await tokenFor("oid-admin")}`,
        origin: "https://evil.example",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        name: "x",
        email: "csrf@example.test",
        role: "admin",
      }),
    });
    expect(res.status).toBe(403);
    expect(await User.exists({ email: "csrf@example.test" })).toBeNull();
  });

  it("same-host requests from another scheme are rejected", async () => {
    const res = await fetch("/api/users", {
      method: "POST",
      headers: {
        authorization: `Bearer ${await tokenFor("oid-admin")}`,
        origin: `https://${new URL(url("/")).host}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ name: "x", email: "scheme@example.test" }),
    });
    expect(res.status).toBe(403);
    expect(await User.exists({ email: "scheme@example.test" })).toBeNull();
  });
});
