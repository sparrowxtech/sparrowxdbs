import { afterEach, describe, expect, it } from "vitest";
import { decryptSecret, encryptSecret } from "@/lib/server/deploy-crypto.server";
import {
  buildGithubAuthCloneUrl,
  isGitAuthFailure,
  isGitBranchNotFound,
} from "../../worker/git-auth-helpers";

const ORIGINAL_ENV = {
  SPARROWX_ENCRYPTION_KEY: process.env.SPARROWX_ENCRYPTION_KEY,
  ENCRYPTION_KEY: process.env.ENCRYPTION_KEY,
  SPARROWX_JWT_SECRET: process.env.SPARROWX_JWT_SECRET,
  SPARROWX_DEPLOY_ENCRYPTION_KEY: process.env.SPARROWX_DEPLOY_ENCRYPTION_KEY,
  SESSION_SECRET: process.env.SESSION_SECRET,
};

function restoreEnv() {
  for (const [k, v] of Object.entries(ORIGINAL_ENV)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
}

describe("GitHub clone auth helpers", () => {
  it("builds an x-access-token HTTPS clone URL for GitHub repositories", () => {
    const url = buildGithubAuthCloneUrl(
      "https://github.com/sparrowxtech/game-hsoting-landing",
      "ghu_test+token/123=",
    );
    expect(url).toBe(
      "https://x-access-token:ghu_test%2Btoken%2F123%3D@github.com/sparrowxtech/game-hsoting-landing",
    );
  });

  it("leaves non-GitHub URLs untouched", () => {
    const repo = "https://gitlab.com/example/app.git";
    expect(buildGithubAuthCloneUrl(repo, "ghu_secret")).toBe(repo);
  });

  it("detects exact GitHub invalid username/token clone errors", () => {
    const stderr = [
      "Cloning into '/tmp/spx-build-game-hsoting-landing-dep_b02be3b1bb26'...",
      "remote: Invalid username or token. Password authentication is not supported for Git operations.",
      "fatal: Authentication failed for 'https://github.com/sparrowxtech/game-hsoting-landing/'",
    ].join("\n");
    expect(isGitAuthFailure(stderr)).toBe(true);
  });

  it("detects other common git auth failures", () => {
    expect(isGitAuthFailure("fatal: could not read Username for 'https://github.com'")).toBe(true);
    expect(isGitAuthFailure("fatal: terminal prompts disabled")).toBe(true);
    expect(isGitAuthFailure("The requested URL returned error: 401")).toBe(true);
  });

  it("does not misclassify non-auth git failures", () => {
    expect(isGitAuthFailure("fatal: Remote branch foo not found in upstream origin")).toBe(false);
    expect(isGitAuthFailure("fatal: repository 'https://github.com/org/missing' not found")).toBe(
      false,
    );
    expect(isGitAuthFailure("fatal: unable to access: Could not resolve host: github.com")).toBe(
      false,
    );
  });

  it("detects missing remote branch errors for default-branch auto-fallback", () => {
    expect(isGitBranchNotFound("fatal: Remote branch main not found in upstream origin")).toBe(
      true,
    );
    expect(isGitBranchNotFound("fatal: couldn't find remote ref main")).toBe(true);
    expect(isGitBranchNotFound("fatal: Authentication failed")).toBe(false);
  });
});

describe("deploy-crypto multi-key decryption fallback", () => {
  afterEach(() => {
    restoreEnv();
  });

  it("decrypts secrets encrypted with SPARROWX_JWT_SECRET when SPARROWX_DEPLOY_ENCRYPTION_KEY is also set", () => {
    delete process.env.SPARROWX_ENCRYPTION_KEY;
    delete process.env.ENCRYPTION_KEY;
    delete process.env.SPARROWX_DEPLOY_ENCRYPTION_KEY;
    delete process.env.SESSION_SECRET;
    process.env.SPARROWX_JWT_SECRET = "jwt-secret-primary-test-key";

    const enc = encryptSecret("ghu_from_jwt_key");

    process.env.SPARROWX_DEPLOY_ENCRYPTION_KEY = "deploy-secret-secondary-key";
    expect(decryptSecret(enc)).toBe("ghu_from_jwt_key");
  });

  it("decrypts secrets encrypted with SPARROWX_DEPLOY_ENCRYPTION_KEY when SPARROWX_JWT_SECRET takes primary precedence", () => {
    delete process.env.SPARROWX_ENCRYPTION_KEY;
    delete process.env.ENCRYPTION_KEY;
    delete process.env.SPARROWX_JWT_SECRET;
    delete process.env.SESSION_SECRET;
    process.env.SPARROWX_DEPLOY_ENCRYPTION_KEY = "deploy-secret-only-key";

    const enc = encryptSecret("ghu_from_deploy_key");

    process.env.SPARROWX_JWT_SECRET = "different-jwt-secret-primary";
    expect(decryptSecret(enc)).toBe("ghu_from_deploy_key");
  });

  it("decrypts secrets encrypted with SESSION_SECRET fallback", () => {
    delete process.env.SPARROWX_ENCRYPTION_KEY;
    delete process.env.ENCRYPTION_KEY;
    delete process.env.SPARROWX_JWT_SECRET;
    delete process.env.SPARROWX_DEPLOY_ENCRYPTION_KEY;
    process.env.SESSION_SECRET = "session-secret-fallback-key";

    const enc = encryptSecret("ghu_from_session_key");

    process.env.SPARROWX_JWT_SECRET = "different-jwt-secret";
    process.env.SPARROWX_DEPLOY_ENCRYPTION_KEY = "different-deploy-secret";
    expect(decryptSecret(enc)).toBe("ghu_from_session_key");
  });
});
