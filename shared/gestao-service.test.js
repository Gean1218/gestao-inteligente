const assert = require("node:assert/strict");
const test = require("node:test");
const GestaoService = require("./gestao-service");

function criarClienteSimulado(tabelas) {
  const chamadas = [];
  let proximoIdVenda = 1;
  return {
    chamadas,
    rpc(nome, parametros) {
      chamadas.push({ rpc: nome, parametros });
      return Promise.resolve({ data: { id: "compra-1", valor_total: 18.5 }, error: null });
    },
    from(tabela) {
      return {
        tabela,
        filtros: [],
        select() { return this; },
        eq(coluna, valor) { this.filtros.push([coluna, valor]); return this; },
        gte() { return this; },
        lt() { return this; },
        in() { return this; },
        order() { return this; },
        limit() { return this; },
        range() { return this; },
        insert(payload) { this.operacao = "insert"; this.payload = payload; return this; },
        delete() { this.operacao = "delete"; return this; },
        single() { this.singular = true; return this; },
        then(resolve, reject) {
          let resultado;
          if (this.operacao === "insert") {
            chamadas.push({ tabela, payload: this.payload });
            if (tabela === "venda" && this.singular) {
              resultado = { data: { id: `venda-${proximoIdVenda++}` }, error: null };
            } else if (tabela === "relatorio" && this.singular) {
              resultado = {
                data: {
                  id: "relatorio-1",
                  ...this.payload,
                  status: "solicitado",
                  data_solicitacao: "2026-12-06T12:00:00.000Z"
                },
                error: null
              };
            } else {
              resultado = { data: null, error: null };
            }
          } else {
            resultado = { data: tabelas[tabela] || [], error: null };
          }
          return Promise.resolve(resultado).then(resolve, reject);
        }
      };
    }
  };
}

test("rejeita tipos de movimentação inválidos", async () => {
  await assert.rejects(
    GestaoService.registrarMovimentacao({}, "empresa-1", "Remoção", [{ produtoId: "p1", quantidade: 1 }]),
    /Tipo de movimentação inválido/
  );
});

test("rejeita intervalo de relatório invertido antes de consultar o banco", async () => {
  await assert.rejects(
    GestaoService.obterDadosRelatorio({}, "empresa-1", "vendas", "2026-12-10", "2026-12-01"),
    /período válido/
  );
});

test("reconstrói o saldo do estoque no fim do período", async () => {
  const client = criarClienteSimulado({
    produto: [
      {
        id: "produto-1",
        nome: "Café",
        quantidade: 8,
        estoque_minimo: 1,
        categoria_id: "categoria-1",
        created_at: "2025-01-01T12:00:00.000Z"
      },
      {
        id: "produto-2",
        nome: "Chá",
        quantidade: 4,
        estoque_minimo: 1,
        categoria_id: null,
        created_at: "2026-12-03T03:00:00.000Z"
      }
    ],
    movimentacao_estoque: [
      {
        id: "mov-1",
        produto_id: "produto-1",
        tipo: "saida",
        quantidade: 2,
        saldo_anterior: 10,
        saldo_novo: 8,
        data_movimentacao: "2026-12-03T10:00:00.000Z"
      },
      {
        id: "mov-2",
        produto_id: "produto-1",
        tipo: "entrada",
        quantidade: 4,
        saldo_anterior: 8,
        saldo_novo: 12,
        data_movimentacao: "2026-12-04T10:00:00.000Z"
      },
      {
        id: "mov-3",
        produto_id: "produto-1",
        tipo: "ajuste",
        quantidade: 5,
        saldo_anterior: 12,
        saldo_novo: 5,
        data_movimentacao: "2026-12-05T10:00:00.000Z"
      }
    ],
    compra_item: [{
      id: "compra-item-1",
      produto_id: "produto-1",
      quantidade: 3,
      data_compra: "2026-12-06T10:00:00.000Z"
    }],
    categoria_produto: [{ id: "categoria-1", nome: "Bebidas" }]
  });

  const resultado = await GestaoService.obterDadosRelatorio(
    client,
    "negocio-1",
    "estoque",
    "2026-12-01",
    "2026-12-02"
  );

  assert.deepEqual(resultado, [{ item: "Café", categoria: "Bebidas", quantidade: 10 }]);
});

