import { api, type Capture } from "../lib/api";
import { composerTokens, pasteLines } from "./boardModel";

export interface DraftCard {
  title: string;
  column: string;
  assignee: string;
  capture?: Capture;
  include: boolean;
}

export async function parseDraft(raw: string, column: string, people: string[], clients: string[], scope: string | null, inheritedOwner: string): Promise<DraftCard> {
  const tokens = composerTokens(raw, people, clients);
  const capture = await api.parseCapture(tokens.text, scope);
  return { title: capture.title || tokens.text, column, include: true, assignee: tokens.assignee ?? inheritedOwner, capture };
}

export function meetingLines(raw: string) {
  const lines = raw.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  const bullet = /^(?:[-*+]\s|\d+[.)]\s)/;
  const hasList = lines.some((s) => bullet.test(s));
  return lines.map((s) => ({
    title: pasteLines(s)[0] ?? s,
    include: (!hasList || bullet.test(s)) && !/^#{1,6}\s|:$|^[-*+]\s+\[[xX]\]/.test(s),
  }));
}
