// CamFood: create-order
// Called by the pre-order page (index.html). Checks the order, prices it from the menu saved
// in Supabase (menus table, posted from admin.html), saves it and returns the order ID.
//
// Secrets (set in Supabase, never in the browser):
//   SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY            provided automatically by Supabase
//   TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM    optional SMS confirmation (off until set)

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const PICKUP_SLOTS = ["19:00", "19:30", "20:00", "20:30"];
const MAX_BUNGKUS = 20;          // per order
const MAX_ORDERS_PER_PHONE = 3;  // per pickup day, to slow down fake orders
const CUTOFF_HOUR = 19;          // last orders for tomorrow at 7pm Malaysia time
const CODE_CHARS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no 0/O or 1/I/L

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });
}

// Random order code such as CF-7KQ2MX. 32 characters divide 256 evenly, so no bias.
function newOrderCode(): string {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  return "CF-" + Array.from(bytes, (b) => CODE_CHARS[b % CODE_CHARS.length]).join("");
}

// Accepts 12 345 6789, 012-345 6789, 011 2345 6789, 60123456789 or +60 11 2345 6789.
// Returns the part after +60 (1 followed by 8 or 9 digits), or null.
function normalisePhone(raw: string): string | null {
  let d = String(raw ?? "").replace(/[^0-9]/g, "");
  if (d.startsWith("60") && d.length >= 11) d = d.slice(2);
  if (d.startsWith("0")) d = d.slice(1);
  return /^1[0-9]{8,9}$/.test(d) ? d : null;
}

type Menu = {
  menu_date: string;
  name: string;
  items: string;
  unit_price_rm: number;
  bundle_qty: number | null;
  bundle_price_rm: number | null;
  pickup_place: string;
  max_bungkus: number | null;
};

// Each full bundle is charged at the bundle price, the rest at the unit price.
function menuTotal(menu: Menu, n: number): number {
  const unit = Number(menu.unit_price_rm);
  const q = Number(menu.bundle_qty);
  if (!(q >= 2) || menu.bundle_price_rm == null) return Math.round(n * unit * 100) / 100;
  const bundles = Math.floor(n / q);
  const rest = n % q;
  return Math.round((bundles * Number(menu.bundle_price_rm) + rest * unit) * 100) / 100;
}

// Malaysia time (UTC+8) without relying on the server's timezone.
function malaysiaNow() {
  return new Date(Date.now() + 8 * 60 * 60 * 1000);
}
function tomorrowIso(): string {
  const t = malaysiaNow();
  t.setUTCDate(t.getUTCDate() + 1);
  return t.toISOString().slice(0, 10);
}
function timeLabel(hm: string): string {
  const [h, m] = hm.split(":").map(Number);
  const h12 = ((h + 11) % 12) + 1;
  return `${h12}.${String(m).padStart(2, "0")} ${h >= 12 ? "PM" : "AM"}`;
}

function serviceHeaders(extra: Record<string, string> = {}) {
  return {
    apikey: SERVICE_KEY,
    Authorization: `Bearer ${SERVICE_KEY}`,
    "Content-Type": "application/json",
    ...extra,
  };
}

async function rest(path: string) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { headers: serviceHeaders() });
  if (!res.ok) throw new Error("Server is busy, please try again");
  return await res.json();
}

async function insertOrder(row: Record<string, unknown>) {
  // Retry if a random code happens to clash (the column is unique).
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = newOrderCode();
    const res = await fetch(`${SUPABASE_URL}/rest/v1/orders`, {
      method: "POST",
      headers: serviceHeaders({ Prefer: "return=representation" }),
      body: JSON.stringify([{ ...row, order_code: code }]),
    });
    if (res.ok) return (await res.json())[0];
    if (res.status !== 409) throw new Error("Could not save order: " + (await res.text()));
  }
  throw new Error("Could not create a unique order code, please try again");
}

async function updateOrder(id: string, patch: Record<string, unknown>) {
  await fetch(`${SUPABASE_URL}/rest/v1/orders?id=eq.${id}`, {
    method: "PATCH",
    headers: serviceHeaders({ Prefer: "return=minimal" }),
    body: JSON.stringify(patch),
  });
}

