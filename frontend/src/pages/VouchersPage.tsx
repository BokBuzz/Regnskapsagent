import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { BookCheck, Undo2 } from "lucide-react";
import { DataTable } from "../components/DataTable";
import { EmptyState, ErrorBox, Loading, PageHead, StatusBadge, YearSelect } from "../components/ui";
import { useAuth } from "../lib/auth";
import { formatDate } from "../lib/money";
import { useLoad } from "../lib/useLoad";

export default function VouchersPage() {
  const { cid = "" } = useParams();
  const { api } = useAuth();
  const navigate = useNavigate();
  const [year, setYear] = useState(new Date().getFullYear());
  const { data, error, loading } = useLoad(() => api.vouchers(cid, year), [api, cid, year]);
  const reversed = new Set((data ?? []).map((v) => v.reverses_voucher_id).filter(Boolean));

  return (
    <div className="stack">
      <PageHead eyebrow={data?.length ? `${data.length} bilag` : "Hovedbok"} title={<>Bokførte <em>bilag</em></>}
        action={<YearSelect year={year} onChange={setYear} />} />
      <ErrorBox error={error} />
      {loading ? (
        <Loading />
      ) : !data?.length ? (
        <EmptyState icon={<BookCheck size={34} />} title={`Ingen bilag i ${year}`}
          action={<Link className="button primary" to={`/c/${cid}/opplasting`}>Last opp første bilag</Link>}>
          Når du har kontrollert og bokført et bilag, finner du det her.
        </EmptyState>
      ) : (
        <section className="card" style={{ padding: 0, overflow: "hidden" }}>
          <DataTable
            caption={`Bokførte bilag ${year}`}
            rows={data}
            rowKey={(v) => v.id}
            onOpen={(v) => navigate(v.id)}
            initialSort={{ key: "date", dir: "desc" }}
            columns={[
              { key: "no", header: "Bilag", width: "90px", mobile: "right", sortValue: (v) => `${v.series}${String(v.number).padStart(8, "0")}`,
                render: (v) => <span className="num">{v.series}{v.number}</span> },
              { key: "desc", header: "Beskrivelse", mobile: "primary", sortValue: (v) => v.description,
                render: (v) => <span style={{ fontWeight: 550 }}>{v.description}</span> },
              { key: "date", header: "Dato", width: "120px", mobile: "meta", sortValue: (v) => v.voucher_date,
                render: (v) => <span className="tnum muted">{formatDate(v.voucher_date)}</span> },
              { key: "status", header: "Status", width: "150px", mobile: "meta",
                render: (v) => v.reverses_voucher_id
                  ? <StatusBadge icon={<Undo2 size={12} />}>Reversering</StatusBadge>
                  : reversed.has(v.id) ? <StatusBadge tone="neutral" outline>Reversert</StatusBadge>
                  : <StatusBadge tone="ok">Bokført</StatusBadge> },
            ]}
          />
        </section>
      )}
    </div>
  );
}
