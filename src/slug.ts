/**
 * Turn a ticket headline into a git-branch-safe slug.
 *
 * Handles Vietnamese diacritics (and other Latin marks) by NFD-decomposing and
 * stripping combining marks, then lowercases, keeps [a-z0-9], collapses the rest
 * into single hyphens, and trims to a reasonable length.
 */
export function slugify(input: string, maxLength = 50): string {
  const ascii = input
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "") // strip combining diacritical marks
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D");

  const slug = ascii
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-") // non-alphanumeric → hyphen
    .replace(/^-+|-+$/g, "") // trim leading/trailing hyphens
    .slice(0, maxLength)
    .replace(/-+$/g, ""); // re-trim after slice

  return slug || "task";
}

/**
 * Build a branch name from a type, ticket id and slug: `type/<id>-<slug>`.
 */
export function branchName(type: string, ticketId: string | number, slug: string): string {
  const safeType = slugify(type, 20) || "feat";
  return `${safeType}/${ticketId}-${slug}`;
}
