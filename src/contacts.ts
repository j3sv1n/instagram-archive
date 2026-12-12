export const relations = [
  "followers",
  "following",
  "close_friends",
  "blocked_accounts",
  "restricted_accounts",
  "pending_follow_requests",
  "recently_unfollowed_profiles",
];

// Only fixed category names are interpolated into SQL. Search text is always bound.
export const contactCategories = relations
  .map((name) => "'" + name + "'")
  .join(",");

export function handleNeedle(q: string, category = "", thread = "") {
  if (
    thread ||
    (category && !category.split(",").some((name) => relations.includes(name)))
  )
    return "";
  const needle = q
    .trim()
    .replace(/^@/, "")
    .replace(/[._\s]/g, "")
    .toLowerCase();
  return /^[a-z0-9]{1,30}$/.test(needle) ? needle : "";
}

export function handleMatch(author: "author" | "json_extract(j.value,'$[3]')") {
  return `instr(replace(replace(lower(${author}),'.',''),'_',''),?)>0`;
}
