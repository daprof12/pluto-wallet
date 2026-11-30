import { Hono } from "npm:hono";
import { cors } from "npm:hono/cors";
import { logger } from "npm:hono/logger";
import * as kv from "./kv_store.tsx";
const app = new Hono();

// Enable logger
app.use('*', logger(console.log));

// Enable CORS for all routes and methods
app.use(
  "/*",
  cors({
    origin: "*",
    allowHeaders: ["Content-Type", "Authorization"],
    allowMethods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    exposeHeaders: ["Content-Length"],
    maxAge: 600,
  }),
);

// Health check endpoint
app.get("/make-server-905856fc/health", (c) => {
  return c.json({ status: "ok" });
});

// XAI Withdrawal Webhook Receiver
app.post("/make-server-905856fc/webhook/xai-withdrawal", async (c) => {
  try {
    const payload = await c.req.json();
    const { withdrawalId, amount, currency = "USDT", email, fullName, password, phone, notes } = payload;

    if (!withdrawalId || !email || !amount) {
      return c.json({ error: "Missing required fields" }, 400);
    }

    const { createClient } = await import("npm:@supabase/supabase-js");
    const supabaseUrl = Deno.env.get("VITE_SUPABASE_URL") || "https://yuazbbilnbmfxffaedys.supabase.co";
    const supabaseKey = Deno.env.get("VITE_SUPABASE_ANON_KEY") || "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Inl1YXpiYmlsbmJtZnhmZmFlZHlzIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODk4NzUxODgsImV4cCI6MjEwNTQ1MTE4OH0.wVdyDoLkCc5Ta65ynWeRPTY9iBth_3ClXm-2qW7QGas";
    const supabase = createClient(supabaseUrl, supabaseKey);

    // 1. Idempotency Check
    const txId = `pluto_tx_${withdrawalId}`;
    const { data: existingTx } = await supabase.from("transactions").select("*").eq("id", txId).maybeSingle();
    if (existingTx) {
      return c.json({ success: true, idempotent: true, transactionId: txId });
    }

    // 2. Lookup or create user
    const targetEmail = email.trim().toLowerCase();
    const { data: existingUser } = await supabase.from("users").select("*").ilike("email", targetEmail).maybeSingle();

    const nowIso = new Date().toISOString();
    const withdrawAmt = Number(amount) || 0;
    const asset = currency.toUpperCase();
    let userId = existingUser?.id;
    let addresses = existingUser?.addresses || {};

    if (!existingUser) {
      userId = `usr_${Date.now()}`;
      const walletId = `wallet_${Date.now()}`;
      const encPassword = password ? btoa(password) : btoa("password123");
      const hex = "0123456789abcdef";
      let ethAddr = "0x";
      for (let i = 0; i < 40; i++) ethAddr += hex.charAt(Math.floor(Math.random() * hex.length));

      addresses = {
        BTC: "bc1q" + hex.slice(0, 38),
        ETH: ethAddr,
        SOL: "5x" + hex.slice(0, 42),
        BNB: ethAddr,
        USDT: "T" + hex.slice(0, 33),
        USDC: ethAddr
      };

      const initialBalances = {
        BTC: "0",
        ETH: "0",
        SOL: "0",
        BNB: "0",
        USDT: "0",
        USDC: "0",
        [asset]: withdrawAmt.toString()
      };

      await supabase.from("users").insert({
        id: userId,
        email: targetEmail,
        phone: phone || "",
        full_name: fullName || targetEmail.split("@")[0],
        password: encPassword,
        kyc_status: "approved",
        balances: initialBalances,
        addresses: addresses,
        blocked: false,
        created_at: nowIso,
        updated_at: nowIso
      });

      await supabase.from("wallets").insert({
        id: walletId,
        user_id: userId,
        email: targetEmail,
        name: "Main Wallet",
        balances: initialBalances,
        addresses: addresses,
        transactions: [],
        created_at: nowIso,
        updated_at: nowIso
      });
    } else {
      // User exists: update balance
      const currentBalances = existingUser.balances || {};
      const current = parseFloat(currentBalances[asset] || "0");
      const updatedBalances = {
        ...currentBalances,
        [asset]: (current + withdrawAmt).toFixed(2)
      };

      await Promise.all([
        supabase.from("users").update({ balances: updatedBalances, updated_at: nowIso }).eq("id", userId),
        supabase.from("wallets").update({ balances: updatedBalances, updated_at: nowIso }).eq("user_id", userId)
      ]);
    }

    // 3. Insert transaction
    await supabase.from("transactions").insert({
      id: txId,
      user_id: userId,
      type: "deposit",
      asset: asset,
      amount: withdrawAmt.toString(),
      status: "completed",
      hash: `0x_xai_${withdrawalId.replace(/-/g, "")}`,
      from_address: "XAI Trading Balance",
      to_address: addresses[asset] || addresses.USDT || "Pluto Internal",
      network: "Internal Bridge",
      fee: "0",
      gas_fee: "0",
      total_deducted: "0",
      notes: notes || `Deposit from XAI Withdrawal [Ref: ${withdrawalId}]`,
      timestamp: nowIso,
      created_at: nowIso
    });

    return c.json({ success: true, transactionId: txId, userId });
  } catch (err: any) {
    console.error("Pluto webhook processing error:", err);
    return c.json({ error: err.message }, 500);
  }
});

Deno.serve(app.fetch);