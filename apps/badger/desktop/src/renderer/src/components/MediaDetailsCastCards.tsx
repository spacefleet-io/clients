import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { castPeople } from "@space/shared/libraryCast";
import type { MediaCastMember } from "@space/shared/libraryTypes";
import { MediaDetailCast } from "@space/ui/badger/media-detail";
import MediaImage from "@/components/MediaImage";

/** The cast of a title's details page: one card per person, all their roles under the photo (LIB-CAST-03). */
export const MediaDetailsCastCards = ({ cast }: { cast: readonly MediaCastMember[] }) => {
  const { t } = useTranslation();
  const people = useMemo(() => castPeople(cast), [cast]);
  return (
    <MediaDetailCast
      heading={t("library.cast")}
      unknownRole={t("library.castUnknownRole")}
      empty={t("library.noCast")}
      showAll={t("library.castShowAll", { count: people.length })}
      showLess={t("library.castShowLess")}
      cast={people.map((member) => ({
        id: member.id,
        name: member.name,
        roles: member.roles,
        avatar: member.profilePath ? (
          <MediaImage path={member.profilePath} owner={member.id} kind="profile" alt={member.name} className="h-full w-full object-cover" />
        ) : undefined,
      }))}
    />
  );
};
