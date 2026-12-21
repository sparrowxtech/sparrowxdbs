export function buildGithubAuthCloneUrl(repoUrl: string, token: string): string {
  if (!repoUrl.startsWith("https://github.com/")) {
    return repoUrl;
  }
  return repoUrl.replace(
    "https://github.com/",
    `https://x-access-token:${encodeURIComponent(token)}@github.com/`,
  );
}

export function isGitAuthFailure(output: string): boolean {
  const lower = output.toLowerCase();
  return (
    lower.includes("invalid username or token") ||
    lower.includes("authentication failed") ||
    lower.includes("password authentication is not supported") ||
    lower.includes("could not read username") ||
    lower.includes("terminal prompts disabled") ||
    lower.includes("401")
  );
}

export function isGitBranchNotFound(output: string): boolean {
  return /remote branch .* not found|not found in upstream|couldn't find remote ref/i.test(output);
}