test("registra metadados do relatório na tabela relatorio", async () => {
  const client = criarClienteSimulado({});

  const resultado = await GestaoService.registrarRelatorio(
    client,
    "negocio-1",
    "estoque",
    "2026-12-06",
    "2026-12-06",
    "CSV"
  );

  assert.equal(resultado.id, "relatorio-1");
  assert.deepEqual(client.chamadas, [{
    tabela: "relatorio",
    payload: {
      empreendedor_id: "negocio-1",
      tipo: "estoque",
      periodo_inicio: "2026-12-06",
      periodo_fim: "2026-12-06",
      formato: "CSV"
    }
  }]);
});

test("lista o histórico de relatórios da conta", async () => {
  const registros = [{
    id: "relatorio-1",
    tipo: "estoque",
    periodo_inicio: "2026-12-06",
    periodo_fim: "2026-12-06",
    formato: "CSV",
    status: "solicitado",
    data_solicitacao: "2026-12-06T12:00:00.000Z"
  }];
  const client = criarClienteSimulado({ relatorio: registros });

  const resultado = await GestaoService.listarHistoricoRelatorios(client, "negocio-1");

  assert.deepEqual(resultado, registros);
});

test("inclui compras de fornecedores no relatório financeiro do período", async () => {
  const client = criarClienteSimulado({
    compra: [{
      id: "compra-1",
      fornecedor_id: "fornecedor-1",
      data_compra: "2026-12-05T12:00:00.000Z",
      valor_total: 18.5
    }],
    fornecedor: [{ id: "fornecedor-1", nome: "Distribuidora Central" }]
  });

  const resultado = await GestaoService.obterDadosRelatorio(
    client,
    "negocio-1",
    "financeiro",
    "2026-12-01",
    "2026-12-31"
  );

  assert.deepEqual(resultado[2], {
    data: "2026-12-05",
    tipo: "Compra de fornecedor: Distribuidora Central",
    valor: 18.5
  });
});

test("registra venda com total e saída de estoque", async () => {
  const client = criarClienteSimulado({
    estoque_atual: [{ produto_id: "produto-1", nome: "Café", quantidade: 3, estoque_minimo: 1 }],
    produto: [{ id: "produto-1", preco_venda: 2.345 }]
  });

  const resultado = await GestaoService.registrarMovimentacao(
    client,
    "negocio-1",
    "Venda",
    [{ produtoId: "produto-1", quantidade: 2 }]
  );

  assert.equal(resultado.valorTotal, 4.69);
  assert.equal(client.chamadas.find((chamada) => chamada.tabela === "venda").payload.valor_total, 4.69);
  assert.equal(client.chamadas.find((chamada) => chamada.tabela === "venda_item").payload[0].quantidade, 2);
  assert.equal(client.chamadas.find((chamada) => chamada.tabela === "movimentacao_estoque").payload[0].tipo, "saida");
});

test("não registra venda acima do saldo", async () => {
  const client = criarClienteSimulado({
    estoque_atual: [{ produto_id: "produto-1", nome: "Café", quantidade: 3, estoque_minimo: 1 }],
    produto: [{ id: "produto-1", preco_venda: 2.5 }]
  });

  await assert.rejects(
    GestaoService.registrarMovimentacao(
      client,
      "negocio-1",
      "Venda",
      [{ produtoId: "produto-1", quantidade: 4 }]
    ),
    /Estoque insuficiente/
  );
  assert.deepEqual(client.chamadas, []);
});

