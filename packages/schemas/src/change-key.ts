export function changeKey(value: unknown): string | null {
  if (typeof value !== "object" || value === null) return null;
  const { stamp, table, row, column } = value as Record<string, unknown>;
  const cell = [stamp, table, row, column];
  return cell.every((part) => typeof part === "string") ? JSON.stringify(cell) : null;
}
