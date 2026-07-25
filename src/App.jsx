import { useState, useEffect, useRef } from "react";
import {
  Store,
  Lock,
  LogOut,
  Clock3,
  ChefHat,
  PackageCheck,
  CheckCircle2,
  RefreshCw,
} from "lucide-react";
import { supabase } from "./lib/supabaseClient.js";
import {
  loadLojistaSessao,
  saveLojistaSessao,
  clearLojistaSessao,
} from "./lib/lojistaSessao.js";

const SENHA_PADRAO = "123456"; // apenas para teste — trocar por autenticação real depois

const STATUS_FLOW = ["Recebido", "Preparando", "Pronto", "Retirado"];
const STATUS_LABEL_NEXT = {
  Recebido: "Iniciar preparo",
  Preparando: "Marcar como pronto",
  Pronto: "Marcar como retirado",
};
const STATUS_CONF = {
  Recebido: { color: "#8A8378", icon: Clock3 },
  Preparando: { color: "#E2572B", icon: ChefHat },
  Pronto: { color: "#157A6E", icon: PackageCheck },
  Retirado: { color: "#B9B2A2", icon: CheckCircle2 },
};

function nextStatus(status) {
  const i = STATUS_FLOW.indexOf(status);
  return i >= 0 && i < STATUS_FLOW.length - 1 ? STATUS_FLOW[i + 1] : null;
}

