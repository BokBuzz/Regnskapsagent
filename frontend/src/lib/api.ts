// Tynn klient mot Bokbuzz-API-et. Alle kall bærer innloggingstoken.

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

export type TokenSource = () => Promise<string | null>;

export interface Company {
  id: string;
  orgnr: string;
  name: string;
  role?: string;
  via_firm?: string | null;
  vat_registered: boolean;
  vat_term?: "bimonthly" | "annual";
  org_form: OrgForm;
  modules: Module[];
}

export type OrgForm = "ENK" | "AS";
export type Module = "taxi";

export interface NewCompany {
  orgnr: string;
  name: string;
  org_form: OrgForm;
  modules: Module[];
  vat_registered: boolean;
  accepted_terms: string;
}

export interface DraftLine {
  account: string;
  amount_ore: number;
  vat_code?: string | null;
  vat_amount_ore?: number | null;
  description?: string | null;
  project_id?: string | null;
}

export interface VoucherDraft {
  voucher_date: string;
  description: string;
  lines: DraftLine[];
}

export interface Finding {
  code: string;
  message: string;
}

export interface DocumentRow {
  id: string;
  original_filename: string | null;
  mime_type: string;
  status: string;
  /** Virusskanning: pending, clean, infected (karantene) eller not_scanned. */
  scan_status: string;
  scan_signature: string | null;
  created_at: string;
  /** Siste KI-jobb for bilaget: queued, running, done eller failed. */
  ai_status?: string | null;
  /** Første linje av feilen når KI-en ikke klarte å lese bilaget. */
  ai_error?: string | null;
}

export interface AiSelftest {
  status: "queued" | "running" | "done" | "failed";
  created_at: string;
  finished_at: string | null;
  report: string | null;
}

export interface BankTransaction {
  id: string;
  booking_date: string;
  amount_ore: number;
  counterparty_name: string | null;
  reference: string | null;
  description: string | null;
  bank_tx_code: string | null;
  status?: "matched" | "suggested" | "proposed" | "missing_document";
  match?: { id: string; status: "suggested" | "confirmed"; method: string; explanation: string } | null;
  voucher?: { series: string; number: number; year: number; voucher_date: string; description: string } | null;
  proposal_id?: string | null;
}

export interface BankReconciliation {
  bank_account: { id: string; account_id: string; ledger_account: string; name: string | null };
  as_of: string | null;
  bank_balance_ore: number | null;
  ledger_balance_ore: number | null;
  difference_ore: number | null;
  counts: Partial<Record<NonNullable<BankTransaction["status"]>, number>>;
}

export interface BankStatement {
  id: string;
  from_date: string | null;
  to_date: string | null;
  entry_count: number;
  new_count: number;
  balance_ok: boolean | null;
  duplicate: boolean;
}

export interface VatReturnLine {
  code: string;
  description: string;
  direction: "input" | "output";
  rate_bp: number | null;
  base_ore: number;
  vat_ore: number;
}

export interface VatReturn {
  year: number;
  term: number;
  kind: "bimonthly" | "annual";
  label: string;
  from: string;
  to: string;
  due: string;
  lines: VatReturnLine[];
  total_ore: number;
  result: "to_pay" | "refund" | "zero";
  checks: { code: string; severity: "error" | "warning" | "info"; message: string }[];
  submission_available: boolean;
}

export interface Project {
  id: string;
  number: number;
  name: string;
  customer_id: string | null;
  customer_name?: string | null;
  hourly_rate_ore: number | null;
  status: "active" | "closed";
  minutes_total?: number;
  minutes_unbilled?: number;
  result_ore?: number;
}

export interface ProjectInput {
  name: string;
  customer_id: string | null;
  hourly_rate_ore: number | null;
  status?: "active" | "closed";
}

export interface ProjectReport {
  project: Project;
  from: string;
  to: string;
  income: { account: string; name: string; amount_ore: number }[];
  costs: { account: string; name: string; amount_ore: number }[];
  income_ore: number;
  cost_ore: number;
  result_ore: number;
  minutes: { total: number; billable: number; unbilled: number };
}

export interface TimeEntry {
  id: string;
  project_id: string;
  project_name: string;
  project_number: number;
  user_id: string;
  user_email: string | null;
  work_date: string;
  minutes: number;
  description: string | null;
  billable: boolean;
  invoice_id: string | null;
  invoice_status: string | null;
  invoice_number: number | null;
}

export interface TimeInput {
  project_id: string;
  work_date: string;
  minutes: number;
  description: string | null;
  billable: boolean;
}

export type Role = "owner" | "accountant" | "uploader" | "reader" | "auditor" | "support";

export interface Member {
  user_id: string;
  role: Role;
  email: string | null;
  expires_at: string | null;
  created_at: string;
  is_me: boolean;
  via_firm?: string | null;
}

export type FirmRole = "admin" | "staff";

export interface Firm {
  id: string;
  name: string;
  orgnr: string | null;
  role: FirmRole;
  clients?: number;
}

export interface FirmClient {
  id: string;
  name: string;
  orgnr: string;
  org_form: OrgForm;
  vat_registered: boolean;
  client_since: string;
  to_review: number;
  uploads_7d: number;
  last_upload_at: string | null;
  has_customer: boolean;
  open_invitations: number;
}

export interface FirmMember {
  user_id: string;
  role: FirmRole;
  email: string | null;
  created_at: string;
  is_me: boolean;
}

