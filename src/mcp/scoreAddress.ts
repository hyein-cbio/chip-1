import type { ChannelId } from "../model/types.ts";

export const melodicTracks = ["lead", "harmony", "bass"] as const;
export const tracks = [...melodicTracks, "drums"] as const;
export const trackId = (track: (typeof tracks)[number]): ChannelId => tracks.indexOf(track) as ChannelId;