test("cadastra fornecedor associado ao negócio", async () => {
  const client = criarClienteSimulado({});

  await GestaoService.criarFornecedor(client, "negocio-1", "  Distribuidora Central  ");

  assert.deepEqual(client.chamadas, [{
    tabela: "fornecedor",
    payload: { empreendedor_id: "negocio-1", nome: "Distribuidora Central" }
  }]);
});

test("rejeita nome de fornecedor vazio ou maior que 120 caracteres", async () => {
  const client = criarClienteSimulado({});

  await assert.rejects(GestaoService.criarFornecedor(client, "negocio-1", "  "), /nome do fornecedor/);
  await assert.rejects(GestaoService.criarFornecedor(client, "negocio-1", "F".repeat(121)), /nome do fornecedor/);
  assert.deepEqual(client.chamadas, []);
});

test("registra compra com fornecedor, quantidades e custos unitários", async () => {
  const client = criarClienteSimulado({});

  const resultado = await GestaoService.registrarCompra(
    client,
    "negocio-1",
    "fornecedor-1",
    [{ produtoId: "produto-1", quantidade: 5, precoUnitario: 3.7 }]
  );

  assert.deepEqual(resultado, { id: "compra-1", valor_total: 18.5 });
  assert.deepEqual(client.chamadas, [{
    rpc: "registrar_compra",
    parametros: {
      p_empreendedor_id: "negocio-1",
      p_fornecedor_id: "fornecedor-1",
      p_itens: [{ produto_id: "produto-1", quantidade: 5, custo_unitario: 3.7 }]
    }
  }]);
});

test("registra compra sem fornecedor quando ele não foi informado", async () => {
  const client = criarClienteSimulado({});

  await GestaoService.registrarCompra(
    client,
    "negocio-1",
    "",
    [{ produtoId: "produto-1", quantidade: 2, precoUnitario: 4 }]
  );

  assert.equal(client.chamadas[0].parametros.p_fornecedor_id, null);
});

test("apresenta fornecedor e custos no histórico da compra", async () => {
  const client = criarClienteSimulado({
    movimentacao_estoque: [],
    produto: [{ id: "produto-1", nome: "Café" }],
    compra: [{
      id: "compra-1",
      fornecedor_id: "fornecedor-1",
      valor_total: 18.5,
      data_compra: "2026-12-05T12:00:00.000Z"
    }],
    compra_item: [{
      id: "compra-item-1",
      compra_id: "compra-1",
      produto_id: "produto-1",
      quantidade: 5,
      custo_unitario: 3.7,
      subtotal: 18.5
    }],
    fornecedor: [{ id: "fornecedor-1", nome: "Distribuidora Central" }]
  });

  const resultado = await GestaoService.listarHistoricoEstoque(client, "negocio-1");

  assert.equal(resultado[0].tipo, "compra");
  assert.equal(resultado[0].compra.fornecedorNome, "Distribuidora Central");
  assert.equal(resultado[0].compraItem.subtotal, 18.5);
});

test("rejeita produtos duplicados ou custos inválidos na compra", async () => {
  const client = criarClienteSimulado({});

  await assert.rejects(
    GestaoService.registrarCompra(client, "negocio-1", "f1", [
      { produtoId: "p1", quantidade: 1, precoUnitario: 1 },
      { produtoId: "p1", quantidade: 2, precoUnitario: 1 }
    ]),
    /apenas uma vez/
  );
  await assert.rejects(
    GestaoService.registrarCompra(client, "negocio-1", "f1", [
      { produtoId: "p1", quantidade: 1, precoUnitario: -1 }
    ]),
    /custo unitário válido/
  );
  await assert.rejects(
    GestaoService.registrarCompra(client, "negocio-1", "f1", [
      { produtoId: "p1", quantidade: 1, precoUnitario: "" }
    ]),
    /custo unitário válido/
  );
  assert.deepEqual(client.chamadas, []);
});
