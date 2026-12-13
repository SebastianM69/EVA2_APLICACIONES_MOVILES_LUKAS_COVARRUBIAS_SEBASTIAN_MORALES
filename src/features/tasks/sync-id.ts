export function esSyncIdValido(value: string): boolean {
  return /^[0-9a-f]{32}$/.test(value);
}