export interface FirmInvitation {
  id: string;
  email: string;
  role: FirmRole;
  created_at: string;
  expires_at: string;
  token?: string;
  email_sent?: boolean;
}

export interface FirmInvitationPreview {
  firm_name: string;
  role: FirmRole;
  email: string;
  status: "open" | "accepted" | "expired" | "revoked";
}

export interface CompanyFirm {
  id: string;
  name: string;
  orgnr: string | null;
  since: string;
}

export interface Invitation {
  id: string;
  email: string;
  role: Role;
  access_expires_at: string | null;
  created_at: string;
  expires_at: string;
  token?: string;
  email_sent?: boolean;
}

export interface InvitationPreview {
  company_name: string;
  role: Role;
  email: string;
  status: "open" | "accepted" | "expired" | "revoked";
}

export interface Subscription {
  plan: string;
  plan_name: string;
  price_ore_month: number | null;
  status: "trialing" | "trial_over" | "active" | "past_due" | "cancelled";
  trial_ends_at: string | null;
  trial_days_left: number | null;
  current_period_end: string | null;
  provider: string | null;
  payments_available: boolean;
}

export interface BulkItem {
  proposal_id: string;
  review_token: string;
  label: string;
  voucher_date: string;
  description: string;
  total_ore: number;
  lines: { account: string; name: string; amount_ore: number; vat_code: string | null; is_vat: boolean }[];
}

export interface BulkSummary {
  items: BulkItem[];
  excluded: { proposal_id: string; label?: string; reason: string }[];
  total_ore: number;
  by_account: { account: string; name: string; amount_ore: number }[];
}

export interface BulkResult {
  approved: number;
  results: { proposal_id: string; ok: boolean; voucher?: string; voucher_id?: string; message?: string }[];
}

export interface VendorRule {
  id: string;
  supplier_key: string;
  supplier_name: string;
  supplier_orgnr: string | null;
  account: string;
  account_name: string;
  vat_code: string | null;
  times_used: number;
  created_at: string;
}

export interface Proposal {
  id: string;
  document_id: string | null;
  bank_transaction_id?: string | null;
  bank_transaction?: BankTransaction | null;
  explanation?: string | null;
  account_names?: Record<string, string>;
  status: "pending" | "approved" | "rejected" | "needs_manual";
  model: string | null;
  draft: VoucherDraft | null;
  extraction: { supplier_name?: string | null; supplier_orgnr?: string | null; total_amount_ore?: number } | null;
  validation_errors: Finding[];
  warnings: Finding[];
  escalated: boolean;
  created_at: string;
  voucher_id: string | null;
  document?: DocumentRow;
}

export interface PostingLine {
  line_no: number;
  account: string;
  amount_ore: number;
  vat_code: string | null;
  vat_base_line_no: number | null;
  description: string | null;
}

export interface Voucher {
  id: string;
  year: number;
  series: string;
  number: number;
  voucher_date: string;
  description: string;
  document_id: string | null;
  reverses_voucher_id: string | null;
  lines?: PostingLine[];
  /** Fakturaen eller kreditnotaen bilaget hører til. Slike bilag kan ikke reverseres direkte. */
  invoice?: { kind: "invoice" | "credit_note"; id: string; number: number } | null;
}

export interface Account {
  number: string;
  name: string;
  account_type: string;
  default_vat_code: string | null;
  grouping_code?: string | null;
}

export interface GroupingCode {
  code: string;
  category: string;
  name: string;
}

export interface NaeringPost {
  code: string;
  name: string;
  category: string;
  heading: string;
  section: "resultat" | "balanse" | "disponering";
  amount_ore: number;
  accounts: { account: string; name: string; amount_ore: number }[];
}

export interface Naeringsspesifikasjon {
  year: number;
  posts: NaeringPost[];
  totals: {
    operating_income_ore: number; operating_costs_ore: number; financial_ore: number; tax_ore: number;
    result_ore: number; assets_ore: number; equity_and_debt_ore: number;
  };
  result_disposed: boolean;
  warnings: string[];
}

export interface Entity {
  orgnr: string;
  name: string;
  org_form: string;
  vat_registered: boolean;
  deleted: boolean;
  address: string | null;
}

export interface VatCode {
  code: string;
  description: string;
  direction: "input" | "output" | "none";
  rate_bp: number;
}

export interface PayrollSettings {
  aga_zone: string;
  holiday_rate_bp: number;
  pay_from_account: string;
  tax_withholding_account: string | null;
  kid_withholding: string | null;
  kid_aga: string | null;
  tax_authority_account: string | null;
}

export interface Employee {
  id: string;
  national_id: string;
  name: string;
  email: string | null;
  bank_account: string;
  position_pct_bp: number;
  pay_type: "monthly" | "hourly";
  monthly_salary_ore: number | null;
  hourly_rate_ore: number | null;
  tax_card_kind: "percent" | "table" | "none";
  tax_percent: number | null;
  tax_table: string | null;
  start_date: string;
  end_date: string | null;
}

export type NewEmployee = Omit<Employee, "id">;

export interface PayrollRun {
  id: string;
  year: number;
  month: number;
  pay_date: string;
  status: "draft" | "approved" | "cancelled" | "reversed";
  aga_zone: string;
  aga_rate_bp: number;
  holiday_rate_bp: number;
  voucher_id: string | null;
  approved_at: string | null;
  gross_ore?: number;
  net_ore?: number;
  employees?: number;
}

