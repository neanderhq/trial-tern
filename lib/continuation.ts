// The callback can carry scope, but authorization still happens in the app.
const scopeKeys = ["workspace", "project", "env", "experiment", "view", "run"];
export const invitationPattern = /^[A-Za-z0-9_-]{43}$(?![\s\S])/;

export function workspaceScope(params: URLSearchParams) {
  const scope = new URLSearchParams();
  for (const key of scopeKeys) {
    const value = params.get(key);
    if (value) scope.set(key, value);
  }
  return scope;
}

export function readContinuation(value: string, origin: string) {
  const next = URL.parse(value);
  return next?.origin === origin && next.pathname === "/" && !next.username && !next.password
    ? next.searchParams : null;
}

export function returnPath(params: URLSearchParams, entry?: string) {
  const query = workspaceScope(params);
  const invite = params.get("invite");
  if (invite && invitationPattern.test(invite)) query.set("invite", invite);
  if (entry) query.set("entry", entry);
  return query.size ? "/?" + query : "/";
}
