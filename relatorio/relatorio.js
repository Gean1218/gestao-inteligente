const supabaseClient = window.supabaseClient;
if (!supabaseClient) {
  throw new Error("Cliente Supabase indisponível. Verifique o carregamento de ../supabase-config.js.");
}

let formatoSelecionado = "PDF";
let ultimoRelatorio = null;
let empreendedorIdAtual = null;
let historicoRelatorios = [];
let graficoMaisVendidos = null;

document.addEventListener("DOMContentLoaded", async () => {
  configurarNavegacao();
  configurarPadroes();
  configurarEventosFormulario();
  renderizarHistorico();

  try {
    empreendedorIdAtual = await carregarEmpreendedor();
    if (!empreendedorIdAtual) return;

    document.getElementById("report-content").classList.remove("hidden");
    document.getElementById("report-init-msg").textContent = "";
    document.getElementById("btn-solicitar").disabled = false;
    try {
      historicoRelatorios = await GestaoService.listarHistoricoRelatorios(
        supabaseClient,
        empreendedorIdAtual
      );
      renderizarHistorico();
    } catch (error) {
      const mensagemHistorico = document.getElementById("historico-msg");
      mensagemHistorico.textContent = `Não foi possível carregar o histórico salvo: ${error.message}`;
      mensagemHistorico.classList.add("err");
    }
    if (window.location.hash === "#historico") trocarTela("view-historico", false);
    else await atualizarVisaoGeral();
  } catch (error) {
    const mensagem = document.getElementById("report-init-msg");
    mensagem.textContent = `Não foi possível carregar sua conta: ${error.message}`;
    mensagem.classList.add("err");
  }
});

async function carregarEmpreendedor() {
  const { data: { session }, error: erroSessao } = await supabaseClient.auth.getSession();
  if (erroSessao) throw erroSessao;
  if (!session) {
    window.location.replace("../Cadastro/index.html");
    return null;
  }

  const { data: { user }, error: erroUsuario } = await supabaseClient.auth.getUser();
  if (erroUsuario) throw erroUsuario;
  if (!user) {
    window.location.replace("../Cadastro/index.html");
    return null;
  }

  const { data: empreendedor, error } = await supabaseClient
    .from("empreendedor")
    .select("id")
    .eq("auth_user_id", user.id)
    .maybeSingle();
  if (error) throw error;
  if (!empreendedor) {
    window.location.replace("../Cadastro/index.html");
    return null;
  }

  return empreendedor.id;
}