export interface PayrollLine {
  account_last4?: string;
  employee_id: string;
  name: string;
  pay_type: "monthly" | "hourly";
  tax_card_kind: string;
  tax_percent: number | null;
  tax_table: string | null;
  hourly_rate_ore: number | null;
  hours_x100: number | null;
  base_ore: number;
  bonus_ore: number;
  gross_ore: number;
  tax_ore: number;
  tax_manual: boolean;
  holiday_pay_ore: number;
  aga_ore: number;
  aga_holiday_ore: number;
  net_ore: number;
  note: string | null;
}

export interface PayrollSummary {
  run: PayrollRun;
  lines: PayrollLine[];
  totals: Record<"gross_ore" | "tax_ore" | "net_ore" | "aga_ore" | "holiday_pay_ore" | "aga_holiday_ore", number>;
  warnings: { code: string; message: string; blocking: boolean }[];
  voucher_draft: VoucherDraft | null;
  content_hash: string | null;
  a_melding_due: string;
  withholding_due: string | null;
  payment_file_available: boolean;
}

export interface LineChange {
  hours_x100?: number | null;
  bonus_ore?: number;
  tax_override_ore?: number | null;
  note?: string | null;
}

export interface TermPayments {
  year: number;
  term: number;
  due: string;
  withholding_ore: number;
  withholding_per_pay_date: boolean;
  aga_ore: number;
  missing: string[];
}

export interface Overview {
  as_of: string;
  org_form: OrgForm;
  safe_to_spend: {
    cash_ore: number;
    reserved_ore: number;
    available_ore: number;
    reserves: { key: string; label: string; amount_ore: number; estimate?: boolean }[];
    vat_receivable_ore: number;
    withholding_bank_ore: number;
    tax_rate_bp: number;
    tax_closed?: boolean;
  };
  year: {
    year: number;
    income_ore: number;
    costs_ore: number;
    result_ore: number;
    months: { month: number; income_ore: number; costs_ore: number; result_ore: number }[];
  };
  tasks: { to_review: number; needs_manual: number; bank_matches: number; missing_documents: number;
    overdue_invoices: number };
  receivables: { outstanding_ore: number; overdue_count: number };
  deadlines: { kind: "vat_return" | "a_melding" | "withholding"; title: string; detail: string; due: string;
    days_left: number; year?: number; term?: number }[];
}

export interface InvoiceSettings {
  bank_account: string;
  due_days: number;
  email: string | null;
  phone: string | null;
  address_line: string | null;
  postcode: string | null;
  city: string | null;
  footer_note: string | null;
}

export interface Customer {
  id: string;
  customer_no: number;
  name: string;
  orgnr: string | null;
  email: string | null;
  address_line: string | null;
  postcode: string | null;
  city: string | null;
  balance_ore?: number;
}
export type CustomerInput = Omit<Customer, "id" | "customer_no" | "balance_ore">;

export type Unit = "stk" | "time" | "km" | "dag" | "mnd" | "kg" | "m" | "l";

export interface Product {
  id: string;
  name: string;
  unit: Unit;
  unit_price_ore: number;
  vat_code: string | null;
  account: string;
  active: boolean;
  stock_item: boolean;
  cost_price_ore: number | null;
}
export type ProductInput = Omit<Product, "id">;

export interface StockItem {
  product_id: string;
  name: string;
  unit: Unit;
  active: boolean;
  unit_price_ore: number;
  quantity_milli: number;
  avg_cost_ore: number;
  value_ore: number;
  last_count: string | null;
}
export interface Inventory {
  as_of: string;
  items: StockItem[];
  value_ore: number;
  booked_ore: number;
  difference_ore: number;
  status: "ready" | "in_balance" | "posted" | "future";
  voucher: { id: string; series: string; number: number; year: number; voucher_date: string } | null;
  negative: string[];
  content_hash: string | null;
}
export interface FixedAsset {
  id: string;
  name: string;
  account: string;
  account_name: string | null;
  acquired_date: string;
  cost_ore: number;
  residual_ore: number;
  lifetime_months: number;
  tax_group: string | null;
  status: "active" | "disposed";
  disposed_date: string | null;
  note: string | null;
  depreciated_ore: number;
  book_value_ore: number;
}
export interface FixedAssetInput {
  name: string;
  account: string;
  acquired_date: string;
  cost_ore: number;
  residual_ore: number;
  lifetime_months: number;
  tax_group: string | null;
  note: string | null;
}
export interface FixedAssetUpdate {
  name: string;
  residual_ore: number;
  lifetime_months: number;
  tax_group: string | null;
  note: string | null;
  disposed_date: string | null;
}
export interface Depreciation {
  year: number;
  date: string;
  lines: { asset_id: string; name: string; account: string; amount_ore: number }[];
  total_ore: number;
  content_hash: string | null;
}
export interface YearEnd {
  year: number;
  org_form: "ENK" | "AS";
  year_over: boolean;
  periods_open: number;
  periods: number;
  checks: { key: string; ok: boolean; blocking: boolean; text: string }[];
  depreciation: Depreciation;
  result_before_tax_ore: number;
  tax_booked_ore: number;
  tax_estimate_ore: number;
  tax_ore: number;
  result_after_tax_ore: number;
  lines: { account: string; amount_ore: number; description: string }[];
  closing: { year: number; result_ore: number; tax_ore: number; voucher_id: string | null; closed_at: string } | null;
  can_close: boolean;
  content_hash: string | null;
}
export type StockKind = "receipt" | "sale" | "credit" | "adjustment" | "count";
export interface StockMovement {
  id: string;
  product_id: string;
  movement_date: string;
  kind: StockKind;
  quantity_milli: number;
  unit_cost_ore: number | null;
  invoice_id: string | null;
  invoice_number: number | null;
  invoice_kind: "invoice" | "credit_note" | null;
  note: string | null;
  created_at: string;
}
export interface StockMovementInput {
  product_id: string;
  kind: "receipt" | "adjustment" | "count";
  movement_date: string;
  quantity_milli: number;
  unit_cost_ore?: number | null;
  note?: string | null;
}

