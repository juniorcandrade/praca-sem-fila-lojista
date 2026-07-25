// Envia um SMS via Twilio (Messages API) avisando que o pedido está pronto.
// Espera { ticketId } no corpo. Busca celular do cliente e nome da loja no Supabase.

import { createClient } from "@supabase/supabase-js";

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") return res.status(200).end();
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Método não permitido" });
  }

  const { ticketId } = req.body || {};
  if (!ticketId) {
    return res.status(400).json({ error: "ticketId é obrigatório" });
  }

  // Reaproveita as mesmas env vars do Supabase já configuradas pro front-end
  // (VITE_ é só um prefixo de build do Vite, o valor existe normalmente aqui).
  const supabaseUrl = process.env.VITE_SUPABASE_URL;
  const supabaseAnonKey = process.env.VITE_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !supabaseAnonKey) {
    return res.status(500).json({ error: "Supabase não configurado no servidor." });
  }
  const supabase = createClient(supabaseUrl, supabaseAnonKey);

  const { data: ticket, error } = await supabase
    .from("pedido_tickets")
    .select("codigo, lojas(nome), pedidos(clientes(nome, celular))")
    .eq("id", ticketId)
    .single();

  if (error || !ticket) {
    return res.status(404).json({ error: "Ticket não encontrado." });
  }

  const celular = ticket.pedidos?.clientes?.celular;
  const nomeLoja = ticket.lojas?.nome || "sua loja";
  const codigo = ticket.codigo;

  if (!celular) {
    return res.status(200).json({ skipped: true, reason: "Cliente sem celular cadastrado." });
  }

  const { TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM_NUMBER } = process.env;
  if (!TWILIO_ACCOUNT_SID || !TWILIO_AUTH_TOKEN || !TWILIO_FROM_NUMBER) {
    return res.status(500).json({
      error:
        "Twilio não configurado no servidor (faltam TWILIO_ACCOUNT_SID / TWILIO_AUTH_TOKEN / TWILIO_FROM_NUMBER).",
    });
  }

  const to = `+55${celular}`;
  const body = `Praça Sem Fila: seu pedido em ${nomeLoja} está pronto! Retire no balcão com o código ${codigo}.`;
  const auth = Buffer.from(`${TWILIO_ACCOUNT_SID}:${TWILIO_AUTH_TOKEN}`).toString("base64");

  try {
    const twilioRes = await fetch(
      `https://api.twilio.com/2010-04-01/Accounts/${TWILIO_ACCOUNT_SID}/Messages.json`,
      {
        method: "POST",
        headers: {
          Authorization: `Basic ${auth}`,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({ To: to, From: TWILIO_FROM_NUMBER, Body: body }),
      }
    );
    const data = await twilioRes.json();

    if (!twilioRes.ok) {
      // Erro comum em conta trial: número não verificado (21608) ou corpo
      // customizado não permitido em contas trial muito novas (veja README).
      return res.status(twilioRes.status).json({
        error: data.message || "Não foi possível enviar o SMS.",
        twilioCode: data.code,
      });
    }

    return res.status(200).json({ sid: data.sid, status: data.status });
  } catch (e) {
    return res.status(500).json({ error: "Falha ao contatar a Twilio." });
  }
}