async function atualizarVisaoGeral() {
  const mensagem = document.getElementById("dashboard-msg");
  const kpiFaturamento = document.getElementById("kpi-faturamento-realizado");
  const kpiLucro = document.getElementById("kpi-lucro-realizado");
  const kpiCustoVendidos = document.getElementById("kpi-custo-produtos-vendidos");

  try {
    const agora = new Date();
    const inicioMes = new Date(agora.getFullYear(), agora.getMonth(), 1);
    const inicioProximoMes = new Date(agora.getFullYear(), agora.getMonth() + 1, 1);
    const inicioUltimos30Dias = new Date(agora);
    inicioUltimos30Dias.setDate(inicioUltimos30Dias.getDate() - 30);
    const inicioConsulta = new Date(Math.min(inicioMes.getTime(), inicioUltimos30Dias.getTime())).toISOString();
    const [vendasResult, estoqueResult, produtosResult] = await Promise.all([
      supabaseClient
        .from("venda")
        .select("id, data_venda, valor_total")
        .eq("empreendedor_id", empreendedorIdAtual)
        .gte("data_venda", inicioConsulta)
        .lt("data_venda", inicioProximoMes.toISOString()),
      supabaseClient
        .from("estoque_atual")
        .select("produto_id, nome, quantidade, estoque_minimo")
        .eq("empreendedor_id", empreendedorIdAtual),
      supabaseClient
        .from("produto")
        .select("id, nome, preco_custo, preco_venda")
        .eq("empreendedor_id", empreendedorIdAtual)
    ]);

    const erroConsulta = [vendasResult.error, estoqueResult.error, produtosResult.error].find(Boolean);
    if (erroConsulta) throw erroConsulta;

    const vendas = vendasResult.data || [];
    const produtosEstoque = estoqueResult.data || [];
    const produtos = produtosResult.data || [];
    const produtosPorId = new Map(produtos.map((produto) => [produto.id, produto]));
    const idsVendas = vendas.map((venda) => venda.id);
    let itensVendidos = [];
    if (idsVendas.length) {
      const { data, error } = await supabaseClient
        .from("venda_item")
        .select("venda_id, produto_id, quantidade")
        .eq("empreendedor_id", empreendedorIdAtual)
        .in("venda_id", idsVendas);
      if (error) throw error;
      itensVendidos = data || [];
    }

    const idsVendasMes = new Set(vendas
      .filter((venda) => {
        const dataVenda = new Date(venda.data_venda).getTime();
        return dataVenda >= inicioMes.getTime() && dataVenda < inicioProximoMes.getTime();
      })
      .map((venda) => venda.id));
    const idsVendasUltimos30Dias = new Set(vendas
      .filter((venda) => {
        const dataVenda = new Date(venda.data_venda).getTime();
        return dataVenda >= inicioUltimos30Dias.getTime() && dataVenda < agora.getTime();
      })
      .map((venda) => venda.id));
    const vendasMes = vendas.filter((venda) => idsVendasMes.has(venda.id));
    const itensMes = itensVendidos.filter((item) => idsVendasMes.has(item.venda_id));
    const itensUltimos30Dias = itensVendidos.filter((item) => idsVendasUltimos30Dias.has(item.venda_id));

    if (produtosEstoque.some((produto) => !produtosPorId.has(produto.produto_id))) {
      throw new Error("Não foi possível localizar os preços de um ou mais produtos em estoque.");
    }
    if (itensMes.some((item) => !produtosPorId.has(item.produto_id))) {
      throw new Error("Não foi possível localizar o custo de um ou mais produtos vendidos.");
    }

    const faturamentoRealizado = vendasMes.reduce(
      (total, venda) => total + Number(venda.valor_total || 0),
      0
    );
    const custoProdutosVendidos = itensMes.reduce(
      (total, item) => total + Number(item.quantidade || 0)
        * Number(produtosPorId.get(item.produto_id).preco_custo || 0),
      0
    );
    const lucroRealizado = faturamentoRealizado - custoProdutosVendidos;

    kpiFaturamento.textContent = formatarMoeda(faturamentoRealizado);
    kpiLucro.textContent = formatarMoeda(lucroRealizado);
    kpiCustoVendidos.textContent = formatarMoeda(custoProdutosVendidos);
    renderizarAlertasEstoque(produtosEstoque, produtosPorId, itensUltimos30Dias);
    await renderizarMaisVendidos(itensMes, produtosPorId);
    renderizarPrevisaoEstoque(produtosEstoque, itensUltimos30Dias);
    mensagem.textContent = "";
    mensagem.classList.remove("err");
  } catch (error) {
    kpiFaturamento.textContent = "—";
    kpiLucro.textContent = "—";
    kpiCustoVendidos.textContent = "—";
    preencherListaInsight("alertas-estoque-lista", [], "Dados indisponíveis.");
    preencherListaInsight("estoque-parado-lista", [], "Dados indisponíveis.");
    mostrarMensagemGrafico("Dados indisponíveis.");
    preencherListaInsight("previsao-ruptura-lista", [], "Dados indisponíveis.");
    mensagem.textContent = `Não foi possível carregar a visão geral: ${error.message}`;
    mensagem.classList.add("err");
  }
}