export type InvoiceStatus = "draft" | "unpaid" | "overdue" | "partly_paid" | "paid" | "credited" | "credit_note";

export interface InvoiceRow {
  id: string;
  kind: "invoice" | "credit_note";
  status: "draft" | "issued";
  number: number | null;
  kid: string | null;
  customer_id: string;
  customer_name: string;
  customer_no: number;
  issue_date: string;
  due_date: string;
  gross_ore: number | null;
  amount_ore: number | null;
  paid_ore: number;
  outstanding_ore: number;
  derived_status: InvoiceStatus;
}

export interface InvoiceLineInput {
  product_id?: string | null;
  description: string;
  quantity_milli: number;
  unit: Unit;
  unit_price_ore: number;
  vat_code: string | null;
  account?: string | null;
  project_id?: string | null;
}

export interface InvoiceInput {
  customer_id: string;
  issue_date?: string | null;
  due_date?: string | null;
  our_reference?: string | null;
  their_reference?: string | null;
  note?: string | null;
  lines: InvoiceLineInput[];
}

export interface InvoiceLine extends InvoiceLineInput {
  line_no: number;
  account: string;
  net_ore: number;
  vat_ore: number;
  vat_rate_bp: number;
  gross_ore: number;
}

export interface InvoiceSummary {
  invoice: {
    id: string; kind: "invoice" | "credit_note"; status: "draft" | "issued"; number: number | null; kid: string | null;
    customer_id: string; issue_date: string; due_date: string; our_reference: string | null;
    their_reference: string | null; note: string | null; credit_reason: string | null; voucher_id: string | null;
    issued_at: string | null;
  };
  status: InvoiceStatus;
  customer: Customer;
  seller: { name: string; orgnr: string; org_form?: string; vat_registered: boolean; bank_account?: string; email?: string | null;
    phone?: string | null; address_line?: string | null; postcode?: string | null; city?: string | null;
    footer_note?: string | null };
  lines: InvoiceLine[];
  totals: { net_ore: number; vat_ore: number; gross_ore: number;
    vat_by_rate: { vat_code: string | null; rate_bp: number; base_ore: number; vat_ore: number }[] };
  paid_ore: number;
  outstanding_ore: number;
  payments: { id: string; reversed: boolean; amount_ore: number; paid_date: string; method: "bank_kid" | "manual"; series: string;
    voucher_number: number; year: number }[];
  credit_note: { id: string; number: number } | null;
  credits: { id: string; number: number } | null;
  warnings: { code: string; blocking: boolean; message: string }[];
  content_hash: string;
}

export interface VatSettlement {
  year: number;
  term: number;
  label: string;
  date: string;
  status: "posted" | "ready" | "term_not_ended" | "nothing";
  voucher: { id: string; series: string; number: number; year: number; voucher_date: string } | null;
  lines: { account: string; name: string; amount_ore: number }[];
  to_pay_ore: number;
  content_hash: string | null;
}

export interface OpeningBalance {
  year: number;
  date: string;
  voucher: { id: string; series: string; number: number; voucher_date: string } | null;
  lines: { account: string; name: string; amount_ore: number }[];
  period_open: boolean;
  accounts: { number: string; name: string; account_type: string }[];
  equity_account: string;
}

export interface OpeningLine { account: string; amount_ore: number }

export interface SaftSummary {
  from: string;
  to: string;
  transactions: number;
  lines: number;
  accounts: number;
  customers: number;
  total_debit_ore: number;
  total_credit_ore: number;
  version: string;
  checks: { severity: "error" | "warning" | "info"; message: string }[];
}

export interface Payslip {
  company: { name: string; orgnr: string };
  run: PayrollRun;
  line: PayrollLine;
  period: string;
  year_to_date: { gross: number; tax: number; holiday: number };
}

export class Api {
  constructor(private baseUrl: string, private token: TokenSource) {}

