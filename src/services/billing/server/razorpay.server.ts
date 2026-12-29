import { razorpayCredentials } from "@/services/platform/server/config.server";
import { hmacSha256Hex, timingSafeEqual } from "@/services/platform/server/crypto.server";

function auth() {
  const creds = razorpayCredentials();
  if (!creds.keyId || !creds.keySecret) {
    throw new Error(
      "Online checkout is temporarily unavailable. Please try again or contact support.",
    );
  }
  return {
    id: creds.keyId,
    secret: creds.keySecret,
    header: `Basic ${btoa(`${creds.keyId}:${creds.keySecret}`)}`,
  };
}

export async function createOrder(clientId: string, amountInr: number) {
  const a = auth();
  const res = await fetch("https://api.razorpay.com/v1/orders", {
    method: "POST",
    headers: { Authorization: a.header, "Content-Type": "application/json" },
    body: JSON.stringify({ amount: amountInr * 100, currency: "INR", receipt: `sx_${Date.now()}`, notes: { client_id: clientId, coins: String(amountInr) } }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error("Unable to initialize online checkout right now. Please try again or contact support.");
  const o = JSON.parse(text) as { id: string; amount: number };
  return { orderId: o.id, amount: o.amount, keyId: a.id };
}

export function isRazorpayConfigured(): boolean {
  return razorpayCredentials().configured;
}

export async function createServiceOrder(input: {
  sparrowxOrderId: string;
  amountInr: number;
  service: string;
  planId: string;
  planName: string;
  customerEmail: string;
  clientId?: string;
}) {
  const a = auth();
  const amountPaise = Math.max(100, Math.round(input.amountInr * 100));
  const res = await fetch("https://api.razorpay.com/v1/orders", {
    method: "POST",
    headers: { Authorization: a.header, "Content-Type": "application/json" },
    body: JSON.stringify({
      amount: amountPaise,
      currency: "INR",
      receipt: input.sparrowxOrderId.slice(0, 40),
      notes: {
        sparrowx_order_id: input.sparrowxOrderId,
        service: input.service,
        plan_id: input.planId,
        plan_name: input.planName.slice(0, 120),
        customer_email: input.customerEmail,
        ...(input.clientId ? { client_id: input.clientId } : {}),
      },
    }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error("Unable to initialize online checkout right now. Please try again or contact support.");
  const o = JSON.parse(text) as { id: string; amount: number; currency?: string };
  return { razorpayOrderId: o.id, amountPaise: o.amount, keyId: a.id, currency: "INR" as const };
}

export async function fetchOrder(orderId: string) {
  const a = auth();
  const res = await fetch(`https://api.razorpay.com/v1/orders/${encodeURIComponent(orderId)}`, { headers: { Authorization: a.header } });
  const text = await res.text();
  if (!res.ok) throw new Error("Unable to verify checkout order right now. Please try again or contact support.");
  return JSON.parse(text) as { id: string; amount_paid: number; status: string; notes: { client_id?: string } };
}

export async function verifyCheckoutSignature(orderId: string, paymentId: string, signature: string) {
  const expected = await hmacSha256Hex(auth().secret, `${orderId}|${paymentId}`);
  return timingSafeEqual(expected, signature);
}

export async function verifyWebhook(rawBody: string, signature: string | null) {
  const secret = razorpayCredentials().webhookSecret;
  if (!secret || !signature) return false;
  return timingSafeEqual(await hmacSha256Hex(secret, rawBody), signature);
}
