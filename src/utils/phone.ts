/**
 * Normalises Nigerian phone numbers so the same person is recognised however
 * the number is typed: "+234 803 123 4567", "2348031234567" and
 * "0803-123-4567" all become "08031234567". Other numbers are returned with
 * spaces and punctuation removed.
 */
export function normalizePhone(input: string | undefined | null): string {
  if (!input) return "";
  const trimmed = String(input).trim();
  const hasPlus = trimmed.startsWith("+");
  const digits = trimmed.replace(/\D/g, "");

  if (digits.startsWith("234") && digits.length === 13) {
    return `0${digits.slice(3)}`;
  }
  return hasPlus ? `+${digits}` : digits;
}