  private async request<T>(method: string, path: string, body?: unknown, form?: FormData): Promise<T> {
    const token = await this.token();
    const headers: Record<string, string> = {};
    if (token) headers.authorization = `Bearer ${token}`;
    if (body !== undefined) headers["content-type"] = "application/json";
    let resp: Response;
    try {
      resp = await fetch(this.baseUrl + path, {
        method,
        headers,
        body: form ?? (body !== undefined ? JSON.stringify(body) : undefined),
      });
    } catch {
      throw new ApiError(0, "network", "Får ikke kontakt med Bokbuzz. Sjekk nettforbindelsen.");
    }
    if (!resp.ok) {
      let code = "error";
      let message = `Noe gikk galt (${resp.status})`;
      try {
        const data = await resp.json();
        const err = data.detail && typeof data.detail === "object" ? data.detail : data;
        code = err.error ?? code;
        if (typeof err.message === "string") message = err.message;
        else if (Array.isArray(data.detail)) message = "Noen felt er ugyldige";
      } catch {
        /* ikke JSON */
      }
      throw new ApiError(resp.status, code, message);
    }
    if (resp.status === 204) return undefined as T;
    return (await resp.json()) as T;
  }

  vatCodes = (on?: string) => this.request<VatCode[]>("GET", `/vat-codes${on ? `?on=${on}` : ""}`);
  me = () => this.request<{ user_id: string; mfa: boolean; email: string | null }>("GET", "/me");
  deleteAccount = (email: string) =>
    this.request<{ deleted: boolean }>("POST", "/me/delete-account", { confirm: true, email });
  companies = () => this.request<Company[]>("GET", "/companies");
  lookup = (orgnr: string) => this.request<Entity>("GET", `/lookup/orgnr/${encodeURIComponent(orgnr)}`);
  createCompany = (c: NewCompany) => this.request<Company>("POST", "/companies", c);
  company = (cid: string) => this.request<Company>("GET", `/companies/${cid}`);
  accounts = (cid: string) => this.request<Account[]>("GET", `/companies/${cid}/accounts`);

  upload = (cid: string, file: File) => {
    const form = new FormData();
    form.append("file", file, file.name);
    return this.request<(DocumentRow & { duplicate: false }) | { duplicate: true }>("POST", `/companies/${cid}/documents`, undefined, form);
  };
  documents = (cid: string) => this.pages<DocumentRow>(`/companies/${cid}/documents`, 500);
  retryAi = (cid: string, documentId: string) =>
    this.request<{ queued: boolean }>("POST", `/companies/${cid}/documents/${documentId}/retry-ai`);
  startAiSelftest = (cid: string) => this.request<{ queued: boolean }>("POST", `/companies/${cid}/ai-selftest`);
  aiSelftest = (cid: string) => this.request<AiSelftest | null>("GET", `/companies/${cid}/ai-selftest`);

  async download(path: string): Promise<Blob> {
    const token = await this.token();
    const resp = await fetch(this.baseUrl + path, { headers: token ? { authorization: `Bearer ${token}` } : {} });
    if (!resp.ok) {
      let code = "error";
      let message = "Kunne ikke laste ned filen";
      try {
        const body = (await resp.json()) as { error?: string; message?: string };
        code = body.error ?? code;
        message = body.message ?? message;
      } catch { /* ikke JSON */ }
      throw new ApiError(resp.status, code, message);
    }
    return resp.blob();
  }

  vatSettlement = (cid: string, year: number, term: number) =>
    this.request<VatSettlement>("GET", `/companies/${cid}/vat-returns/${year}/${term}/settlement`);
  postVatSettlement = (cid: string, year: number, term: number, contentHash: string) =>
    this.request<VatSettlement>("POST", `/companies/${cid}/vat-returns/${year}/${term}/settlement`,
      { content_hash: contentHash, confirm: true });
  openingBalance = (cid: string, year: number) =>
    this.request<OpeningBalance>("GET", `/companies/${cid}/opening-balance/${year}`);
  previewOpeningBalance = (cid: string, year: number, lines: OpeningLine[]) =>
    this.request<{ content_hash: string; debit_ore: number; credit_ore: number }>(
      "POST", `/companies/${cid}/opening-balance/${year}/preview`, { lines });
  postOpeningBalance = (cid: string, year: number, lines: OpeningLine[], contentHash: string) =>
    this.request<OpeningBalance>("POST", `/companies/${cid}/opening-balance/${year}`,
      { lines, content_hash: contentHash, confirm: true });
  saftSummary = (cid: string, year: number, from: number, to: number) =>
    this.request<SaftSummary>("GET", `/companies/${cid}/saft/${year}?month_from=${from}&month_to=${to}`);
  saftXml = (cid: string, year: number, from: number, to: number, contact: string) =>
    this.download(`/companies/${cid}/saft/${year}/xml?month_from=${from}&month_to=${to}&contact=${encodeURIComponent(contact)}`);

  importBankStatement = (cid: string, file: File) => {
    const form = new FormData();
    form.append("file", file, file.name);
    return this.request<{ statements: BankStatement[] }>("POST", `/companies/${cid}/bank/statements`, undefined, form);
  };
  bankTransactions = (cid: string, status?: string) =>
    this.request<BankTransaction[]>("GET", `/companies/${cid}/bank/transactions${status ? `?status=${status}` : ""}`);
  bankReconciliation = (cid: string) => this.request<BankReconciliation[]>("GET", `/companies/${cid}/bank/reconciliation`);
  reconcileBank = (cid: string) => this.request<{ queued: boolean }>("POST", `/companies/${cid}/bank/reconcile`);
  decideMatch = (cid: string, matchId: string, accept: boolean) =>
    this.request<{ status: string }>("POST", `/companies/${cid}/bank/matches/${matchId}`, { accept });
  vatReturn = (cid: string, year: number, term: number) =>
    this.request<VatReturn>("GET", `/companies/${cid}/vat-returns/${year}/${term}`);
  vatReturnXml = (cid: string, year: number, term: number) => this.download(`/companies/${cid}/vat-returns/${year}/${term}/xml`);

