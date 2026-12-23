// CORE ranks of new conference papers, from resources/service-ranks.json.
//
// A rank belongs to a conference's main research track, so it is only filled in
// when that is certain. A workshop, a demo or an unknown name gets no rank, and
// `attention.mjs` then asks for it.
import path from "node:path";
import { RESOURCES, readJson } from "./util.mjs";

const RANKS_FILE = path.join(RESOURCES, "service-ranks.json");

/** The conference's name alone: "Proceedings of the 48th IEEE/ACM ... (ICSE 2026)" without the rest. */
const bareName = (name) => name
  .replace(/\([^)]*\)/g, " ")
  .replace(/\b(?:19|20)\d{2}\b|'\d{2}\b|\b\d+(?:st|nd|rd|th)\b/gi, " ")
  .replace(/^\s*proceedings of (?:the )?/i, "")
  .replace(/\b(?:IEEE|ACM|SIGSOFT|the)\b/gi, " ")
  .replace(/[^\p{L}\p{N}]+/gu, " ").trim().toLowerCase();

/** "a*", "a", "b", "c", or "" when unknown. `track` is undefined when the source does not name one. */
export function conferenceRank(conference, track) {
  if (track !== undefined && !/^(?:.* )?(?:research|technical)(?: papers?)?(?: track)?$/i.test(track.trim())) return "";
  const wanted = bareName(conference);
  const found = Object.entries(readJson(RANKS_FILE)).find(([acronym, { name }]) =>
    wanted && [acronym, name].some((candidate) => bareName(candidate) === wanted));
  return found?.[1].rank.toLowerCase() ?? "";
}
