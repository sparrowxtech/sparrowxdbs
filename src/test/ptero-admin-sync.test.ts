import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BOOTSTRAP_PRIMARY_ADMIN_EMAIL } from "@/services/auth/server/master-sso.server";
import * as ptero from "@/services/game/server/ptero.server";
import {
  syncPteroAccountOnSignIn,
  syncPteroAdminRoleForEmail,
} from "@/services/game/server/portal.server";

type MockUser = {
  id: number;
  email: string;
  username: string;
  first_name: string;
  last_name: string;
  language: string;
  root_admin: boolean;
};

function makeJsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("Pterodactyl root_admin sync", () => {
  const savedEnv: Record<string, string | undefined> = {};
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    for (const key of [
      "PTERO_URL",
      "PTERO_APPLICATION_API_KEY",
      "SPARROWX_GAME_ADMIN_EMAILS",
      "SUPABASE_URL",
      "DATABASE_URL",
      "POSTGREST_URL",
      "POSTGREST_INTERNAL_URL",
      "SPARROWX_DB_REST_URL",
      "POSTGRES_HOST",
      "PGHOST",
      "POSTGRES_PASSWORD",
      "PGPASSWORD",
    ]) {
      savedEnv[key] = process.env[key];
    }

    process.env.PTERO_URL = "https://game.panel.sparrowx.net";
    process.env.PTERO_APPLICATION_API_KEY = "ptla_test_key_1234567890";
    process.env.SPARROWX_GAME_ADMIN_EMAILS = "ops-admin@sparrowx.net";
    delete process.env.SUPABASE_URL;
    delete process.env.DATABASE_URL;
    delete process.env.POSTGREST_URL;
    delete process.env.POSTGREST_INTERNAL_URL;
    delete process.env.SPARROWX_DB_REST_URL;
    delete process.env.POSTGRES_HOST;
    delete process.env.PGHOST;
    delete process.env.POSTGRES_PASSWORD;
    delete process.env.PGPASSWORD;

    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    for (const [key, val] of Object.entries(savedEnv)) {
      if (val === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = val;
      }
    }
  });

  it("createUser sends root_admin: true for admins and root_admin: false for regular users", async () => {
    fetchMock.mockImplementationOnce(async (_url, init) => {
      const payload = JSON.parse(String(init?.body ?? "{}"));
      expect(payload.root_admin).toBe(true);
      return makeJsonResponse({
        attributes: {
          id: 101,
          email: payload.email,
          username: payload.username,
          first_name: payload.first_name,
          last_name: payload.last_name,
          language: "en",
          root_admin: true,
        },
      });
    });

    const adminUser = await ptero.createUser({
      email: "admin-new@sparrowx.net",
      username: "adminnew",
      firstName: "Admin New",
      password: "Str0ng!Password#123",
      rootAdmin: true,
    });
    expect(adminUser.root_admin).toBe(true);

    fetchMock.mockImplementationOnce(async (_url, init) => {
      const payload = JSON.parse(String(init?.body ?? "{}"));
      expect(payload.root_admin).toBe(false);
      return makeJsonResponse({
        attributes: {
          id: 102,
          email: payload.email,
          username: payload.username,
          first_name: payload.first_name,
          last_name: payload.last_name,
          language: "en",
          root_admin: false,
        },
      });
    });

    const regularUser = await ptero.createUser({
      email: "player@example.com",
      username: "playerone",
      firstName: "Player One",
      password: "Str0ng!Password#456",
    });
    expect(regularUser.root_admin).toBe(false);
  });

  it("createUser promotes existing user to root_admin: true on 422 email-already-exists fallback", async () => {
    const existing: MockUser = {
      id: 77,
      email: "existing-admin@sparrowx.net",
      username: "existingadmin",
      first_name: "Existing",
      last_name: "Client",
      language: "en",
      root_admin: false,
    };

    const calls: Array<{ method: string; url: string; body?: unknown }> = [];
    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ method, url, body });

      if (method === "POST" && url.endsWith("/api/application/users")) {
        return makeJsonResponse(
          { errors: [{ detail: "The email has already been taken." }] },
          422,
        );
      }
      if (method === "GET" && url.includes("filter[email]=existing-admin%40sparrowx.net")) {
        return makeJsonResponse({ data: [{ attributes: existing }] });
      }
      if (method === "PATCH" && url.endsWith("/api/application/users/77")) {
        return makeJsonResponse({ attributes: { ...existing, root_admin: Boolean((body as { root_admin?: boolean })?.root_admin) } });
      }
      return makeJsonResponse({ error: "unexpected call" }, 500);
    });

    const result = await ptero.createUser({
      email: existing.email,
      username: existing.username,
      firstName: existing.first_name,
      password: "Str0ng!Password#789",
      rootAdmin: true,
    });

    expect(result.root_admin).toBe(true);
    const patchCall = calls.find((c) => c.method === "PATCH" && c.url.endsWith("/users/77"));
    expect(patchCall).toBeDefined();
    expect(patchCall?.body).toMatchObject({
      email: existing.email,
      username: existing.username,
      first_name: "Existing",
      last_name: "Client",
      language: "en",
      root_admin: true,
    });
  });

  it("setUserRootAdmin patches required fields and skips PATCH when root_admin already matches", async () => {
    const user: MockUser = {
      id: 55,
      email: "member@sparrowx.net",
      username: "member55",
      first_name: "Member",
      last_name: "Sparrow",
      language: "en",
      root_admin: false,
    };

    // Already matching -> no network call
    const unchanged = await ptero.setUserRootAdmin(55, false, user);
    expect(unchanged.root_admin).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();

    // Flip false -> true
    fetchMock.mockImplementationOnce(async (input, init) => {
      expect(String(input)).toContain("/api/application/users/55");
      expect(init?.method).toBe("PATCH");
      const body = JSON.parse(String(init?.body ?? "{}"));
      expect(body).toEqual({
        email: "member@sparrowx.net",
        username: "member55",
        first_name: "Member",
        last_name: "Sparrow",
        language: "en",
        root_admin: true,
      });
      return makeJsonResponse({ attributes: { ...user, root_admin: true } });
    });

    const promoted = await ptero.setUserRootAdmin(55, true, user);
    expect(promoted.root_admin).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Flip true -> false (without existingUser -> GET then PATCH)
    fetchMock.mockImplementationOnce(async (input, init) => {
      expect(String(input)).toContain("/api/application/users/55");
      expect(init?.method ?? "GET").toBe("GET");
      return makeJsonResponse({ attributes: { ...user, root_admin: true } });
    });
    fetchMock.mockImplementationOnce(async (input, init) => {
      expect(String(input)).toContain("/api/application/users/55");
      expect(init?.method).toBe("PATCH");
      const body = JSON.parse(String(init?.body ?? "{}"));
      expect(body.root_admin).toBe(false);
      return makeJsonResponse({ attributes: { ...user, root_admin: false } });
    });

    const demoted = await ptero.setUserRootAdmin(55, false);
    expect(demoted.root_admin).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("syncPteroAdminRoleForEmail promotes admins, demotes revoked users, and protects bootstrap admin", async () => {
    const usersByEmail = new Map<string, MockUser>([
      [
        BOOTSTRAP_PRIMARY_ADMIN_EMAIL,
        {
          id: 1,
          email: BOOTSTRAP_PRIMARY_ADMIN_EMAIL,
          username: "owner",
          first_name: "Owner",
          last_name: "Client",
          language: "en",
          root_admin: false,
        },
      ],
      [
        "ops-admin@sparrowx.net",
        {
          id: 2,
          email: "ops-admin@sparrowx.net",
          username: "opsadmin",
          first_name: "Ops",
          last_name: "Client",
          language: "en",
          root_admin: false,
        },
      ],
      [
        "appointed@sparrowx.net",
        {
          id: 3,
          email: "appointed@sparrowx.net",
          username: "appointed",
          first_name: "Appointed",
          last_name: "Client",
          language: "en",
          root_admin: false,
        },
      ],
    ]);

    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();

      if (method === "GET" && url.includes("filter[email]=")) {
        const emailParam = decodeURIComponent(url.split("filter[email]=")[1] ?? "");
        const u = usersByEmail.get(emailParam);
        return makeJsonResponse({ data: u ? [{ attributes: u }] : [] });
      }
      if (method === "PATCH") {
        const id = Number(url.split("/").pop());
        const body = JSON.parse(String(init?.body ?? "{}"));
        const target = [...usersByEmail.values()].find((u) => u.id === id);
        if (!target) return makeJsonResponse({}, 404);
        target.root_admin = Boolean(body.root_admin);
        return makeJsonResponse({ attributes: { ...target } });
      }
      return makeJsonResponse({}, 500);
    });

    // Bootstrap primary admin promoted even if forceAdmin is false
    const bootstrapRes = await syncPteroAdminRoleForEmail(BOOTSTRAP_PRIMARY_ADMIN_EMAIL, {
      forceAdmin: false,
    });
    expect(bootstrapRes).toEqual({ synced: true, rootAdmin: true, pteroUserId: 1 });
    expect(usersByEmail.get(BOOTSTRAP_PRIMARY_ADMIN_EMAIL)?.root_admin).toBe(true);

    // Env-configured admin promoted automatically
    const envAdminRes = await syncPteroAdminRoleForEmail("ops-admin@sparrowx.net");
    expect(envAdminRes).toEqual({ synced: true, rootAdmin: true, pteroUserId: 2 });
    expect(usersByEmail.get("ops-admin@sparrowx.net")?.root_admin).toBe(true);

    // Dynamically appointed admin promoted with forceAdmin: true
    const promoteRes = await syncPteroAdminRoleForEmail("appointed@sparrowx.net", {
      forceAdmin: true,
    });
    expect(promoteRes).toEqual({ synced: true, rootAdmin: true, pteroUserId: 3 });
    expect(usersByEmail.get("appointed@sparrowx.net")?.root_admin).toBe(true);

    // Revoked non-bootstrap admin demoted with forceAdmin: false
    const demoteRes = await syncPteroAdminRoleForEmail("appointed@sparrowx.net", {
      forceAdmin: false,
    });
    expect(demoteRes).toEqual({ synced: true, rootAdmin: false, pteroUserId: 3 });
    expect(usersByEmail.get("appointed@sparrowx.net")?.root_admin).toBe(false);
  });

  it("syncPteroAccountOnSignIn provisions new admins as root_admin, regular users as non-admin, and promotes existing non-admin", async () => {
    const usersByEmail = new Map<string, MockUser>([
      [
        "ops-admin@sparrowx.net",
        {
          id: 9,
          email: "ops-admin@sparrowx.net",
          username: "opsadmin",
          first_name: "Ops",
          last_name: "Client",
          language: "en",
          root_admin: false,
        },
      ],
    ]);
    let nextId = 20;
    const createdPayloads: Array<{ email: string; root_admin: boolean }> = [];

    fetchMock.mockImplementation(async (input, init) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();

      if (method === "GET" && url.includes("filter[email]=")) {
        const emailParam = decodeURIComponent(url.split("filter[email]=")[1] ?? "");
        const u = usersByEmail.get(emailParam);
        return makeJsonResponse({ data: u ? [{ attributes: u }] : [] });
      }
      if (method === "POST" && url.endsWith("/api/application/users")) {
        const body = JSON.parse(String(init?.body ?? "{}"));
        const created: MockUser = {
          id: nextId++,
          email: body.email,
          username: body.username,
          first_name: body.first_name,
          last_name: body.last_name,
          language: "en",
          root_admin: Boolean(body.root_admin),
        };
        createdPayloads.push({ email: created.email, root_admin: created.root_admin });
        usersByEmail.set(created.email, created);
        return makeJsonResponse({ attributes: created });
      }
      if (method === "PATCH") {
        const id = Number(url.split("/").pop());
        const body = JSON.parse(String(init?.body ?? "{}"));
        const target = [...usersByEmail.values()].find((u) => u.id === id);
        if (!target) return makeJsonResponse({}, 404);
        target.root_admin = Boolean(body.root_admin);
        return makeJsonResponse({ attributes: { ...target } });
      }
      return makeJsonResponse({}, 500);
    });

    // 1. Existing non-admin who is a Client Area admin gets promoted on sign-in
    await syncPteroAccountOnSignIn({
      id: "sub-ops",
      email: "ops-admin@sparrowx.net",
      fullName: "Ops Admin",
      role: "admin",
      tenantId: null,
    });
    expect(usersByEmail.get("ops-admin@sparrowx.net")?.root_admin).toBe(true);

    // 2. New bootstrap admin user created with root_admin: true
    await syncPteroAccountOnSignIn({
      id: "sub-owner",
      email: BOOTSTRAP_PRIMARY_ADMIN_EMAIL,
      fullName: "Owner",
      role: "admin",
      tenantId: null,
    });
    expect(createdPayloads).toContainEqual({
      email: BOOTSTRAP_PRIMARY_ADMIN_EMAIL,
      root_admin: true,
    });

    // 3. New regular user created with root_admin: false
    await syncPteroAccountOnSignIn({
      id: "sub-client",
      email: "regular-gamer@example.com",
      fullName: "Gamer",
      role: "client",
      tenantId: null,
    });
    expect(createdPayloads).toContainEqual({
      email: "regular-gamer@example.com",
      root_admin: false,
    });
  });
});
