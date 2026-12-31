import { afterEach, describe, expect, it, vi } from "vitest";
import { addDiscordUserToGuild } from "@/services/game/server/free-hosting.server";
import {
  MASTER_SSO_COOKIE_NAME,
  createMasterSsoToken,
} from "@/services/auth/server/master-sso.server";
import { Route as DiscordLoginRoute } from "@/routes/api/auth/discord/login";

type HandlerFn = (ctx: { request: Request }) => Promise<Response>;

function getHandler(route: unknown, method: "GET" | "POST"): HandlerFn {
  const r = route as { options?: { server?: { handlers?: Record<string, HandlerFn> } } };
  const fn = r.options?.server?.handlers?.[method];
  if (!fn) throw new Error(`Missing ${method} handler`);
  return fn;
}

describe("Discord OAuth guilds.join Auto-Join Flow", () => {
  const origEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...origEnv };
    vi.restoreAllMocks();
  });

  it("redirects /api/auth/discord/login with identify guilds guilds.join scope and canonical callback", async () => {
    process.env.DISCORD_CLIENT_ID = "1180340691608547430";
    process.env.DISCORD_CLIENT_SECRET = "test-discord-secret";
    delete process.env.DISCORD_REDIRECT_URI;
    delete process.env.DISCORD_CALLBACK_URL;

    const ssoToken = await createMasterSsoToken({
      id: "USR-DISC-1",
      email: "player@sparrowx.net",
      fullName: "Sparrow Player",
      role: "client",
      tenantId: "TNT-1",
    });

    const req = new Request("https://sparrowx.net/api/auth/discord/login?next=/free-hosting", {
      headers: {
        host: "sparrowx.net",
        "x-forwarded-proto": "https",
        cookie: `${MASTER_SSO_COOKIE_NAME}=${encodeURIComponent(ssoToken)}`,
      },
    });

    const res = await getHandler(DiscordLoginRoute, "GET")({ request: req });
    expect(res.status).toBe(302);
    const loc = new URL(res.headers.get("location") || "");
    expect(loc.origin).toBe("https://discord.com");
    expect(loc.pathname).toBe("/oauth2/authorize");
    expect(loc.searchParams.get("client_id")).toBe("1180340691608547430");
    expect(loc.searchParams.get("redirect_uri")).toBe(
      "https://sparrowx.net/api/auth/discord/callback",
    );
    expect(loc.searchParams.get("scope")).toBe("identify guilds guilds.join");
  });

  it("addDiscordUserToGuild joins a user via Discord PUT /guilds/{id}/members/{uid} and handles 201, 204, 403, and missing bot token", async () => {
    delete process.env.DISCORD_BOT_TOKEN;
    const skipped = await addDiscordUserToGuild("123456789012345678", "oauth_tok", "987654321098765432");
    expect(skipped).toEqual({ attempted: false, joined: false });

    process.env.DISCORD_BOT_TOKEN = "bot-secret-token";

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 201 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(new Response(null, { status: 403 }));
    vi.stubGlobal("fetch", fetchMock);

    const r201 = await addDiscordUserToGuild("123456789012345678", "oauth_tok_1", "987654321098765432");
    expect(r201).toEqual({ attempted: true, joined: true, alreadyMember: false, status: 201 });
    expect(fetchMock).toHaveBeenCalledWith(
      "https://discord.com/api/v10/guilds/987654321098765432/members/123456789012345678",
      expect.objectContaining({
        method: "PUT",
        headers: {
          Authorization: "Bot bot-secret-token",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ access_token: "oauth_tok_1" }),
      }),
    );

    const r204 = await addDiscordUserToGuild("123456789012345678", "oauth_tok_2", "987654321098765432");
    expect(r204).toEqual({ attempted: true, joined: true, alreadyMember: true, status: 204 });

    const r403 = await addDiscordUserToGuild("123456789012345678", "oauth_tok_3", "987654321098765432");
    expect(r403).toEqual({ attempted: true, joined: false, status: 403 });
  });
});
