export function validSessionName(name: unknown): name is string {
  return typeof name === "string" && /^[a-zA-Z0-9_-]{1,32}$/.test(name);
}