  payrollSettings = (cid: string) => this.request<PayrollSettings | null>("GET", `/companies/${cid}/payroll/settings`);
  savePayrollSettings = (cid: string, s: PayrollSettings) =>
    this.request<PayrollSettings>("PUT", `/companies/${cid}/payroll/settings`, s);
  employees = (cid: string) => this.request<Employee[]>("GET", `/companies/${cid}/employees`);
  createEmployee = (cid: string, e: NewEmployee) => this.request<Employee>("POST", `/companies/${cid}/employees`, e);
  updateEmployee = (cid: string, id: string, e: NewEmployee) =>
    this.request<Employee>("PUT", `/companies/${cid}/employees/${id}`, e);
  payrollRuns = (cid: string) => this.request<PayrollRun[]>("GET", `/companies/${cid}/payroll/runs`);
  createPayrollRun = (cid: string, year: number, month: number, pay_date: string) =>
    this.request<PayrollSummary>("POST", `/companies/${cid}/payroll/runs`, { year, month, pay_date });
  payrollRun = (cid: string, rid: string) => this.request<PayrollSummary>("GET", `/companies/${cid}/payroll/runs/${rid}`);
  updatePayrollLine = (cid: string, rid: string, eid: string, change: LineChange) =>
    this.request<PayrollSummary>("POST", `/companies/${cid}/payroll/runs/${rid}/lines/${eid}`, change);
  approvePayrollRun = (cid: string, rid: string, content_hash: string) =>
    this.request<{ run: PayrollRun; voucher: { id: string } }>("POST", `/companies/${cid}/payroll/runs/${rid}/approve`,
      { content_hash, confirm: true });
  cancelPayrollRun = (cid: string, rid: string) =>
    this.request<PayrollRun>("POST", `/companies/${cid}/payroll/runs/${rid}/cancel`);
  payrollPaymentFile = (cid: string, rid: string) => this.download(`/companies/${cid}/payroll/runs/${rid}/payment-file`);
  payslip = (cid: string, rid: string, eid: string) =>
    this.request<Payslip>("GET", `/companies/${cid}/payroll/runs/${rid}/payslips/${eid}`);
  termPayments = (cid: string, year: number, term: number) =>
    this.request<TermPayments>("GET", `/companies/${cid}/payroll/terms/${year}/${term}`);
  termPaymentFile = (cid: string, year: number, term: number, kind: "withholding" | "aga") =>
    this.download(`/companies/${cid}/payroll/terms/${year}/${term}/payment-file?kind=${kind}`);

  async documentBlob(cid: string, documentId: string): Promise<Blob> {
    const token = await this.token();
    const resp = await fetch(`${this.baseUrl}/companies/${cid}/documents/${documentId}/content`, {
      headers: token ? { authorization: `Bearer ${token}` } : {},
    });
    if (!resp.ok) throw new ApiError(resp.status, "error", "Kunne ikke hente bilaget");
    return resp.blob();
  }