function formatarMoeda(valor) {
  return valor.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function preencherListaInsight(id, itens, textoVazio, renderizarItem, limite = 4) {
  const lista = document.getElementById(id);
  lista.replaceChildren();

  if (!itens.length) {
    const vazio = document.createElement("li");
    vazio.className = "insight-empty";
    vazio.textContent = textoVazio;
    lista.append(vazio);
    return;
  }

  itens.slice(0, limite).forEach((item, indice) => lista.append(renderizarItem(item, indice)));
  if (itens.length > limite) {
    const mais = document.createElement("li");
    mais.className = "insight-more";
    mais.textContent = `E mais ${itens.length - limite} produto(s).`;
    lista.append(mais);
  }
}

function criarLinhaInsight(nome, detalhe) {
  const linha = document.createElement("li");
  const titulo = document.createElement("strong");
  const descricao = document.createElement("span");
  titulo.textContent = nome;
  descricao.textContent = detalhe;
  linha.append(titulo, descricao);
  return linha;
}

function renderizarAlertasEstoque(produtosEstoque, produtosPorId, itensUltimos30Dias) {
  const estoqueCritico = produtosEstoque
    .filter((produto) => Number(produto.quantidade || 0) <= Number(produto.estoque_minimo || 0))
    .sort((a, b) => Number(a.quantidade || 0) - Number(b.quantidade || 0));
  preencherListaInsight(
    "alertas-estoque-lista",
    estoqueCritico,
    "Nenhum produto está no estoque crítico.",
    (produto) => criarLinhaInsight(
      produto.nome,
      `${Number(produto.quantidade || 0)} un. em estoque · mínimo ${Number(produto.estoque_minimo || 0)} un.`
    )
  );

  const produtosVendidos = new Set(itensUltimos30Dias.map((item) => item.produto_id));
  const estoqueParado = produtosEstoque
    .filter((produto) => Number(produto.quantidade || 0) > 0 && !produtosVendidos.has(produto.produto_id))
    .sort((a, b) => {
      const valorA = Number(a.quantidade || 0) * Number(produtosPorId.get(a.produto_id).preco_custo || 0);
      const valorB = Number(b.quantidade || 0) * Number(produtosPorId.get(b.produto_id).preco_custo || 0);
      return valorB - valorA;
    });
  preencherListaInsight(
    "estoque-parado-lista",
    estoqueParado,
    "Nenhum produto com estoque positivo está sem vendas nos últimos 30 dias.",
    (produto) => {
      const cadastro = produtosPorId.get(produto.produto_id);
      const valorParado = Number(produto.quantidade || 0) * Number(cadastro.preco_custo || 0);
      return criarLinhaInsight(
        produto.nome,
        `${Number(produto.quantidade || 0)} un. · ${formatarMoeda(valorParado)} em produtos parados`
      );
    },
    3
  );
}

async function renderizarMaisVendidos(itensMes, produtosPorId) {
  const quantidadePorProduto = new Map();
  itensMes.forEach((item) => {
    quantidadePorProduto.set(
      item.produto_id,
      (quantidadePorProduto.get(item.produto_id) || 0) + Number(item.quantidade || 0)
    );
  });

  const topCinco = [...quantidadePorProduto.entries()]
    .map(([produtoId, quantidade]) => ({
      nome: produtosPorId.get(produtoId)?.nome || "Produto não encontrado",
      quantidade
    }))
    .sort((a, b) => b.quantidade - a.quantidade)
    .slice(0, 5);
  if (!window.ApexCharts) {
    mostrarMensagemGrafico("O gráfico não carregou. Verifique sua conexão e atualize a página.");
    console.error("ApexCharts não foi carregado.");
    return;
  }

  const opcoes = {
    chart: {
      type: "bar",
      height: Math.max(180, topCinco.length * 48),
      toolbar: { show: false },
      animations: { enabled: false },
      foreColor: "#a9b4c8",
      fontFamily: "system-ui, -apple-system, Segoe UI, sans-serif"
    },
    noData: {
      text: "Nenhuma venda registrada neste mês.",
      align: "center",
      verticalAlign: "middle",
      style: { color: "#a9b4c8", fontSize: "13px" }
    },
    series: [{ name: "Unidades", data: topCinco.map((produto) => produto.quantidade) }],
    colors: ["#5fd39a"],
    plotOptions: { bar: { horizontal: true, barHeight: "58%", borderRadius: 4 } },
    dataLabels: {
      enabled: true,
      formatter: (valor) => `${valor} un.`,
      style: { colors: ["#f3f6fc"] }
    },
    xaxis: {
      categories: topCinco.map((produto) => produto.nome),
      labels: { show: false },
      axisBorder: { show: false },
      axisTicks: { show: false }
    },
    yaxis: { labels: { maxWidth: 140, style: { colors: ["#f3f6fc"] } } },
    grid: { show: false, padding: { left: 4, right: 20 } },
    tooltip: { y: { formatter: (valor) => `${valor} un.` } },
    responsive: [{
      breakpoint: 560,
      options: { yaxis: { labels: { maxWidth: 100 } } }
    }]
  };

  try {
    if (graficoMaisVendidos) {
      await graficoMaisVendidos.updateOptions(opcoes);
    } else {
      const container = document.getElementById("top-produtos-grafico");
      container.replaceChildren();
      graficoMaisVendidos = new window.ApexCharts(container, opcoes);
      await graficoMaisVendidos.render();
    }
  } catch (error) {
    mostrarMensagemGrafico("Não foi possível exibir o gráfico.");
    console.error("Erro ao renderizar o gráfico de produtos mais vendidos:", error);
  }
}

function mostrarMensagemGrafico(texto) {
  if (graficoMaisVendidos) {
    graficoMaisVendidos.destroy();
    graficoMaisVendidos = null;
  }
  document.getElementById("top-produtos-grafico").textContent = texto;
}

function renderizarPrevisaoEstoque(produtosEstoque, itensUltimos30Dias) {
  const quantidadeVendida = new Map();
  itensUltimos30Dias.forEach((item) => {
    quantidadeVendida.set(
      item.produto_id,
      (quantidadeVendida.get(item.produto_id) || 0) + Number(item.quantidade || 0)
    );
  });

  const previsoes = produtosEstoque
    .map((produto) => {
      const mediaDiaria = (quantidadeVendida.get(produto.produto_id) || 0) / 30;
      const quantidadeAtual = Number(produto.quantidade || 0);
      if (mediaDiaria <= 0 || quantidadeAtual <= 0) return null;

      const diasRestantes = Math.ceil(quantidadeAtual / mediaDiaria);
      if (diasRestantes > 7) return null;

      return {
        nome: produto.nome,
        diasRestantes,
        quantidadeSugerida: Math.max(1, Math.ceil(mediaDiaria * 7 - quantidadeAtual))
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.diasRestantes - b.diasRestantes);

  preencherListaInsight(
    "previsao-ruptura-lista",
    previsoes,
    itensUltimos30Dias.length
      ? "Nenhum produto deve atingir o mínimo nos próximos 7 dias."
      : "Sem vendas recentes suficientes para estimar a reposição.",
    (previsao) => criarLinhaInsight(
      previsao.nome,
      `Pode acabar em ${previsao.diasRestantes} dia(s) · sugestão: comprar ${previsao.quantidadeSugerida} un.`
    ),
    3
  );
}

function configurarNavegacao() {
  document.querySelectorAll(".nav button").forEach((botao) => {
    botao.addEventListener("click", () => {
      if (botao.dataset.location) {
        window.location.href = botao.dataset.location;
      } else if (botao.dataset.target) {
        trocarTela(botao.dataset.target);
      }
    });
  });
}

function trocarTela(targetId, atualizarHash = true) {
  document.querySelectorAll(".view").forEach((view) => view.classList.add("hidden"));
  document.getElementById(targetId).classList.remove("hidden");

  document.querySelectorAll(".nav button").forEach((botao) => {
    botao.classList.toggle("active", botao.dataset.target === targetId);
  });

  if (atualizarHash) {
    const hash = targetId === "view-historico" ? "#historico" : "#relatorios";
    window.history.replaceState(null, "", hash);
  }
  window.scrollTo(0, 0);
  if (targetId === "view-relatorios" && empreendedorIdAtual) atualizarVisaoGeral();
}

function configurarPadroes() {
  const hoje = new Date();
  const primeiroDia = new Date(hoje.getFullYear(), hoje.getMonth(), 1);
  document.getElementById("data-inicio").value = dataParaInput(primeiroDia);
  document.getElementById("data-fim").value = dataParaInput(hoje);
  atualizarCamposPeriodo();
}

function dataParaInput(data) {
  const ano = data.getFullYear();
  const mes = String(data.getMonth() + 1).padStart(2, "0");
  const dia = String(data.getDate()).padStart(2, "0");
  return `${ano}-${mes}-${dia}`;
}

function atualizarCamposPeriodo() {
  const estoque = document.getElementById("tipo-relatorio").value === "estoque";
  const inicio = document.getElementById("data-inicio");
  document.getElementById("grupo-data-inicio").classList.toggle("hidden", estoque);
  inicio.required = !estoque;
  document.getElementById("rotulo-data-fim").textContent = estoque ? "Data da posição" : "Data Final";
  document.getElementById("ajuda-periodo").textContent = estoque
    ? "O saldo será reconstruído até o fim desta data, usando compras e movimentações registradas."
    : "";
}

function configurarEventosFormulario() {
  document.querySelectorAll("[data-formato]").forEach((botao) => {
    botao.addEventListener("click", (evento) => {
      document.querySelectorAll("[data-formato]").forEach((item) => item.setAttribute("aria-pressed", "false"));
      evento.currentTarget.setAttribute("aria-pressed", "true");
      formatoSelecionado = evento.currentTarget.dataset.formato;
    });
  });

  document.getElementById("tipo-relatorio").addEventListener("change", atualizarCamposPeriodo);

  document.getElementById("form-relatorio").addEventListener("submit", async (evento) => {
    evento.preventDefault();
    await processarRelatorio();
  });

  document.getElementById("btn-baixar").addEventListener("click", () => {
    if (ultimoRelatorio) baixarArquivo(ultimoRelatorio);
  });
}

async function processarRelatorio() {
  const tipo = document.getElementById("tipo-relatorio").value;
  const fim = document.getElementById("data-fim").value;
  const inicio = tipo === "estoque" ? fim : document.getElementById("data-inicio").value;
  const msgBox = document.getElementById("msg");

  if (!empreendedorIdAtual) {
    msgBox.innerHTML = '<span class="err">Não foi possível identificar seu cadastro.</span>';
    return;
  }
  if (!tipo) {
    msgBox.innerHTML = '<span class="err">Selecione o tipo de relatório.</span>';
    return;
  }
  if (!fim || (tipo !== "estoque" && !inicio)) {
    msgBox.innerHTML = '<span class="err">Informe as datas do relatório.</span>';
    return;
  }

  msgBox.innerHTML = '<span style="color: var(--azu);">Consultando banco de dados e gerando arquivo...</span>';
  let dados;

  try {
    dados = await GestaoService.obterDadosRelatorio(
      supabaseClient,
      empreendedorIdAtual,
      tipo,
      inicio,
      fim
    );
  } catch (error) {
    msgBox.innerHTML = `<span class="err">Não foi possível consultar o banco: ${error.message}</span>`;
    return;
  }

  const ext = formatoSelecionado === "PDF" ? "pdf" : "csv";
  const nomeArq = tipo === "estoque"
    ? `relatorio_estoque_em_${fim}.${ext}`
    : `relatorio_${tipo}_${inicio}_a_${fim}.${ext}`;

  ultimoRelatorio = { tipo, formato: formatoSelecionado, nomeArquivo: nomeArq, dados };

  document.getElementById("resultado-container").classList.remove("hidden");
  document.getElementById("resumo-arquivo-nome").textContent = nomeArq;

  renderizarTabela(ultimoRelatorio);
  try {
    const registro = await GestaoService.registrarRelatorio(
      supabaseClient,
      empreendedorIdAtual,
      tipo,
      inicio,
      fim,
      formatoSelecionado
    );
    historicoRelatorios.unshift(registro);
    renderizarHistorico();
    msgBox.innerHTML = '<span class="suc">Relatório gerado e salvo no histórico da conta.</span>';
    document.getElementById("historico-msg").textContent = "";
    document.getElementById("historico-msg").classList.remove("err");
  } catch (error) {
    msgBox.innerHTML = `<span class="err">Relatório gerado, mas não foi possível salvar o histórico: ${escaparHtml(error.message)}</span>`;
    document.getElementById("historico-msg").textContent = `Não foi possível salvar este relatório: ${error.message}`;
    document.getElementById("historico-msg").classList.add("err");
  }
}

function renderizarTabela(relatorio) {
  const thead = document.querySelector("#tabela-dados thead");
  const tbody = document.querySelector("#tabela-dados tbody");
  thead.innerHTML = "";
  tbody.innerHTML = "";

  if (relatorio.dados.length === 0) {
    tbody.innerHTML = '<tr><td colspan="4">Nenhum registro no período.</td></tr>';
    return;
  }

  if (relatorio.tipo === "vendas") {
    thead.innerHTML = "<tr><th>Data</th><th>Produto</th><th>Valor</th></tr>";
    tbody.innerHTML = relatorio.dados.map((venda) =>
      `<tr><td>${venda.data}</td><td>${escaparHtml(venda.produto)}</td><td>R$ ${venda.valor.toFixed(2)}</td></tr>`
    ).join("");
  } else if (relatorio.tipo === "financeiro") {
    thead.innerHTML = "<tr><th>Data</th><th>Tipo</th><th>Valor</th></tr>";
    tbody.innerHTML = relatorio.dados.map((financeiro) =>
      `<tr><td>${financeiro.data}</td><td>${financeiro.tipo}</td><td>R$ ${financeiro.valor.toFixed(2)}</td></tr>`
    ).join("");
  } else {
    thead.innerHTML = "<tr><th>Item</th><th>Categoria</th><th>Qtd</th></tr>";
    tbody.innerHTML = relatorio.dados.map((estoque) =>
      `<tr><td>${estoque.item}</td><td>${estoque.categoria}</td><td>${estoque.quantidade}</td></tr>`
    ).join("");
  }
}

function escaparHtml(valor) {
  return String(valor).replace(/[&<>"']/g, (caractere) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[caractere]);
}

function dataParaExibicao(valor) {
  const [ano, mes, dia] = String(valor || "").slice(0, 10).split("-");
  return ano && mes && dia ? `${dia}/${mes}/${ano}` : "—";
}

function renderizarHistorico() {
  const tbody = document.getElementById("historico-tbody");
  if (!historicoRelatorios.length) {
    tbody.innerHTML = '<tr><td colspan="5">Nenhum relatório salvo na conta.</td></tr>';
    return;
  }

  tbody.innerHTML = historicoRelatorios.map((historico) => `
    <tr>
      <td><strong>${escaparHtml(String(historico.id || "").slice(0, 8) || "—")}</strong></td>
      <td>${escaparHtml(String(historico.tipo || "").toUpperCase())}</td>
      <td>${dataParaExibicao(historico.periodo_inicio)} a ${dataParaExibicao(historico.periodo_fim)}</td>
      <td>${escaparHtml(historico.formato || "")}</td>
      <td>${escaparHtml(historico.status || "")}</td>
    </tr>
  `).join("");
}

function baixarArquivo(relatorio) {
  if (relatorio.formato === "CSV") {
    const headers = Object.keys(relatorio.dados[0] || {});
    const linhas = relatorio.dados.map((linha) => headers.map((header) => `"${linha[header]}"`).join(";"));
    const blob = new Blob(["\uFEFF" + [headers.join(";"), ...linhas].join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = relatorio.nomeArquivo;
    link.click();
    URL.revokeObjectURL(url);
  } else {
    window.print();
  }
}
