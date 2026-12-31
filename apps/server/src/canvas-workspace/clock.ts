export function nowStamp(): string {
  return new Date().toISOString();
}

export function stamp(value: Date): string {
  return value.toISOString();
}

export function parseStamp(value: string): Date {
  return new Date(value);
}