  proposals = (cid: string, status = "pending") =>
    this.pages<Proposal>(`/companies/${cid}/proposals`, 500, { status });
  proposal = (cid: string, pid: string) => this.request<Proposal>("GET", `/companies/${cid}/proposals/${pid}`);
  openReview = (cid: string, pid: string) =>
    this.request<{ review_token: string; expires_at: string }>("POST", `/companies/${cid}/proposals/${pid}/review`);
  approve = (cid: string, pid: string, reviewToken: string, corrected?: VoucherDraft, rememberRule = false) =>
    this.request<Voucher>("POST", `/companies/${cid}/proposals/${pid}/approve`, {
      review_token: reviewToken,
      confirm: true,
      corrected_draft: corrected ?? null,
      remember_rule: rememberRule,
    });
  projects = (cid: string) => this.request<Project[]>("GET", `/companies/${cid}/projects`);
  createProject = (cid: string, p: ProjectInput) => this.request<Project>("POST", `/companies/${cid}/projects`, p);
  updateProject = (cid: string, id: string, p: ProjectInput) =>
    this.request<Project>("PUT", `/companies/${cid}/projects/${id}`, p);
  projectReport = (cid: string, id: string, from: string, to: string) =>
    this.request<ProjectReport>("GET", `/companies/${cid}/projects/${id}/report?from=${from}&to=${to}`);
  invoiceHours = (cid: string, id: string) =>
    this.request<InvoiceSummary>("POST", `/companies/${cid}/projects/${id}/invoice-hours`, {});
  timeEntries = (cid: string, projectId?: string) =>
    this.request<TimeEntry[]>("GET", `/companies/${cid}/time-entries${projectId ? `?project_id=${projectId}` : ""}`);
  addTime = (cid: string, t: TimeInput) => this.request<TimeEntry>("POST", `/companies/${cid}/time-entries`, t);
  deleteTime = (cid: string, id: string) => this.request<void>("DELETE", `/companies/${cid}/time-entries/${id}`);
  invoiceEhf = (cid: string, id: string) => this.download(`/companies/${cid}/invoices/${id}/ehf`);
  members = (cid: string) => this.request<Member[]>("GET", `/companies/${cid}/members`);
  updateMember = (cid: string, uid: string, role: Role, accessExpiresAt?: string | null) =>
    this.request<Member>("PATCH", `/companies/${cid}/members/${uid}`, { role, access_expires_at: accessExpiresAt ?? null });
  removeMember = (cid: string, uid: string) => this.request<void>("DELETE", `/companies/${cid}/members/${uid}`);
  invitations = (cid: string) => this.request<Invitation[]>("GET", `/companies/${cid}/invitations`);
  invite = (cid: string, email: string, role: Role, accessExpiresAt?: string | null) =>
    this.request<Invitation>("POST", `/companies/${cid}/invitations`, { email, role, access_expires_at: accessExpiresAt ?? null });
  revokeInvitation = (cid: string, id: string) => this.request<void>("DELETE", `/companies/${cid}/invitations/${id}`);
  previewInvitation = (token: string) => this.request<InvitationPreview>("POST", "/invitations/preview", { token });
  acceptInvitation = (token: string) => this.request<{ company_id: string }>("POST", "/invitations/accept", { token });
  firms = () => this.request<Firm[]>("GET", "/firms");
  firm = (fid: string) => this.request<Firm>("GET", `/firms/${fid}`);
  firmClients = (fid: string) => this.request<FirmClient[]>("GET", `/firms/${fid}/clients`);
  createFirmClient = (fid: string, c: NewCompany) => this.request<Company>("POST", `/firms/${fid}/clients`, c);
  firmMembers = (fid: string) => this.request<FirmMember[]>("GET", `/firms/${fid}/members`);
  setFirmRole = (fid: string, uid: string, role: FirmRole) =>
    this.request<FirmMember>("PATCH", `/firms/${fid}/members/${uid}`, { role });
  removeFirmMember = (fid: string, uid: string) => this.request<void>("DELETE", `/firms/${fid}/members/${uid}`);
  firmInvitations = (fid: string) => this.request<FirmInvitation[]>("GET", `/firms/${fid}/invitations`);
  inviteToFirm = (fid: string, email: string, role: FirmRole) =>
    this.request<FirmInvitation>("POST", `/firms/${fid}/invitations`, { email, role });
  revokeFirmInvitation = (fid: string, id: string) => this.request<void>("DELETE", `/firms/${fid}/invitations/${id}`);
  previewFirmInvitation = (token: string) =>
    this.request<FirmInvitationPreview>("POST", "/firm-invitations/preview", { token });
  acceptFirmInvitation = (token: string, acceptedTerms: string) =>
    this.request<{ firm_id: string }>("POST", "/firm-invitations/accept", { token, accepted_terms: acceptedTerms });
  companyFirm = (cid: string) => this.request<CompanyFirm | null>("GET", `/companies/${cid}/firm`);
  endCompanyFirm = (cid: string) => this.request<void>("DELETE", `/companies/${cid}/firm`);
  subscription = (cid: string) => this.request<Subscription>("GET", `/companies/${cid}/subscription`);
  bulkReview = (cid: string, proposalIds: string[]) =>
    this.request<BulkSummary>("POST", `/companies/${cid}/proposals/bulk-review`, { proposal_ids: proposalIds });
  bulkApprove = (cid: string, items: { proposal_id: string; review_token: string }[]) =>
    this.request<BulkResult>("POST", `/companies/${cid}/proposals/bulk-approve`, { items, confirm: true });
  vendorRules = (cid: string) => this.request<VendorRule[]>("GET", `/companies/${cid}/vendor-rules`);
  deleteVendorRule = (cid: string, id: string) =>
    this.request<void>("DELETE", `/companies/${cid}/vendor-rules/${id}`);
  correctVoucher = (cid: string, vid: string, reason: string) =>
    this.request<{ reversal: Voucher; proposal_id: string }>("POST", `/companies/${cid}/vouchers/${vid}/correct`,
      { reason, confirm: true });
  reject = (cid: string, pid: string, reason: string) =>
    this.request<Proposal>("POST", `/companies/${cid}/proposals/${pid}/reject`, { reason });

  private async pages<T extends { id: string }>(path: string, limit: number, filters: Record<string, string> = {}): Promise<T[]> {
    const rows: T[] = [];
    const seen = new Set<string>();
    for (;;) {
      const query = new URLSearchParams({ limit: String(limit), offset: String(rows.length), ...filters });
      const page = await this.request<T[]>("GET", `${path}?${query}`);
      for (const row of page) {
        if (seen.has(row.id)) {
          throw new Error("Bilagslisten ble endret under henting. Last inn på nytt eller kontakt brukerstøtte.");
        }
        seen.add(row.id);
        rows.push(row);
      }
      if (page.length < limit) return rows;
    }
  }

