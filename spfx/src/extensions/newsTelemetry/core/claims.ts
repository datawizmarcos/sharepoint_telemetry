/** UPN a partir do login de claims "i:0#.f|membership|fulano@empresa.com". */
export function upnFromClaims(name: string | undefined): string | undefined {
  if (!name) return undefined;
  const parts = name.split('|');
  const last = parts[parts.length - 1];
  return /@/.test(last) ? last.toLowerCase() : undefined;
}