// Twilio SMS. Skipped (not failed) until the secrets are set.
async function sendSms(to: string, body: string): Promise<"sent" | "skipped" | "failed"> {
  const sid = Deno.env.get("TWILIO_ACCOUNT_SID");
  const token = Deno.env.get("TWILIO_AUTH_TOKEN");
  const from = Deno.env.get("TWILIO_FROM");
  if (!sid || !token || !from) return "skipped";
  try {
    const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
      method: "POST",
      headers: {
        Authorization: "Basic " + btoa(`${sid}:${token}`),
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ From: from, To: to, Body: body }),
    });
    return res.ok ? "sent" : "failed";
  } catch {
    return "failed";
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  let input: any;
  try {
    input = await req.json();
  } catch {
    return json({ error: "Invalid request" }, 400);
  }

  // ----- Check everything again on the server (never trust the browser) -----
  const name = String(input?.name ?? "").trim().replace(/\s+/g, " ");
  const phoneLocal = normalisePhone(input?.phone);
  const bungkus = Number(input?.bungkus);
  const pickup = String(input?.pickup_time ?? "");

  if (name.length < 3 || name.length > 80) return json({ error: "Enter your full name" }, 400);
  if (!phoneLocal) return json({ error: "Enter a valid Malaysian mobile number" }, 400);
  if (!Number.isInteger(bungkus) || bungkus < 1 || bungkus > MAX_BUNGKUS) {
    return json({ error: `Bungkus must be between 1 and ${MAX_BUNGKUS}` }, 400);
  }
  if (!PICKUP_SLOTS.includes(pickup)) return json({ error: "Choose a pickup time" }, 400);

  if (malaysiaNow().getUTCHours() >= CUTOFF_HOUR) {
    return json({ error: "Pre-order for tomorrow is closed" }, 403);
  }

  const phone = "+60" + phoneLocal;
  const orderDate = tomorrowIso();

  try {
    // ----- Tomorrow's menu, price and pickup place, from the database -----
    const menus: Menu[] = await rest(`menus?menu_date=eq.${orderDate}&select=*`);
    const menu = menus[0];
    if (!menu) return json({ error: "Tomorrow's menu is not ready yet" }, 409);

    // ----- Limits: orders per phone, and the day's portion limit if set -----
    const sameDay: { phone: string; bungkus: number }[] = await rest(
      `orders?order_date=eq.${orderDate}&cancelled=is.false&select=phone,bungkus`,
    );
    if (sameDay.filter((o) => o.phone === phone).length >= MAX_ORDERS_PER_PHONE) {
      return json({ error: "This number already has the maximum orders for tomorrow. Message the seller to change one." }, 429);
    }
    if (menu.max_bungkus != null) {
      const taken = sameDay.reduce((s, o) => s + Number(o.bungkus), 0);
      const left = menu.max_bungkus - taken;
      if (left <= 0) return json({ error: "Sold out for tomorrow" }, 409);
      if (bungkus > left) return json({ error: `Only ${left} bungkus left for tomorrow` }, 409);
    }

    const total = menuTotal(menu, bungkus);

    // ----- Save -----
    const order = await insertOrder({
      order_date: orderDate,
      customer_name: name,
      phone,
      bungkus,
      menu_name: menu.name,
      pickup_place: menu.pickup_place,
      pickup_time: pickup,
      unit_price_rm: menu.unit_price_rm,
      total_rm: total,
      sheet_status: "skipped",
    });

    // ----- Optional SMS with the order code -----
    const smsStatus = await sendSms(
      phone,
      `CamFood: Pre-order ${order.order_code} confirmed. ${bungkus} bungkus, RM ${total.toFixed(2)}, ` +
        `pickup ${menu.pickup_place} at ${timeLabel(pickup)} tomorrow. Pay cash at pickup.`,
    );
    await updateOrder(order.id, { sms_status: smsStatus });

    return json({
      order_code: order.order_code,
      total_rm: total,
      bungkus,
      phone,
      pickup_time: timeLabel(pickup),
      pickup_place: menu.pickup_place,
      sms: smsStatus,
    });
  } catch (e) {
    return json({ error: (e as Error).message || "Something went wrong, please try again" }, 500);
  }
});