export default function App() {
  const [sessao, setSessao] = useState(null);
  const [lojas, setLojas] = useState([]);
  const [carregandoLojas, setCarregandoLojas] = useState(true);

  useEffect(() => {
    const s = loadLojistaSessao();
    if (s) setSessao(s);

    supabase
      .from("lojas")
      .select("*")
      .order("nome")
      .then(({ data }) => {
        setLojas(data || []);
        setCarregandoLojas(false);
      });
  }, []);

  function entrar(loja) {
    const s = { lojaId: loja.id, lojaNome: loja.nome, lojaAccent: loja.accent };
    saveLojistaSessao(s);
    setSessao(s);
  }

  function sair() {
    clearLojistaSessao();
    setSessao(null);
  }

  return (
    <div style={styles.page}>
      <style>{css}</style>
      <div className="shell">
        {!sessao ? (
          <LoginScreen lojas={lojas} carregando={carregandoLojas} onEntrar={entrar} />
        ) : (
          <PainelScreen sessao={sessao} onSair={sair} />
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Login
// ---------------------------------------------------------------------------

function LoginScreen({ lojas, carregando, onEntrar }) {
  const [lojaId, setLojaId] = useState("");
  const [senha, setSenha] = useState("");
  const [erro, setErro] = useState("");

  function handleSubmit(e) {
    e.preventDefault();
    setErro("");

    if (!lojaId) {
      setErro("Selecione sua loja.");
      return;
    }
    if (senha !== SENHA_PADRAO) {
      setErro("Senha incorreta.");
      return;
    }
    const loja = lojas.find((l) => l.id === lojaId);
    onEntrar(loja);
  }

  return (
    <div className="screen login-screen">
      <div className="login-card">
        <div className="login-icon">
          <Store size={26} color="#fff" />
        </div>
        <p className="eyebrow">Praça de Alimentação</p>
        <h1 className="title">Painel da loja</h1>
        <p className="login-sub">
          Selecione sua loja e informe a senha de teste pra acompanhar os
          pedidos que chegarem.
        </p>

        <form onSubmit={handleSubmit} className="login-form">
          <label>
            Loja
            <select value={lojaId} onChange={(e) => setLojaId(e.target.value)} disabled={carregando}>
              <option value="">{carregando ? "Carregando..." : "Selecione..."}</option>
              {lojas.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.nome}
                </option>
              ))}
            </select>
          </label>
          <label>
            Senha
            <div className="senha-row">
              <Lock size={16} />
              <input
                type="password"
                placeholder="Senha de teste"
                value={senha}
                onChange={(e) => setSenha(e.target.value)}
              />
            </div>
          </label>
          {erro && <p className="form-error">{erro}</p>}
          <button className="primary-btn full" type="submit">
            Entrar
          </button>
          <p className="login-hint">Senha de teste: 123456</p>
        </form>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Painel
// ---------------------------------------------------------------------------

function PainelScreen({ sessao, onSair }) {
  const [tickets, setTickets] = useState([]);
  const [carregando, setCarregando] = useState(true);
  const [notificando, setNotificando] = useState({});
  const [avisoSms, setAvisoSms] = useState(null);

  async function carregarTickets() {
    const { data, error } = await supabase
      .from("pedido_tickets")
      .select(
        "id, codigo, status, subtotal, criado_em, pedido_itens(id, nome, quantidade), pedidos(clientes(nome, celular))"
      )
      .eq("loja_id", sessao.lojaId)
      .order("criado_em", { ascending: false });
    if (!error) setTickets(data || []);
    setCarregando(false);
  }

  useEffect(() => {
    carregarTickets();

    const channel = supabase
      .channel(`tickets-loja-${sessao.lojaId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "pedido_tickets", filter: `loja_id=eq.${sessao.lojaId}` },
        () => carregarTickets()
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessao.lojaId]);

  async function avancar(ticket) {
    const novoStatus = nextStatus(ticket.status);
    if (!novoStatus) return;

    await supabase
      .from("pedido_tickets")
      .update({ status: novoStatus, atualizado_em: new Date().toISOString() })
      .eq("id", ticket.id);

    setTickets((prev) =>
      prev.map((t) => (t.id === ticket.id ? { ...t, status: novoStatus } : t))
    );

    if (novoStatus === "Pronto") {
      setNotificando((prev) => ({ ...prev, [ticket.id]: true }));
      try {
        const resp = await fetch("/api/notify-ready", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ticketId: ticket.id }),
        });
        const data = await resp.json();
        if (!resp.ok) {
          setAvisoSms({
            tipo: "erro",
            texto: `Não consegui enviar o SMS pro ticket ${ticket.codigo}: ${data.error || "erro desconhecido"}`,
          });
        } else if (data.skipped) {
          setAvisoSms({
            tipo: "aviso",
            texto: `Ticket ${ticket.codigo}: cliente sem celular cadastrado, SMS não enviado.`,
          });
        } else {
          setAvisoSms({ tipo: "ok", texto: `SMS enviado pro ticket ${ticket.codigo}.` });
        }
      } catch (e) {
        setAvisoSms({ tipo: "erro", texto: "Falha ao contatar o servidor pra enviar o SMS." });
      } finally {
        setNotificando((prev) => ({ ...prev, [ticket.id]: false }));
      }
    }
  }

  return (
    <div className="screen">
      <header className="painel-header">
        <div>
          <p className="eyebrow">Painel da loja</p>
          <h1 className="title" style={{ color: sessao.lojaAccent }}>
            {sessao.lojaNome}
          </h1>
        </div>
        <div className="painel-actions">
          <button className="icon-btn" onClick={carregarTickets} title="Atualizar">
            <RefreshCw size={18} />
          </button>
          <button className="icon-btn" onClick={onSair} title="Trocar loja">
            <LogOut size={18} />
          </button>
        </div>
      </header>

      {avisoSms && (
        <div className={`sms-aviso ${avisoSms.tipo}`}>
          {avisoSms.texto}
          <button onClick={() => setAvisoSms(null)}>×</button>
        </div>
      )}

      {carregando && <p className="empty-note">Carregando pedidos...</p>}

      {!carregando && (
        <div className="kanban-board">
          {STATUS_FLOW.map((status) => {
            const ticketsDaColuna = tickets.filter((t) => t.status === status);
            const conf = STATUS_CONF[status];
            const Icon = conf.icon;
            return (
              <div className="kanban-column" key={status}>
                <div className="kanban-column-header">
                  <span className="kanban-column-title" style={{ color: conf.color }}>
                    <Icon size={15} /> {status}
                  </span>
                  <span className="kanban-column-count">{ticketsDaColuna.length}</span>
                </div>
                <div className="kanban-column-cards">
                  {ticketsDaColuna.length === 0 && (
                    <p className="empty-note small">Nenhum pedido aqui.</p>
                  )}
                  {ticketsDaColuna.map((t) => (
                    <TicketCard
                      key={t.id}
                      ticket={t}
                      accent={status === "Retirado" ? "#D8D2C4" : sessao.lojaAccent}
                      notificando={!!notificando[t.id]}
                      onAvancar={status === "Retirado" ? null : () => avancar(t)}
                    />
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function TicketCard({ ticket, accent, notificando, onAvancar }) {
  const conf = STATUS_CONF[ticket.status] || STATUS_CONF.Recebido;
  const Icon = conf.icon;
  const clienteNome = ticket.pedidos?.clientes?.nome;

  return (
    <div className="ticket" style={{ borderLeftColor: accent }}>
      <div className="ticket-header">
        <div>
          <strong>{ticket.codigo}</strong>
          <div className="ticket-code">{clienteNome ? `Cliente: ${clienteNome}` : "Cliente"}</div>
        </div>
        <span className="status-badge" style={{ color: conf.color, borderColor: conf.color }}>
          <Icon size={13} /> {ticket.status}
        </span>
      </div>
      <div className="ticket-divider" />
      <div className="ticket-items">
        {ticket.pedido_itens.map((i) => (
          <div className="ticket-item" key={i.id}>
            <span>
              {i.quantidade}x {i.nome}
            </span>
          </div>
        ))}
      </div>
      {onAvancar && STATUS_LABEL_NEXT[ticket.status] && (
        <button
          className="primary-btn full"
          style={{ background: accent, marginTop: 12 }}
          onClick={onAvancar}
          disabled={notificando}
        >
          {notificando ? "Enviando SMS..." : STATUS_LABEL_NEXT[ticket.status]}
        </button>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Estilos
// ---------------------------------------------------------------------------

const styles = {
  page: {
    minHeight: "100vh",
    background: "#EFEAE0",
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    fontFamily: "'Inter', sans-serif",
  },
};

const css = `
  @import url('https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@600;700;800&family=Inter:wght@400;500;600;700&family=IBM+Plex+Mono:wght@500;600&display=swap');

  :root {
    --ink: #1B2430;
    --paper: #F7F3EC;
    --mango: #FF8A3D;
    --teal: #157A6E;
    --char: #3A3F3D;
    --line: #D8D2C4;
  }
  * { box-sizing: border-box; }

  .shell { width:100%; background:var(--paper); min-height:100vh; }

  .screen { padding: 20px 18px 60px; position:relative; min-height:100%; }
  @media (min-width:700px) { .screen { padding: 28px clamp(24px,4vw,56px) 60px; } }
  @media (min-width:1200px) { .screen { padding: 36px clamp(40px,6vw,140px) 60px; } }

  .eyebrow { font-size:11px; letter-spacing:.08em; text-transform:uppercase; color:#8A8378; margin:0 0 2px; font-weight:600; }
  .title { font-family:'Barlow Condensed', sans-serif; font-weight:800; font-size:30px; margin:0; color:var(--ink); }

  .login-screen { display:flex; align-items:center; justify-content:center; min-height:100vh; padding:24px 18px; }
  .login-card { max-width:380px; margin:0 auto; text-align:center; }
  .login-icon { width:56px; height:56px; border-radius:16px; background:var(--ink); display:flex; align-items:center; justify-content:center; margin:0 auto 14px; }
  .login-sub { font-size:13px; color:#8A8378; margin:8px 0 22px; line-height:1.5; }
  .login-form { display:flex; flex-direction:column; gap:14px; text-align:left; }
  .login-form label { font-size:12px; font-weight:600; color:var(--char); display:flex; flex-direction:column; gap:6px; }
  .login-form select { border:1.5px solid var(--line); border-radius:12px; padding:12px 14px; font-size:15px; font-family:'Inter'; outline:none; background:#fff; }
  .senha-row { display:flex; align-items:center; gap:8px; border:1.5px solid var(--line); border-radius:12px; padding:12px 14px; color:#8A8378; }
  .senha-row input { border:none; outline:none; flex:1; font-size:15px; font-family:'Inter'; background:transparent; }
  .login-hint { font-size:11px; color:#B9B2A2; text-align:center; margin-top:-4px; }
  .form-error { color:#C23B3B; font-size:12px; margin:-4px 0 0; }

  .painel-header { display:flex; justify-content:space-between; align-items:flex-start; margin-bottom:18px; }
  .painel-actions { display:flex; gap:8px; }
  .icon-btn { border:none; background:#fff; width:38px; height:38px; border-radius:10px; display:flex; align-items:center; justify-content:center; cursor:pointer; color:var(--ink); box-shadow:0 1px 3px rgba(0,0,0,.06); }

  .sms-aviso { display:flex; justify-content:space-between; align-items:center; gap:10px; border-radius:12px; padding:10px 14px; font-size:13px; margin-bottom:16px; }
  .sms-aviso.ok { background:#E4F3EF; color:#0F5C52; }
  .sms-aviso.erro { background:#FBE9E9; color:#9C2B2B; }
  .sms-aviso.aviso { background:#FFF3E2; color:#8A5A12; }
  .sms-aviso button { border:none; background:transparent; font-size:16px; cursor:pointer; color:inherit; }

  .section-label { font-size:12px; text-transform:uppercase; letter-spacing:.06em; color:#8A8378; font-weight:700; margin:6px 0 10px; }

  .kanban-board { display:flex; gap:16px; overflow-x:auto; padding-bottom:10px; align-items:flex-start; }
  .kanban-column {
    flex: 1 1 260px; min-width:260px; max-width:320px; background:#EFE9DD; border-radius:16px;
    padding:12px; display:flex; flex-direction:column; gap:10px; max-height: calc(100vh - 170px);
  }
  .kanban-column-header { display:flex; justify-content:space-between; align-items:center; padding:2px 4px; }
  .kanban-column-title { display:flex; align-items:center; gap:6px; font-size:13px; font-weight:700; text-transform:uppercase; letter-spacing:.03em; }
  .kanban-column-count { background:#fff; border-radius:999px; font-size:12px; font-weight:700; color:var(--char); padding:2px 9px; }
  .kanban-column-cards { display:flex; flex-direction:column; gap:10px; overflow-y:auto; padding:2px; }
  .ticket { background:#fff; border-radius:16px; border:1px solid var(--line); border-left:6px solid var(--mango); padding:14px 16px; }
  .ticket-header { display:flex; justify-content:space-between; align-items:flex-start; }
  .ticket-header strong { font-size:15px; color:var(--ink); }
  .ticket-code { font-family:'IBM Plex Mono'; font-size:12px; color:#8A8378; margin-top:2px; }
  .ticket-divider { position:relative; border-top:2px dashed var(--line); margin:10px 0; }
  .ticket-divider::before, .ticket-divider::after { content:''; position:absolute; top:-7px; width:14px; height:14px; border-radius:50%; background:var(--paper); }
  .ticket-divider::before { left:-16px; }
  .ticket-divider::after { right:-16px; }
  .ticket-items { display:flex; flex-direction:column; gap:6px; }
  .ticket-item { display:flex; justify-content:space-between; font-size:13px; color:var(--char); }

  .status-badge { border:1.5px solid; border-radius:999px; padding:4px 9px; font-size:11px; font-weight:700; display:flex; align-items:center; gap:4px; white-space:nowrap; }

  .primary-btn { background:var(--ink); color:#fff; border:none; border-radius:14px; padding:14px; font-size:14px; font-weight:700; cursor:pointer; }
  .primary-btn:disabled { opacity:.6; cursor:default; }
  .primary-btn.full { width:100%; }

  .empty-note { color:#8A8378; font-size:13px; text-align:center; padding:20px 0; }
  .empty-note.small { padding:10px 0; font-size:12px; }
`;
