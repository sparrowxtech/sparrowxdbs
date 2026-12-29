import type { PaymenterInvoice } from "@/services/billing/server/paymenter-engine.server";

export function escapeInvoiceHtml(raw: unknown): string {
  return String(raw ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatInvoiceDate(iso?: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

function formatInr(amount: number): string {
  const n = Number.isFinite(amount) ? amount : 0;
  return `₹${n.toLocaleString("en-IN")}`;
}

function getStatusBadgeColors(status: string): { bg: string; fg: string; border: string } {
  switch (status.toLowerCase()) {
    case "paid":
      return { bg: "rgba(16,185,129,0.12)", fg: "#34d399", border: "rgba(16,185,129,0.35)" };
    case "overdue":
      return { bg: "rgba(244,63,94,0.12)", fg: "#fb7185", border: "rgba(244,63,94,0.35)" };
    case "unpaid":
    case "pending":
      return { bg: "rgba(245,158,11,0.12)", fg: "#fbbf24", border: "rgba(245,158,11,0.35)" };
    case "refunded":
      return { bg: "rgba(56,189,248,0.12)", fg: "#7dd3fc", border: "rgba(56,189,248,0.35)" };
    default:
      return { bg: "rgba(255,255,255,0.06)", fg: "#d4d4d8", border: "rgba(255,255,255,0.14)" };
  }
}

export function buildPaymenterInvoiceHtml(
  inv: PaymenterInvoice,
  options?: { customerName?: string | undefined; originUrl?: string | undefined },
): string {
  const esc = escapeInvoiceHtml;
  const originUrl = (options?.originUrl || "https://sparrowx.net").replace(/\/+$/, "");
  const safeLogoUrl = esc(`${originUrl}/sparrowx-logo.png`);
  const safeNumber = esc(inv.invoiceNumber);
  const safeStatusRaw = String(inv.status || "unpaid");
  const safeStatus = esc(safeStatusRaw.toUpperCase());
  const badge = getStatusBadgeColors(safeStatusRaw);
  const safeCustomerName = esc(options?.customerName || "SparrowX Client");
  const safeEmail = esc(inv.userEmail);
  const safeUid = esc(inv.userUid || "—");
  const safeIssued = esc(formatInvoiceDate(inv.createdAt));
  const safeDue = esc(formatInvoiceDate(inv.dueDate));
  const safePaid = inv.paidAt ? esc(formatInvoiceDate(inv.paidAt)) : "";
  const safeMethod = esc(inv.paymentGateway || (inv.status === "paid" ? "SparrowX Pay" : "Pending"));
  const safeRef = esc(inv.paymentRef || inv.orderId || inv.id);
  const safeService = esc(inv.serviceId || "Account Billing");
  const safeId = esc(inv.id);
  const safeCoupon = inv.couponCode ? esc(inv.couponCode) : "";
  const year = new Date().getFullYear();

  const itemsRows =
    inv.items && inv.items.length > 0
      ? inv.items
          .map((item, idx) => {
            const safeDesc = esc(item.description || "SparrowX Service");
            const qty = Number.isFinite(item.quantity) ? item.quantity : 1;
            const unit = formatInr(item.unitPriceInr);
            const total = formatInr(item.totalInr);
            return `<tr>
              <td class="mono muted" style="width:42px;">${idx + 1}</td>
              <td>
                <div class="item-title">${safeDesc}</div>
                ${item.serviceId ? `<div class="item-meta mono">Service ID: ${esc(item.serviceId)}</div>` : ""}
              </td>
              <td class="mono num" style="width:68px;">${qty}</td>
              <td class="mono num" style="width:128px;">${esc(unit)}</td>
              <td class="mono num strong" style="width:128px;">${esc(total)}</td>
            </tr>`;
          })
          .join("\n")
      : `<tr>
          <td class="mono muted" style="width:42px;">1</td>
          <td><div class="item-title">SparrowX Cloud Service — ${safeNumber}</div></td>
          <td class="mono num" style="width:68px;">1</td>
          <td class="mono num" style="width:128px;">${esc(formatInr(inv.subtotalInr))}</td>
          <td class="mono num strong" style="width:128px;">${esc(formatInr(inv.totalInr))}</td>
        </tr>`;

  const discountRow =
    inv.discountInr > 0
      ? `<div class="total-row discount">
          <span>Coupon Discount${safeCoupon ? ` <code class="coupon">${safeCoupon}</code>` : ""}</span>
          <span class="mono">−${esc(formatInr(inv.discountInr))}</span>
        </div>`
      : "";

  const totalLabel = inv.status === "paid" ? "Total Paid" : "Amount Due";

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>SparrowX Invoice — ${safeNumber}</title>
  <style>
    :root {
      color-scheme: dark;
      --bg: #050505;
      --surface: #0a0a0a;
      --surface-elev: #111114;
      --border: rgba(255, 255, 255, 0.08);
      --border-strong: rgba(255, 255, 255, 0.14);
      --text: #f4f6fa;
      --muted: #a1a1aa;
      --dim: #71717a;
      --accent: #5b87ff;
    }
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      background: var(--bg);
      color: var(--text);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, sans-serif;
      -webkit-font-smoothing: antialiased;
    }
    .page {
      max-width: 820px;
      margin: 0 auto;
      padding: 28px 20px 48px;
    }
    .toolbar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      margin-bottom: 16px;
      padding: 12px 16px;
      border: 1px solid var(--border);
      border-radius: 12px;
      background: var(--surface);
    }
    .toolbar-info {
      font-size: 12px;
      color: var(--muted);
    }
    .toolbar-info strong { color: var(--text); }
    .print-btn {
      appearance: none;
      border: 0;
      border-radius: 8px;
      background: var(--accent);
      color: #ffffff;
      font-size: 12px;
      font-weight: 600;
      padding: 9px 16px;
      cursor: pointer;
    }
    .print-btn:hover { background: #4a76ee; }
    .sheet {
      background: var(--surface);
      border: 1px solid var(--border-strong);
      border-radius: 18px;
      overflow: hidden;
      box-shadow: 0 24px 60px rgba(0, 0, 0, 0.65);
    }
    .accent-bar {
      height: 3px;
      background: linear-gradient(90deg, #5b87ff 0%, #38bdf8 55%, rgba(91, 135, 255, 0.15) 100%);
    }
    .inner { padding: 36px; }
    .header {
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      align-items: flex-start;
      gap: 24px;
      padding-bottom: 28px;
      border-bottom: 1px solid var(--border);
    }
    .brand {
      display: flex;
      align-items: center;
      gap: 12px;
    }
    .brand img {
      height: 36px;
      width: auto;
      display: block;
      object-fit: contain;
    }
    .brand-name {
      font-size: 18px;
      font-weight: 700;
      letter-spacing: -0.02em;
      color: var(--text);
      margin: 0;
    }
    .brand-sub {
      margin: 3px 0 0;
      font-size: 12px;
      color: var(--muted);
    }
    .inv-head-right { text-align: right; }
    .eyebrow {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 10px;
      letter-spacing: 0.18em;
      text-transform: uppercase;
      color: var(--dim);
      margin: 0;
    }
    .inv-number {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 20px;
      font-weight: 700;
      letter-spacing: -0.01em;
      color: var(--text);
      margin: 6px 0 10px;
    }
    .status-badge {
      display: inline-block;
      padding: 4px 12px;
      border-radius: 999px;
      font-size: 10px;
      font-weight: 700;
      letter-spacing: 0.12em;
      background: ${badge.bg};
      color: ${badge.fg};
      border: 1px solid ${badge.border};
    }
    .meta-grid {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 14px;
      margin-top: 24px;
    }
    .meta-card {
      background: var(--surface-elev);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 14px 16px;
    }
    .meta-label {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 10px;
      letter-spacing: 0.14em;
      text-transform: uppercase;
      color: var(--dim);
      margin-bottom: 8px;
    }
    .meta-primary {
      font-size: 13px;
      font-weight: 600;
      color: var(--text);
      word-break: break-word;
    }
    .meta-line {
      font-size: 12px;
      color: var(--muted);
      margin-top: 4px;
      word-break: break-word;
    }
    .mono {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-variant-numeric: tabular-nums;
    }
    .muted { color: var(--muted); }
    .strong { font-weight: 700; color: var(--text); }
    .num { text-align: right; }
    .table-wrap {
      margin-top: 26px;
      border: 1px solid var(--border);
      border-radius: 12px;
      overflow: hidden;
    }
    table {
      width: 100%;
      border-collapse: collapse;
    }
    thead th {
      background: #070709;
      padding: 12px 14px;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 10px;
      font-weight: 600;
      letter-spacing: 0.14em;
      text-transform: uppercase;
      color: var(--dim);
      text-align: left;
      border-bottom: 1px solid var(--border);
    }
    tbody td {
      padding: 14px;
      font-size: 13px;
      color: var(--text);
      border-bottom: 1px solid var(--border);
      vertical-align: top;
    }
    tbody tr:last-child td { border-bottom: 0; }
    .item-title { font-weight: 600; color: var(--text); }
    .item-meta { font-size: 11px; color: var(--dim); margin-top: 4px; }
    .totals-wrap {
      display: flex;
      justify-content: flex-end;
      margin-top: 20px;
    }
    .totals {
      width: 100%;
      max-width: 320px;
      background: var(--surface-elev);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 16px 18px;
    }
    .total-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-size: 12px;
      color: var(--muted);
      padding: 5px 0;
    }
    .total-row.discount { color: #34d399; }
    .coupon {
      margin-left: 6px;
      padding: 1px 6px;
      border-radius: 4px;
      background: rgba(16, 185, 129, 0.14);
      color: #6ee7b7;
      font-size: 10px;
    }
    .grand-total {
      margin-top: 10px;
      padding-top: 12px;
      border-top: 1px solid var(--border-strong);
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      gap: 12px;
    }
    .grand-label {
      font-size: 12px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      color: var(--text);
    }
    .grand-value {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 22px;
      font-weight: 700;
      color: var(--text);
      font-variant-numeric: tabular-nums;
      text-align: right;
    }
    .grand-coins {
      text-align: right;
      font-size: 11px;
      color: var(--muted);
      margin-top: 2px;
    }
    .footer {
      margin-top: 28px;
      padding: 16px 18px;
      border-radius: 12px;
      background: #070709;
      border: 1px solid var(--border);
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      gap: 12px;
      font-size: 11px;
      color: var(--muted);
    }
    .footer-sig {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 11px;
      color: #d4d4d8;
      word-break: break-all;
    }
    .copyright {
      margin-top: 18px;
      text-align: center;
      font-size: 11px;
      color: var(--dim);
    }
    @media (max-width: 680px) {
      .inner { padding: 22px; }
      .meta-grid { grid-template-columns: 1fr; }
      .inv-head-right { text-align: left; }
    }
    @media print {
      @page { size: A4; margin: 12mm; }
      html, body {
        background: #050505 !important;
        color: #f4f6fa !important;
        -webkit-print-color-adjust: exact !important;
        print-color-adjust: exact !important;
      }
      .no-print { display: none !important; }
      .page { padding: 0; max-width: none; }
      .sheet {
        border-color: rgba(255, 255, 255, 0.14);
        box-shadow: none;
        break-inside: avoid;
      }
    }
  </style>
</head>
<body>
  <div class="page">
    <div class="toolbar no-print">
      <div class="toolbar-info">
        Invoice <strong class="mono">${safeNumber}</strong> · Ready for dark-theme PDF export
      </div>
      <button type="button" class="print-btn" onclick="window.print()">Print / Save as PDF</button>
    </div>

    <div class="sheet">
      <div class="accent-bar"></div>
      <div class="inner">
        <div class="header">
          <div>
            <div class="brand">
              <img src="${safeLogoUrl}" alt="SparrowX" onerror="this.style.display='none'" />
              <div>
                <h1 class="brand-name">SparrowX Technologies</h1>
                <p class="brand-sub">sparrowx.net · support@sparrowx.net · Mumbai, India</p>
              </div>
            </div>
          </div>
          <div class="inv-head-right">
            <p class="eyebrow">INVOICE</p>
            <div class="inv-number">${safeNumber}</div>
            <span class="status-badge">${safeStatus}</span>
          </div>
        </div>

        <div class="meta-grid">
          <div class="meta-card">
            <div class="meta-label">Billed To</div>
            <div class="meta-primary">${safeCustomerName}</div>
            <div class="meta-line">${safeEmail}</div>
            <div class="meta-line mono">UID #${safeUid}</div>
          </div>
          <div class="meta-card">
            <div class="meta-label">Invoice Dates</div>
            <div class="meta-line">Issued: <strong style="color:#f4f6fa;">${safeIssued}</strong></div>
            <div class="meta-line">Due: <strong style="color:#f4f6fa;">${safeDue}</strong></div>
            ${safePaid ? `<div class="meta-line">Paid: <strong style="color:#34d399;">${safePaid}</strong></div>` : `<div class="meta-line">Status: <strong style="color:${badge.fg};">${safeStatus}</strong></div>`}
          </div>
          <div class="meta-card">
            <div class="meta-label">Payment Details</div>
            <div class="meta-primary">${safeMethod}</div>
            <div class="meta-line mono">Ref: ${safeRef}</div>
            <div class="meta-line mono">${safeService}</div>
          </div>
        </div>

        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th style="width:42px;">#</th>
                <th>Description</th>
                <th class="num" style="width:68px;">Qty</th>
                <th class="num" style="width:128px;">Unit Price (₹)</th>
                <th class="num" style="width:128px;">Amount (₹)</th>
              </tr>
            </thead>
            <tbody>
              ${itemsRows}
            </tbody>
          </table>
        </div>

        <div class="totals-wrap">
          <div class="totals">
            <div class="total-row">
              <span>Subtotal</span>
              <span class="mono">${esc(formatInr(inv.subtotalInr))}</span>
            </div>
            ${discountRow}
            <div class="total-row">
              <span>Tax</span>
              <span class="mono">${esc(formatInr(inv.taxInr))}</span>
            </div>
            <div class="grand-total">
              <span class="grand-label">${totalLabel}</span>
              <div>
                <div class="grand-value">${esc(formatInr(inv.totalInr))}</div>
                <div class="grand-coins mono">${esc(inv.totalInr.toLocaleString("en-IN"))} SparrowX Coins</div>
              </div>
            </div>
          </div>
        </div>

        <div class="footer">
          <div>
            <div class="meta-label" style="margin-bottom:4px;">Cryptographic Ledger Ref</div>
            <div class="footer-sig">${safeRef}</div>
            <div style="margin-top:4px;" class="mono">Invoice ID: ${safeId}</div>
          </div>
          <div style="text-align:right;align-self:flex-end;">
            <div>Questions? Contact <strong style="color:#f4f6fa;">support@sparrowx.net</strong></div>
            <div style="margin-top:2px;">Official digital receipt issued by SparrowX</div>
          </div>
        </div>

        <div class="copyright">
          &copy; ${year} SparrowX Technologies &middot; sparrowx.net
        </div>
      </div>
    </div>
  </div>
</body>
</html>`;
}

export function downloadPaymenterInvoiceHtml(
  inv: PaymenterInvoice,
  customerName?: string,
): void {
  if (typeof window === "undefined") return;
  const html = buildPaymenterInvoiceHtml(inv, {
    customerName,
    originUrl: window.location.origin,
  });
  const blob = new Blob([html], { type: "text/html;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `sparrowx-invoice-${String(inv.invoiceNumber).replace(/[^a-zA-Z0-9_-]/g, "")}.html`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function printPaymenterInvoice(
  inv: PaymenterInvoice,
  customerName?: string,
): void {
  if (typeof window === "undefined") return;
  const html = buildPaymenterInvoiceHtml(inv, {
    customerName,
    originUrl: window.location.origin,
  });
  const popup = window.open("", "_blank", "noopener,noreferrer,width=920,height=1040");
  if (!popup) {
    downloadPaymenterInvoiceHtml(inv, customerName);
    return;
  }
  popup.document.open();
  popup.document.write(html);
  popup.document.close();
  popup.focus();
  window.setTimeout(() => {
    try {
      popup.print();
    } catch {
      // User can click the Print / Save as PDF toolbar button directly.
    }
  }, 250);
}
