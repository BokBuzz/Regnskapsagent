import { Link } from "react-router-dom";
import { CircleUserRound } from "lucide-react";

/** Øverst til høyre: kontoen din (logg ut, slett konto, vilkår og personvern). */
export function AccountLink() {
  return (
    <Link to="/konto" className="button ghost icon" aria-label="Min konto" title="Min konto">
      <CircleUserRound size={21} />
    </Link>
  );
}
