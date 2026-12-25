/**
 * @req LIB-CAST-03
 * One entry per person with all their roles, told apart by library person and never by name.
 */
import { describe, expect, it } from "vitest";
import { castPeople } from "../src/libraryCast";

const credit = (id: string, personId: string, name: string, role: string | null, profilePath: string | null = null) => ({
  id,
  personId,
  name,
  role,
  profilePath,
});

const summary = (cast: Parameters<typeof castPeople>[0]) => {
  const people = castPeople(cast) as unknown as Array<{ id: string; roles: string[]; profilePath: string | null }>;
  console.info("[library-cast] people", JSON.stringify(people));
  return people.map(({ id, roles }) => [id, roles]);
};

describe("castPeople", () => {
  it("groups a person's credits at their first place, roles in credit order", () => {
    expect(
      summary([
        credit("c1", "p1", "Tom Hanks", "Conductor"),
        credit("c2", "p2", "Nona Gaye", "Hero Girl"),
        credit("c3", "p1", "Tom Hanks", "Santa Claus"),
        credit("c4", "p1", "Tom Hanks", "Hobo"),
      ])
    ).toEqual([
      ["c1", ["Conductor", "Santa Claus", "Hobo"]],
      ["c2", ["Hero Girl"]],
    ]);
  });

  it("keeps two people with the same name apart", () => {
    expect(summary([credit("c1", "p1", "Chris Evans", "Guard"), credit("c2", "p2", "Chris Evans", "Pilot")])).toEqual([
      ["c1", ["Guard"]],
      ["c2", ["Pilot"]],
    ]);
  });

  it("lists slash-joined characters one by one, each role once, and leaves out empty ones", () => {
    expect(
      summary([
        credit("c1", "p1", "A", null),
        credit("c2", "p1", "A", "Bruce Wayne / Batman"),
        credit("c3", "p1", "A", " Batman "),
        credit("c4", "p2", "B", "  "),
        credit("c5", "p3", "C", "AC/DC fan"),
      ])
    ).toEqual([
      ["c1", ["Bruce Wayne", "Batman"]],
      ["c4", []],
      ["c5", ["AC/DC fan"]],
    ]);
  });

  it("uses the photo of a later credit when the first has none, without changing the stored rows", () => {
    const rows = [credit("c1", "p1", "A", "X"), credit("c2", "p1", "A", "Y", "/a.jpg")];
    const before = JSON.stringify(rows);
    expect(castPeople(rows)[0]!.profilePath).toBe("/a.jpg");
    expect(JSON.stringify(rows)).toBe(before);
  });
});
