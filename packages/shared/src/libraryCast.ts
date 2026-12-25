/** Role text split into single roles: one credit can also name several characters, as "Tony / Iron Man". */
const rolesOf = (role: string | null): string[] =>
  (role ?? "")
    .split(/\s+\/\s+/)
    .map((part) => part.trim())
    .filter(Boolean);

/**
 * LIB-CAST-03: the cast as people, for display: one entry per library person, at their first credit's place, with
 * every role once in credit order. People are told apart by `personId`, never by name (LIB-CAST-01). The library keeps
 * one row per role; the cast editor works on those rows.
 */
export const castPeople = <T extends { personId: string; role: string | null; profilePath: string | null }>(
  cast: ReadonlyArray<T>
): Array<Omit<T, "role"> & { roles: string[] }> => {
  const people = new Map<string, Omit<T, "role"> & { roles: string[] }>();
  for (const { role, ...member } of cast) {
    let person = people.get(member.personId);
    if (!person) {
      person = { ...member, roles: [] };
      people.set(member.personId, person);
    }
    person.profilePath ??= member.profilePath;
    for (const name of rolesOf(role)) {
      if (!person.roles.includes(name)) person.roles.push(name);
    }
  }
  return [...people.values()];
};
