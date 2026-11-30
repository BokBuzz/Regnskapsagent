import type { Role } from "./api";

export const ROLE_LABEL: Record<Role, string> = {
  owner: "Eier",
  accountant: "Regnskapsfører",
  uploader: "Opplaster",
  reader: "Leser",
  auditor: "Revisor",
  support: "Support",
};

export const ROLE_HELP: Record<Exclude<Role, "support">, string> = {
  owner: "Alt, også team og abonnement",
  accountant: "Fører, godkjenner og rapporterer",
  uploader: "Laster opp kvitteringer, ser ikke regnskapet",
  reader: "Ser regnskapet, kan ikke endre",
  auditor: "Ser regnskapet og revisjonssporet til en sluttdato",
};

export const INVITABLE: Exclude<Role, "support">[] = ["accountant", "uploader", "reader", "auditor", "owner"];

/** Sluttdato (åååå-mm-dd) til tidspunkt ved dagens slutt, lokal tid. */
export function endOfDay(iso: string): string {
  return new Date(`${iso}T23:59:59`).toISOString();
}

export function inviteLink(origin: string, token: string): string {
  return `${origin}/invitasjon/${encodeURIComponent(token)}`;
}
