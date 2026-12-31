// Shared by externally supplied IDs and bookmarks; this cannot prove a link is public.
const credential =
  /(?:^|[^a-z0-9])(?:bearer|pass(?:word|wd)?|pwd|secret|(?:access|refresh|api)?token|session(?:id)?|sig(?:nature)?|key|api[-_]?key|webhooks?|oauth|auth|credentials?)(?:[^a-z0-9]|$)/i;
const opaque =
  /(?:^|[^a-z0-9])(?:gh[pousr]_|github_pat_|glpat-|gloas-|glrt-|sp_cap_|sk[-_]|xox[baprs]-|eyJ)|[a-z0-9]{28}/i;

export const publicText = (value: string) => !credential.test(value) && !opaque.test(value);