  vouchers = (cid: string, year?: number) =>
    this.pages<Voucher>(`/companies/${cid}/vouchers`, 2000, year ? { year: String(year) } : {});
  voucher = (cid: string, vid: string) => this.request<Voucher>("GET", `/companies/${cid}/vouchers/${vid}`);
  reverse = (cid: string, vid: string, reason: string) =>
    this.request<Voucher>("POST", `/companies/${cid}/vouchers/${vid}/reverse`, { reason, confirm: true });
  invoiceSettings = (cid: string) => this.request<InvoiceSettings | null>("GET", `/companies/${cid}/invoice-settings`);
  saveInvoiceSettings = (cid: string, s: InvoiceSettings) =>
    this.request<InvoiceSettings>("PUT", `/companies/${cid}/invoice-settings`, s);
  customers = (cid: string) => this.request<Customer[]>("GET", `/companies/${cid}/customers`);
  createCustomer = (cid: string, c: CustomerInput) => this.request<Customer>("POST", `/companies/${cid}/customers`, c);
  updateCustomer = (cid: string, id: string, c: CustomerInput) =>
    this.request<Customer>("PUT", `/companies/${cid}/customers/${id}`, c);
  products = (cid: string) => this.request<Product[]>("GET", `/companies/${cid}/products`);
  createProduct = (cid: string, p: ProductInput) => this.request<Product>("POST", `/companies/${cid}/products`, p);
  updateProduct = (cid: string, id: string, p: ProductInput) =>
    this.request<Product>("PUT", `/companies/${cid}/products/${id}`, p);
  fixedAssets = (cid: string) =>
    this.request<{ assets: FixedAsset[]; accounts: { number: string; name: string }[] }>("GET", `/companies/${cid}/fixed-assets`);
  createFixedAsset = (cid: string, a: FixedAssetInput) => this.request<FixedAsset>("POST", `/companies/${cid}/fixed-assets`, a);
  updateFixedAsset = (cid: string, id: string, a: FixedAssetUpdate) =>
    this.request<FixedAsset>("PUT", `/companies/${cid}/fixed-assets/${id}`, a);
  yearEnd = (cid: string, year: number, taxOre?: number | null) =>
    this.request<YearEnd>("GET", `/companies/${cid}/year-end/${year}${taxOre != null ? `?tax_ore=${taxOre}` : ""}`);
  postDepreciation = (cid: string, year: number, contentHash: string) =>
    this.request<Depreciation>("POST", `/companies/${cid}/year-end/${year}/depreciation`, { content_hash: contentHash, confirm: true });
  closeYear = (cid: string, year: number, contentHash: string | null, taxOre: number | null) =>
    this.request<YearEnd>("POST", `/companies/${cid}/year-end/${year}/close`,
      { content_hash: contentHash, tax_ore: taxOre, confirm: true });
  naeringsspesifikasjon = (cid: string, year: number) =>
    this.request<Naeringsspesifikasjon>("GET", `/companies/${cid}/year-end/${year}/naeringsspesifikasjon`);
  groupingCodes = () => this.request<GroupingCode[]>("GET", "/grouping-codes");
  setGroupingCode = (cid: string, account: string, code: string | null) =>
    this.request<{ account: string; grouping_code: string; code_name: string }>(
      "PATCH", `/companies/${cid}/accounts/${account}`, { grouping_code: code });
  yearSpecificationCsv = (cid: string, year: number) =>
    this.download(`/companies/${cid}/year-end/${year}/specification?format=csv`);
  inventory = (cid: string, asOf?: string) =>
    this.request<Inventory>("GET", `/companies/${cid}/inventory${asOf ? `?as_of=${asOf}` : ""}`);
  stockMovements = (cid: string, productId: string) =>
    this.request<StockMovement[]>("GET", `/companies/${cid}/inventory/${productId}/movements`);
  addStockMovement = (cid: string, m: StockMovementInput) =>
    this.request<StockMovement>("POST", `/companies/${cid}/inventory/movements`, m);
  postInventoryChange = (cid: string, asOf: string, contentHash: string) =>
    this.request<Inventory>("POST", `/companies/${cid}/inventory/change`,
      { as_of: asOf, content_hash: contentHash, confirm: true });
  invoices = (cid: string) => this.request<InvoiceRow[]>("GET", `/companies/${cid}/invoices`);
  invoice = (cid: string, id: string) => this.request<InvoiceSummary>("GET", `/companies/${cid}/invoices/${id}`);
  createInvoice = (cid: string, i: InvoiceInput) => this.request<InvoiceSummary>("POST", `/companies/${cid}/invoices`, i);
  updateInvoice = (cid: string, id: string, i: InvoiceInput) =>
    this.request<InvoiceSummary>("PUT", `/companies/${cid}/invoices/${id}`, i);
  deleteInvoice = (cid: string, id: string) => this.request<void>("DELETE", `/companies/${cid}/invoices/${id}`);
  issueInvoice = (cid: string, id: string, contentHash: string) =>
    this.request<InvoiceSummary>("POST", `/companies/${cid}/invoices/${id}/issue`,
      { content_hash: contentHash, confirm: true });
  creditInvoice = (cid: string, id: string, reason: string, creditDate?: string) =>
    this.request<InvoiceSummary>("POST", `/companies/${cid}/invoices/${id}/credit`,
      { reason, credit_date: creditDate ?? null, confirm: true });
  registerPayment = (cid: string, id: string, amountOre: number, paidDate: string, account: "1920" | "1900" = "1920") =>
    this.request<InvoiceSummary>("POST", `/companies/${cid}/invoices/${id}/payments`,
      { amount_ore: amountOre, paid_date: paidDate, account, confirm: true });
  overview = (cid: string) => this.request<Overview>("GET", `/companies/${cid}/overview`);
  trialBalance = (cid: string, from: string, to: string) =>
    this.request<{ accounts: { account: string; name: string; balance_ore: number }[]; total_ore: number }>(
      "GET",
      `/companies/${cid}/reports/trial-balance?from=${from}&to=${to}`,
    );
}
