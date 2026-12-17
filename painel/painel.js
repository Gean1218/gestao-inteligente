const supabaseClient = window.supabaseClient;
if (!supabaseClient) {
  throw new Error("Cliente Supabase indisponível. Verifique o carregamento de ../supabase-config.js.");
}

let empreendedorIdAtual = null;
let canalAtualizacoes = null;
let timerAtualizacao = null;

document.addEventListener("DOMContentLoaded", async () => {
  configurarNavegacao();
  configurarDesconexao();
  configurarAtualizacaoAoRetornar();
  await atualizarDashboard();
});

function configurarDesconexao() {
  const botaoSair = document.getElementById("btn-sair");
  if (!botaoSair) return;

  botaoSair.addEventListener("click", async () => {
    if (!confirm("Deseja sair da sua conta?")) return;

    botaoSair.disabled = true;
    botaoSair.textContent = "Saindo...";

    const { error } = await supabaseClient.auth.signOut();
    if (error) {
      botaoSair.disabled = false;
      botaoSair.textContent = "Sair da conta";
      alert(`Não foi possível sair da conta: ${error.message}`);
      return;
    }

    window.location.href = "../Cadastro/index.html";
  });
}

function configurarNavegacao() {
  const trocarTela = (targetId) => {
    document.querySelectorAll(".view").forEach(v => v.classList.add("hidden"));
    document.getElementById(targetId).classList.remove("hidden");

    document.querySelectorAll(".nav button").forEach(b => {
      b.classList.toggle("active", b.dataset.target === targetId);
    });
    window.scrollTo(0, 0);
  };

  document.querySelectorAll(".nav button, .menu-app-item").forEach(btn => {
    btn.addEventListener("click", () => {
      if (btn.dataset.location) {
        window.location.href = btn.dataset.location;
      } else if (btn.dataset.target) {
        trocarTela(btn.dataset.target);
      }
    });
  });
}

async function atualizarDashboard() {
  const nomeEmpresa = document.getElementById("nome-empresa");
  const mensagem = document.getElementById("dashboard-msg");
  const kpiVendas = document.getElementById("kpi-vendas");
  const kpiFinanceiro = document.getElementById("kpi-financeiro");
  const kpiEstoque = document.getElementById("kpi-estoque");

  try {
    const { data: { session }, error: erroSessao } = await supabaseClient.auth.getSession();
    if (erroSessao) throw erroSessao;
    if (!session) {
      window.location.replace("../Cadastro/index.html");
      return;
    }

    const { data: { user }, error: erroAutenticacao } = await supabaseClient.auth.getUser();
    if (erroAutenticacao) throw erroAutenticacao;
    if (!user) {
      window.location.replace("../Cadastro/index.html");
      return;
    }

    const { data: empreendedor, error: erroPerfil } = await supabaseClient
      .from("empreendedor")
      .select("id, nome, nome_negocio")
      .eq("auth_user_id", user.id)
      .maybeSingle();
    if (erroPerfil) throw erroPerfil;
    if (!empreendedor) {
      window.location.replace("../Cadastro/index.html");
      return;
    }

    empreendedorIdAtual = empreendedor.id;
    acompanharAtualizacoes(empreendedor.id);
    nomeEmpresa.textContent = empreendedor.nome_negocio || empreendedor.nome || "Meu negócio";

    const resumo = await GestaoService.obterResumoPainel(supabaseClient, empreendedor.id);
    kpiVendas.textContent = resumo.faturamento.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
    kpiFinanceiro.textContent = resumo.saldoFinanceiro.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
    kpiEstoque.textContent = `${resumo.quantidadeEstoque} un.`;
    mensagem.textContent = "";
    mensagem.classList.remove("err");
  } catch (error) {
    kpiVendas.textContent = "—";
    kpiFinanceiro.textContent = "—";
    kpiEstoque.textContent = "—";
    mensagem.textContent = `Não foi possível carregar os dados do painel: ${error.message}`;
    mensagem.classList.add("err");
  }
}

function acompanharAtualizacoes(empreendedorId) {
  if (canalAtualizacoes) return;

  const atualizar = () => agendarAtualizacaoDashboard();
  canalAtualizacoes = supabaseClient
    .channel(`painel-dados-${empreendedorId}`)
    .on("postgres_changes", {
      event: "*",
      schema: "public",
      table: "produto",
      filter: `empreendedor_id=eq.${empreendedorId}`
    }, atualizar)
    .on("postgres_changes", {
      event: "*",
      schema: "public",
      table: "movimentacao_estoque",
      filter: `empreendedor_id=eq.${empreendedorId}`
    }, atualizar)
    .on("postgres_changes", {
      event: "*",
      schema: "public",
      table: "venda",
      filter: `empreendedor_id=eq.${empreendedorId}`
    }, atualizar)
    .on("postgres_changes", {
      event: "*",
      schema: "public",
      table: "venda_item",
      filter: `empreendedor_id=eq.${empreendedorId}`
    }, atualizar)
    .subscribe((status) => {
      if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
        const mensagem = document.getElementById("dashboard-msg");
        mensagem.textContent = "Atualização em tempo real indisponível; os dados serão atualizados ao retornar ao painel.";
        mensagem.classList.add("err");
      }
    });
}

function agendarAtualizacaoDashboard() {
  if (timerAtualizacao) clearTimeout(timerAtualizacao);
  timerAtualizacao = setTimeout(() => {
    timerAtualizacao = null;
    atualizarDashboard();
  }, 300);
}

function configurarAtualizacaoAoRetornar() {
  const atualizarSeVisivel = () => {
    if (empreendedorIdAtual && document.visibilityState === "visible") {
      agendarAtualizacaoDashboard();
    }
  };

  window.addEventListener("focus", atualizarSeVisivel);
  window.addEventListener("pageshow", atualizarSeVisivel);
  document.addEventListener("visibilitychange", atualizarSeVisivel);
}
