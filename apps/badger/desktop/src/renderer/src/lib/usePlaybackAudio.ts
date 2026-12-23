import { useEffect, useMemo, useState } from "react";
import type { AudioTrack } from "@/lib/libraryDb";
import { isPlayableAudio, keepSameAudioOptions, resolvePlaybackAudioState } from "@/lib/mpvPlaybackSelection";
import type { AudioOption } from "@/lib/playbackTypes";

/**
 * The player's audio tracks and the one in use, read from the media in the same render: the launch must never run with
 * the options of the media before it. The player mounts with a title that has no segment lists yet, and Play adds them
 * to the same track ids (LIB-LOAD-02). An unchanged list keeps its identity, so a library refresh does not rebuild the
 * stream session.
 */
export const usePlaybackAudio = ({
  audioTracks,
  preferredAudioLanguage,
  episodeId,
}: {
  audioTracks: AudioTrack[];
  preferredAudioLanguage: string | null;
  episodeId: string | null;
}) => {
  const [pickedAudioId, setPickedAudioId] = useState<string | null>(null);
  const { options, selectedAudioId } = useMemo(
    () => resolvePlaybackAudioState({ audioTracks, preferredAudioLanguage, episodeId, selectedAudioId: pickedAudioId }),
    [audioTracks, preferredAudioLanguage, episodeId, pickedAudioId],
  );
  const [heldOptions, setHeldOptions] = useState<AudioOption[]>(options);
  const audioOptions = keepSameAudioOptions(heldOptions, options);
  if (audioOptions !== heldOptions) setHeldOptions(audioOptions);

  // The track in play holds when the remembered language changes. One without segment lists is only a placeholder:
  // holding it would skip the remembered language once the lists arrive.
  const selectedPlayable = audioOptions.some((option) => option.id === selectedAudioId && isPlayableAudio(option));
  useEffect(() => {
    if (selectedPlayable) setPickedAudioId(selectedAudioId);
  }, [selectedAudioId, selectedPlayable]);

  // `setPickedAudioId` is React's own setter: the controller's reset effect depends on it, and a new function per render
  // re-fired that effect on every commit. Null means no choice: the track is resolved again.
  // @bugfix mpv-launch-loop-from-controller-mount-storm
  return { audioOptions, selectedAudioId, setPickedAudioId };
};
