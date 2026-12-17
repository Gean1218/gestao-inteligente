(function (root, factory) {
  const service = factory();
  if (typeof module === "object" && module.exports) module.exports = service;
  else root.GestaoService = service;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const tiposMovimentacao = { Entrada: "entrada", Venda: "saida", Ajuste: "ajuste" };
  const motivosAjuste = [
    "Furto",
    "Produto defeituoso",
    "Perda ou avaria",
    "Produto vencido",
    "Contagem de inventário",
    "Outro"
  ];

  function exigirEmpreendedor(empreendedorId) {
    if (!empreendedorId) throw new Error("Não foi possível identificar o negócio.");
  }

  async function listarEstoque(client, empreendedorId) {
    exigirEmpreendedor(empreendedorId);
    const [estoque, produtos] = await Promise.all([
      client
        .from("estoque_atual")
        .select("produto_id, nome, quantidade, estoque_minimo")
        .eq("empreendedor_id", empreendedorId)
        .order("nome"),
      client
        .from("produto")
        .select("id, preco_venda, preco_custo, categoria_id")
        .eq("empreendedor_id", empreendedorId)
        .eq("ativo", true)
    ]);
    if (estoque.error) throw estoque.error;
    if (produtos.error) throw produtos.error;

    const produtoPorId = new Map((produtos.data || []).map((produto) => [produto.id, produto]));
    return (estoque.data || []).map((produtoEstoque) => {
      const produto = produtoPorId.get(produtoEstoque.produto_id);
      return {
        id: produtoEstoque.produto_id,
        nome: produtoEstoque.nome,
        unidade: "un",
        saldo: Number(produtoEstoque.quantidade || 0),
        minimo: Number(produtoEstoque.estoque_minimo || 0),
        precoVenda: Number(produto?.preco_venda || 0),
        precoCusto: Number(produto?.preco_custo || 0),
        categoriaId: produto?.categoria_id || null
      };
    });
  }

  async function registrarCompra(client, empreendedorId, fornecedorId, itensInformados) {
    exigirEmpreendedor(empreendedorId);
    const fornecedorIdLimpo = String(fornecedorId || "").trim() || null;
    if (!Array.isArray(itensInformados) || !itensInformados.length) {
      throw new Error("Adicione ao menos um produto à compra.");
    }

    const produtosUsados = new Set();
    const itens = itensInformados.map((item, indice) => {
      const produtoId = String(item.produtoId || "").trim();
      const quantidade = Number(item.quantidade);
      const precoUnitarioInformado = item.precoUnitario;
      const precoUnitario = precoUnitarioInformado === ""
        || precoUnitarioInformado === null
        || precoUnitarioInformado === undefined
        ? NaN
        : Number(precoUnitarioInformado);
      const precoUnitarioCentavos = Math.round(precoUnitario * 100);
      if (!produtoId) throw new Error(`Selecione o produto da linha ${indice + 1}.`);
      if (produtosUsados.has(produtoId)) {
        throw new Error("Cada produto deve aparecer apenas uma vez na compra.");
      }
      if (!Number.isInteger(quantidade) || quantidade < 1) {
        throw new Error("A quantidade deve ser um número inteiro maior que zero.");
      }
      if (!Number.isFinite(precoUnitarioCentavos) || precoUnitarioCentavos < 0) {
        throw new Error("Informe um custo unitário válido e maior ou igual a zero.");
      }
      produtosUsados.add(produtoId);
      return {
        produto_id: produtoId,
        quantidade,
        custo_unitario: precoUnitarioCentavos / 100
      };
    });

    const { data, error } = await client.rpc("registrar_compra", {
      p_empreendedor_id: empreendedorId,
      p_fornecedor_id: fornecedorIdLimpo,
      p_itens: itens
    });
    if (error) throw error;
    return data;
  }

  async function listarHistoricoEstoque(client, empreendedorId, limite = 200) {
    exigirEmpreendedor(empreendedorId);
    const [movimentacoesResult, produtosResult, comprasResult] = await Promise.all([
      client
        .from("movimentacao_estoque")
        .select("id, produto_id, tipo, quantidade, observacao, saldo_anterior, saldo_novo, data_movimentacao")
        .eq("empreendedor_id", empreendedorId)
        .order("data_movimentacao", { ascending: false })
        .limit(limite),
      client
        .from("produto")
        .select("id, nome")
        .eq("empreendedor_id", empreendedorId),
      client
        .from("compra")
        .select("id, fornecedor_id, valor_total, data_compra")
        .eq("empreendedor_id", empreendedorId)
        .order("data_compra", { ascending: false })
        .limit(limite)
    ]);
    if (movimentacoesResult.error) throw movimentacoesResult.error;
    if (produtosResult.error) throw produtosResult.error;
    if (comprasResult.error) throw comprasResult.error;

    const compras = comprasResult.data || [];
    const idsCompras = compras.map((compra) => compra.id);
    let itensCompra = [];
    let fornecedores = [];
    if (idsCompras.length) {
      const idsFornecedores = [...new Set(compras.map((compra) => compra.fornecedor_id).filter(Boolean))];
      const resultados = await Promise.all([
        client
          .from("compra_item")
          .select("id, compra_id, produto_id, quantidade, custo_unitario, subtotal, data_compra")
          .eq("empreendedor_id", empreendedorId)
          .in("compra_id", idsCompras)
          .order("data_compra", { ascending: false })
          .limit(limite),
        idsFornecedores.length
          ? client
            .from("fornecedor")
            .select("id, nome")
            .eq("empreendedor_id", empreendedorId)
            .in("id", idsFornecedores)
          : Promise.resolve({ data: [], error: null })
      ]);
      if (resultados[0].error) throw resultados[0].error;
      if (resultados[1].error) throw resultados[1].error;
      itensCompra = resultados[0].data || [];
      fornecedores = resultados[1].data || [];
    }

    const nomes = new Map((produtosResult.data || []).map((produto) => [produto.id, produto.nome]));
    const nomesFornecedores = new Map(fornecedores.map((fornecedor) => [fornecedor.id, fornecedor.nome]));
    const comprasPorId = new Map(compras.map((compra) => [compra.id, {
      ...compra,
      fornecedorNome: nomesFornecedores.get(compra.fornecedor_id) || "Fornecedor não informado"
    }]));
    const movimentacoes = (movimentacoesResult.data || []).map((movimentacao) => ({
      ...movimentacao,
      produtoNome: nomes.get(movimentacao.produto_id) || "Produto removido",
      compra: null,
      compraItem: null
    }));
    const historicoCompras = itensCompra.map((item) => ({
      id: item.id,
      produto_id: item.produto_id,
      tipo: "compra",
      quantidade: Number(item.quantidade),
      saldo_anterior: null,
      saldo_novo: null,
      data_movimentacao: comprasPorId.get(item.compra_id)?.data_compra || null,
      produtoNome: nomes.get(item.produto_id) || "Produto removido",
      compra: comprasPorId.get(item.compra_id) || null,
      compraItem: item
    }));

    return [...movimentacoes, ...historicoCompras]
      .sort((a, b) => new Date(b.data_movimentacao || 0) - new Date(a.data_movimentacao || 0))
      .slice(0, limite);
  }

  async function desfazerVenda(client, vendaId) {
    const { error: erroItens } = await client
      .from("venda_item")
      .delete()
      .eq("venda_id", vendaId);
    const { error: erroVenda } = await client
      .from("venda")
      .delete()
      .eq("id", vendaId);
    const erros = [erroItens, erroVenda].filter(Boolean).map((error) => error.message);
    if (erros.length) {
      throw new Error(`Falha ao desfazer os dados incompletos da venda: ${erros.join("; ")}`);
    }
  }

  async function registrarMovimentacao(client, empreendedorId, operacao, itensInformados, opcoes = {}) {
    exigirEmpreendedor(empreendedorId);
    if (!Object.prototype.hasOwnProperty.call(tiposMovimentacao, operacao)) {
      throw new Error("Tipo de movimentação inválido.");
    }
    if (!Array.isArray(itensInformados) || !itensInformados.length) {
      throw new Error("Adicione ao menos um produto à movimentação.");
    }

    const observacaoInformada = String(opcoes.observacao || "").trim();
    if (observacaoInformada.length > 120) throw new Error("A observação deve ter no máximo 120 caracteres.");

    let observacao = observacaoInformada;
    if (operacao === "Ajuste") {
      if (!motivosAjuste.includes(opcoes.motivoAjuste)) {
        throw new Error("Selecione um motivo válido para o ajuste.");
      }
      const detalhe = String(opcoes.detalheAjuste || "").trim();
      if (opcoes.motivoAjuste === "Outro" && !detalhe) {
        throw new Error("Descreva o motivo do ajuste.");
      }
      if (detalhe.length > 120) throw new Error("O detalhe deve ter no máximo 120 caracteres.");
      observacao = `Ajuste: ${opcoes.motivoAjuste}${detalhe ? ` - ${detalhe}` : ""}`;
    }

    const produtos = await listarEstoque(client, empreendedorId);
    const porId = new Map(produtos.map((produto) => [String(produto.id), produto]));
    const idsUsados = new Set();
    const itens = itensInformados.map((item, indice) => {
      const produto = porId.get(String(item.produtoId));
      const quantidade = Number(item.quantidade);
      if (!produto) throw new Error(`Produto não encontrado na linha ${indice + 1}.`);
      if (idsUsados.has(String(produto.id))) {
        throw new Error(`${produto.nome} aparece mais de uma vez. Use uma linha por produto.`);
      }
      if (!Number.isInteger(quantidade) || quantidade < (operacao === "Ajuste" ? 0 : 1)) {
        throw new Error(operacao === "Ajuste"
          ? "O saldo final deve ser um número inteiro igual ou maior que zero."
          : "A quantidade deve ser um número inteiro maior que zero.");
      }
      if (operacao === "Venda" && quantidade > produto.saldo) {
        throw new Error(`Estoque insuficiente para ${produto.nome}. Disponível: ${produto.saldo} un.`);
      }
      idsUsados.add(String(produto.id));
      return { produto, quantidade };
    });

    const valorTotalCentavos = itens.reduce(
      (total, item) => total + Math.round(item.quantidade * item.produto.precoVenda * 100),
      0
    );
    let vendaId = null;
    let vendaConcluida = false;

    try {
      if (operacao === "Venda") {
        const { data: venda, error: erroVenda } = await client
          .from("venda")
          .insert({ empreendedor_id: empreendedorId, valor_total: valorTotalCentavos / 100 })
          .select("id")
          .single();
        if (erroVenda) throw erroVenda;
        vendaId = venda.id;

        const { error: erroItens } = await client
          .from("venda_item")
          .insert(itens.map(({ produto, quantidade }) => ({
            empreendedor_id: empreendedorId,
            venda_id: vendaId,
            produto_id: produto.id,
            quantidade,
            preco_unitario: produto.precoVenda
          })));
        if (erroItens) throw erroItens;
      }

      const { error: erroMovimentacoes } = await client
        .from("movimentacao_estoque")
        .insert(itens.map(({ produto, quantidade }) => ({
          empreendedor_id: empreendedorId,
          produto_id: produto.id,
          tipo: tiposMovimentacao[operacao],
          quantidade,
          observacao
        })));
      if (erroMovimentacoes) throw erroMovimentacoes;
      vendaConcluida = true;
    } catch (error) {
      if (vendaId && !vendaConcluida) {
        try {
          await desfazerVenda(client, vendaId);
        } catch (erroLimpeza) {
          throw new Error(`${error.message}. ${erroLimpeza.message}`);
        }
      }
      throw error;
    }

    return {
      valorTotal: valorTotalCentavos / 100,
      itens: itens.map(({ produto, quantidade }) => ({ nome: produto.nome, quantidade }))
    };
  }

  async function obterResumoPainel(client, empreendedorId) {
    exigirEmpreendedor(empreendedorId);
    const agora = new Date();
    const inicioMes = new Date(agora.getFullYear(), agora.getMonth(), 1);
    const inicioProximoMes = new Date(agora.getFullYear(), agora.getMonth() + 1, 1);
    const [vendasResult, estoqueResult, produtosResult] = await Promise.all([
      client
        .from("venda")
        .select("id, data_venda, valor_total")
        .eq("empreendedor_id", empreendedorId)
        .gte("data_venda", inicioMes.toISOString())
        .lt("data_venda", inicioProximoMes.toISOString()),
      client
        .from("estoque_atual")
        .select("quantidade")
        .eq("empreendedor_id", empreendedorId),
      client
        .from("produto")
        .select("id, preco_custo")
        .eq("empreendedor_id", empreendedorId)
    ]);

    const erroConsulta = [vendasResult.error, estoqueResult.error, produtosResult.error].find(Boolean);
    if (erroConsulta) throw erroConsulta;
    const vendas = vendasResult.data || [];
    const produtosPorId = new Map((produtosResult.data || []).map((produto) => [produto.id, produto]));
    let itensVendidos = [];
    if (vendas.length) {
      const { data, error } = await client
        .from("venda_item")
        .select("venda_id, produto_id, quantidade")
        .eq("empreendedor_id", empreendedorId)
        .in("venda_id", vendas.map((venda) => venda.id));
      if (error) throw error;
      itensVendidos = data || [];
    }

    if (itensVendidos.some((item) => !produtosPorId.has(item.produto_id))) {
      throw new Error("Não foi possível localizar o custo de um ou mais produtos vendidos.");
    }
    const faturamento = vendas.reduce((total, venda) => total + Number(venda.valor_total || 0), 0);
    const custoProdutosVendidos = itensVendidos.reduce(
      (total, item) => total + Number(item.quantidade || 0) * Number(produtosPorId.get(item.produto_id).preco_custo || 0),
      0
    );
    return {
      faturamento,
      saldoFinanceiro: faturamento - custoProdutosVendidos,
      quantidadeEstoque: (estoqueResult.data || []).reduce(
        (total, produto) => total + Number(produto.quantidade || 0),
        0
      )
    };
  }

  function limitesDoPeriodo(inicio, fim) {
    const validarData = (valor) => /^\d{4}-\d{2}-\d{2}$/.test(valor)
      && !Number.isNaN(new Date(`${valor}T00:00:00Z`).getTime())
      && new Date(`${valor}T00:00:00Z`).toISOString().slice(0, 10) === valor;
    if (!validarData(inicio) || !validarData(fim) || inicio > fim) {
      throw new Error("Informe um período válido, no formato AAAA-MM-DD, com início antes do fim.");
    }
    const inicioUTC = new Date(`${inicio}T00:00:00-03:00`).toISOString();
    const fimUTC = new Date(`${fim}T00:00:00-03:00`);
    fimUTC.setUTCDate(fimUTC.getUTCDate() + 1);
    return { inicioUTC, fimExclusivoUTC: fimUTC.toISOString() };
  }

  async function carregarRegistrosPaginados(criarConsulta) {
    const tamanhoPagina = 1000;
    const registros = [];
    let inicio = 0;

    while (true) {
      const { data, error } = await criarConsulta().range(inicio, inicio + tamanhoPagina - 1);
      if (error) throw error;
      const pagina = data || [];
      registros.push(...pagina);
      if (pagina.length < tamanhoPagina) return registros;
      inicio += tamanhoPagina;
    }
  }

  async function obterEstoqueNaData(client, empreendedorId, dataFim) {
    const { fimExclusivoUTC } = limitesDoPeriodo(dataFim, dataFim);
    const consultas = [
      () => client
        .from("produto")
        .select("id, nome, quantidade, estoque_minimo, categoria_id, created_at")
        .eq("empreendedor_id", empreendedorId)
        .eq("ativo", true)
        .order("id"),
      () => client
        .from("movimentacao_estoque")
        .select("id, produto_id, tipo, quantidade, saldo_anterior, saldo_novo, data_movimentacao")
        .eq("empreendedor_id", empreendedorId)
        .gte("data_movimentacao", fimExclusivoUTC)
        .order("id"),
      () => client
        .from("compra_item")
        .select("id, produto_id, quantidade, data_compra")
        .eq("empreendedor_id", empreendedorId)
        .gte("data_compra", fimExclusivoUTC)
        .order("id"),
      () => client
        .from("categoria_produto")
        .select("id, nome")
        .eq("empreendedor_id", empreendedorId)
        .order("id")
    ];
    const [produtos, movimentacoes, itensCompra, categorias] = await Promise.all(
      consultas.map(carregarRegistrosPaginados)
    );
    const instanteFim = new Date(fimExclusivoUTC).getTime();
    const produtosNoPeriodo = produtos.filter((produto) => (
      new Date(produto.created_at).getTime() < instanteFim
    ));
    const produtosPorId = new Map(produtosNoPeriodo.map((produto) => [produto.id, {
      ...produto,
      quantidadeNaData: Number(produto.quantidade)
    }]));

    for (const movimentacao of movimentacoes) {
      const produto = produtosPorId.get(movimentacao.produto_id);
      if (!produto) continue;

      const quantidade = Number(movimentacao.quantidade);
      let variacaoSaldo;
      if (movimentacao.tipo === "entrada") {
        variacaoSaldo = quantidade;
      } else if (movimentacao.tipo === "saida") {
        variacaoSaldo = -quantidade;
      } else if (movimentacao.tipo === "ajuste") {
        if (movimentacao.saldo_anterior === null || movimentacao.saldo_novo === null) {
          throw new Error(`Não é possível reconstruir o ajuste de estoque do produto ${produto.nome}.`);
        }
        variacaoSaldo = Number(movimentacao.saldo_novo) - Number(movimentacao.saldo_anterior);
      } else {
        throw new Error(`Tipo de movimentação desconhecido: ${movimentacao.tipo}.`);
      }
      produto.quantidadeNaData -= variacaoSaldo;
    }

    for (const itemCompra of itensCompra) {
      const produto = produtosPorId.get(itemCompra.produto_id);
      if (produto) produto.quantidadeNaData -= Number(itemCompra.quantidade);
    }

    const nomesCategorias = new Map(categorias.map((categoria) => [categoria.id, categoria.nome]));
    return produtosNoPeriodo.map((produto) => {
      const quantidade = produtosPorId.get(produto.id).quantidadeNaData;
      if (!Number.isInteger(quantidade) || quantidade < 0) {
        throw new Error(`O histórico disponível não permite reconstruir um saldo válido para ${produto.nome}.`);
      }
      return {
        item: produto.nome,
        categoria: nomesCategorias.get(produto.categoria_id) || "Sem categoria",
        quantidade
      };
    });
  }

  async function obterDadosRelatorio(client, empreendedorId, tipo, inicio, fim) {
    exigirEmpreendedor(empreendedorId);
    if (tipo === "estoque") {
      return obterEstoqueNaData(client, empreendedorId, fim);
    }
    const { inicioUTC, fimExclusivoUTC } = limitesDoPeriodo(inicio, fim);

    if (tipo !== "vendas" && tipo !== "financeiro") {
      throw new Error("Tipo de relatório inválido.");
    }

    const { data, error } = await client
      .from("venda")
      .select("id, data_venda, valor_total")
      .eq("empreendedor_id", empreendedorId)
      .gte("data_venda", inicioUTC)
      .lt("data_venda", fimExclusivoUTC);
    if (error) throw error;
    const vendas = data || [];
    const idsVendas = vendas.map((venda) => venda.id);
    let itensVendidos = [];
    if (idsVendas.length) {
      const { data: itens, error: erroItens } = await client
        .from("venda_item")
        .select("venda_id, produto_id, quantidade")
        .eq("empreendedor_id", empreendedorId)
        .in("venda_id", idsVendas);
      if (erroItens) throw erroItens;
      itensVendidos = itens || [];
    }

    const idsProdutos = [...new Set(itensVendidos.map((item) => item.produto_id).filter(Boolean))];
    let produtos = [];
    if (idsProdutos.length) {
      const colunas = tipo === "vendas" ? "id, nome" : "id, preco_custo";
      const { data: encontrados, error: erroProdutos } = await client
        .from("produto")
        .select(colunas)
        .eq("empreendedor_id", empreendedorId)
        .in("id", idsProdutos);
      if (erroProdutos) throw erroProdutos;
      produtos = encontrados || [];
    }

    if (tipo === "vendas") {
      const nomes = new Map(produtos.map((produto) => [produto.id, produto.nome]));
      const produtosPorVenda = new Map();
      itensVendidos.forEach((item) => {
        if (!produtosPorVenda.has(item.venda_id)) produtosPorVenda.set(item.venda_id, new Set());
        produtosPorVenda.get(item.venda_id).add(nomes.get(item.produto_id) || "Produto não encontrado");
      });
      return vendas.map((venda) => ({
        data: new Date(venda.data_venda).toISOString().slice(0, 10),
        produto: [...(produtosPorVenda.get(venda.id) || [])].join(", ") || "Produto não informado",
        tipo: "Receita",
        valor: Number(venda.valor_total || 0)
      }));
    }

    const custos = new Map(produtos.map((produto) => [produto.id, Number(produto.preco_custo || 0)]));
    const receita = vendas.reduce((total, venda) => total + Number(venda.valor_total || 0), 0);
    const custo = itensVendidos.reduce(
      (total, item) => total + Number(item.quantidade || 0) * (custos.get(item.produto_id) || 0),
      0
    );
    const { data: compras, error: erroCompras } = await client
      .from("compra")
      .select("id, fornecedor_id, data_compra, valor_total")
      .eq("empreendedor_id", empreendedorId)
      .gte("data_compra", inicioUTC)
      .lt("data_compra", fimExclusivoUTC);
    if (erroCompras) throw erroCompras;

    const idsFornecedores = [...new Set((compras || []).map((compra) => compra.fornecedor_id).filter(Boolean))];
    let nomesFornecedores = new Map();
    if (idsFornecedores.length) {
      const { data: fornecedores, error: erroFornecedores } = await client
        .from("fornecedor")
        .select("id, nome")
        .eq("empreendedor_id", empreendedorId)
        .in("id", idsFornecedores);
      if (erroFornecedores) throw erroFornecedores;
      nomesFornecedores = new Map((fornecedores || []).map((fornecedor) => [fornecedor.id, fornecedor.nome]));
    }

    return [
      { data: inicio, tipo: "Receita", valor: receita },
      { data: inicio, tipo: "Custo dos produtos vendidos", valor: custo },
      { data: inicio, tipo: "Lucro bruto realizado", valor: receita - custo },
      ...(compras || []).map((compra) => ({
        data: new Date(compra.data_compra).toISOString().slice(0, 10),
        tipo: `Compra de fornecedor: ${nomesFornecedores.get(compra.fornecedor_id) || "Fornecedor removido"}`,
        valor: Number(compra.valor_total || 0)
      }))
    ];
  }

  async function listarHistoricoRelatorios(client, empreendedorId, limite = 100) {
    exigirEmpreendedor(empreendedorId);
    const { data, error } = await client
      .from("relatorio")
      .select("id, tipo, periodo_inicio, periodo_fim, formato, status, data_solicitacao")
      .eq("empreendedor_id", empreendedorId)
      .order("data_solicitacao", { ascending: false })
      .limit(limite);
    if (error) throw error;
    return data || [];
  }

  async function registrarRelatorio(client, empreendedorId, tipo, periodoInicio, periodoFim, formato) {
    exigirEmpreendedor(empreendedorId);
    if (!["vendas", "financeiro", "estoque"].includes(tipo)) {
      throw new Error("Tipo de relatório inválido.");
    }
    if (!["PDF", "CSV"].includes(formato)) {
      throw new Error("Formato de relatório inválido.");
    }
    limitesDoPeriodo(periodoInicio, periodoFim);

    const { data, error } = await client
      .from("relatorio")
      .insert({
        empreendedor_id: empreendedorId,
        tipo,
        periodo_inicio: periodoInicio,
        periodo_fim: periodoFim,
        formato
      })
      .select("id, tipo, periodo_inicio, periodo_fim, formato, status, data_solicitacao")
      .single();
    if (error) throw error;
    return data;
  }

  async function listarCategorias(client, empreendedorId) {
    exigirEmpreendedor(empreendedorId);
    const { data, error } = await client
      .from("categoria_produto")
      .select("id, nome")
      .eq("empreendedor_id", empreendedorId)
      .order("nome");
    if (error) throw error;
    return data || [];
  }

  async function criarCategoria(client, empreendedorId, nome) {
    exigirEmpreendedor(empreendedorId);
    const nomeLimpo = String(nome || "").trim();
    if (!nomeLimpo || nomeLimpo.length > 120) {
      throw new Error("Informe o nome da categoria (até 120 caracteres).");
    }
    const { error } = await client
      .from("categoria_produto")
      .insert({ empreendedor_id: empreendedorId, nome: nomeLimpo });
    if (error) throw error;
  }

  async function listarFornecedores(client, empreendedorId) {
    exigirEmpreendedor(empreendedorId);
    const { data, error } = await client
      .from("fornecedor")
      .select("id, nome")
      .eq("empreendedor_id", empreendedorId)
      .order("nome");
    if (error) throw error;
    return data || [];
  }

  async function criarFornecedor(client, empreendedorId, nome) {
    exigirEmpreendedor(empreendedorId);
    const nomeLimpo = String(nome || "").trim();
    if (!nomeLimpo || nomeLimpo.length > 120) {
      throw new Error("Informe o nome do fornecedor (até 120 caracteres).");
    }
    const { error } = await client
      .from("fornecedor")
      .insert({ empreendedor_id: empreendedorId, nome: nomeLimpo });
    if (error) throw error;
  }

  async function criarProduto(client, empreendedorId, dados) {
    exigirEmpreendedor(empreendedorId);
    const produto = {
      empreendedor_id: empreendedorId,
      nome: String(dados.nome || "").trim(),
      preco_custo: Number(dados.preco_custo),
      preco_venda: Number(dados.preco_venda),
      quantidade: Number(dados.quantidade),
      estoque_minimo: Number(dados.estoque_minimo),
      categoria_id: dados.categoria_id || null,
      fornecedor_id: dados.fornecedor_id || null,
      ativo: true
    };
    if (!produto.nome || produto.nome.length > 160) {
      throw new Error("Informe o nome do produto (até 160 caracteres).");
    }
    if (!produto.categoria_id) throw new Error("Selecione uma categoria.");
    if (![produto.preco_custo, produto.preco_venda].every(Number.isFinite)
      || produto.preco_custo < 0 || produto.preco_venda < 0) {
      throw new Error("Os preços devem ser números maiores ou iguais a zero.");
    }
    if (![produto.quantidade, produto.estoque_minimo].every(Number.isInteger)
      || produto.quantidade < 0 || produto.estoque_minimo < 0) {
      throw new Error("As quantidades devem ser inteiros maiores ou iguais a zero.");
    }
    const { error } = await client.from("produto").insert(produto);
    if (error) throw error;
  }

  return {
    motivosAjuste,
    listarEstoque,
    listarHistoricoEstoque,
    registrarMovimentacao,
    registrarCompra,
    obterResumoPainel,
    obterDadosRelatorio,
    listarHistoricoRelatorios,
    registrarRelatorio,
    listarCategorias,
    criarCategoria,
    listarFornecedores,
    criarFornecedor,
    criarProduto
  };
});
