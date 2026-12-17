(function () {
    "use strict";

    const supabaseClient = window.supabaseClient;
    if (!supabaseClient) {
        throw new Error("Cliente Supabase indisponível. Verifique o carregamento de ../supabase-config.js.");
    }

    const estado = {
        abaAtiva: "movimentar",
        etapaBpmn: 1,
        operacao: "",
        empreendedorId: null,
        produtos: [],
        categorias: [],
        fornecedores: [],
        fornecedorId: "",
        historico: [],
        filtroHist: "Todos",
        produtoSelecionadoId: "",
        itensMovimentacao: [],
        proximoItemMovimentacaoId: 1
    };

    const el = (id) => document.getElementById(id);
    const queryAll = (seletor) => document.querySelectorAll(seletor);
    const tipoTela = { entrada: "Entrada", saida: "Venda", ajuste: "Ajuste" };
    const rotuloOperacao = { Compra: "Entrada / Compra", Venda: "Venda", Ajuste: "Ajuste" };

    function mensagemErro(error) {
        return error && error.message ? error.message : String(error);
    }

    async function carregarEmpreendedor() {
        const { data: { session }, error: erroSessao } = await supabaseClient.auth.getSession();
        if (erroSessao) throw erroSessao;
        if (!session) {
            window.location.replace("../Cadastro/index.html");
            return false;
        }

        const { data: { user }, error: erroUsuario } = await supabaseClient.auth.getUser();
        if (erroUsuario) throw erroUsuario;
        if (!user) {
            window.location.replace("../Cadastro/index.html");
            return false;
        }

        const { data: empreendedor, error } = await supabaseClient
            .from("empreendedor")
            .select("id")
            .eq("auth_user_id", user.id)
            .maybeSingle();
        if (error) throw error;
        if (!empreendedor) {
            window.location.replace("../Cadastro/index.html");
            return false;
        }

        estado.empreendedorId = empreendedor.id;
        return true;
    }

    async function atualizarDados() {
        const [produtos, historico, fornecedores, categorias] = await Promise.all([
            GestaoService.listarEstoque(supabaseClient, estado.empreendedorId),
            GestaoService.listarHistoricoEstoque(supabaseClient, estado.empreendedorId),
            GestaoService.listarFornecedores(supabaseClient, estado.empreendedorId),
            GestaoService.listarCategorias(supabaseClient, estado.empreendedorId)
        ]);
        estado.categorias = categorias;
        const nomesCategorias = new Map(categorias.map((categoria) => [categoria.id, categoria.nome]));
        estado.produtos = produtos.map((produto) => ({
            ...produto,
            categoriaNome: nomesCategorias.get(produto.categoriaId) || "Sem categoria"
        }));
        estado.historico = historico;
        estado.fornecedores = fornecedores;
        const filtroCategoria = el("filtroCategoria");
        const categoriaSelecionada = filtroCategoria.value;
        filtroCategoria.replaceChildren(new Option("Todas as categorias", ""));
        categorias.forEach((categoria) => filtroCategoria.add(new Option(categoria.nome, categoria.id)));
        filtroCategoria.value = categorias.some((categoria) => categoria.id === categoriaSelecionada)
            ? categoriaSelecionada
            : "";
        const seletor = el("selFornecedorCompra");
        seletor.replaceChildren(new Option("Sem fornecedor informado", ""));
        fornecedores.forEach((fornecedor) => seletor.add(new Option(fornecedor.nome, fornecedor.id)));
        if (fornecedores.some((fornecedor) => fornecedor.id === estado.fornecedorId)) {
            seletor.value = estado.fornecedorId;
        } else {
            estado.fornecedorId = "";
        }
    }

    function calcularNovoSaldo(tipo, atual, quantidade) {
        if (tipo === "Entrada" || tipo === "Compra") return atual + quantidade;
        if (tipo === "Venda") return atual - quantidade;
        return quantidade;
    }

    function contarAlertas() {
        return estado.produtos.filter((produto) => produto.saldo <= produto.minimo).length;
    }

    function render() {
        ["movimentar", "saldos", "historico"].forEach((aba) => {
            const nome = aba.charAt(0).toUpperCase() + aba.slice(1);
            el(`tela${nome}`).classList.toggle("hidden", estado.abaAtiva !== aba);
        });

        queryAll(".nav button").forEach((botao) => {
            if (botao.dataset.nav === estado.abaAtiva) botao.setAttribute("aria-current", "page");
            else botao.removeAttribute("aria-current");
        });

        el("tituloPagina").textContent = {
            movimentar: "Controle de Estoque",
            saldos: "Saldos & Alertas",
            historico: "Histórico"
        }[estado.abaAtiva];

        if (estado.abaAtiva === "movimentar") renderMovimentacao();
        if (estado.abaAtiva === "saldos") renderSaldos();
        if (estado.abaAtiva === "historico") renderHistorico();
    }

    function renderMovimentacao() {
        const etapaInicial = estado.etapaBpmn === 1;
        el("etapa1").classList.toggle("hidden", !etapaInicial);
        el("etapa2e3").classList.toggle("hidden", etapaInicial);

        if (etapaInicial) {
            queryAll(".aba[data-op]").forEach((botao) => {
                botao.setAttribute("aria-pressed", String(botao.dataset.op === estado.operacao));
            });
            el("txtOpSelecionada").textContent = rotuloOperacao[estado.operacao] || "Nenhuma";
            const alertas = contarAlertas();
            el("txtQtdAlertas").textContent = alertas ? `${alertas} produto(s)` : "Nenhum";
            el("txtQtdAlertas").className = alertas ? "err" : "suc";
            return;
        }

        const erro = estado.etapaBpmn === 3;
        el("badgeEtapaForm").className = erro ? "etapa-tag erro-tag" : "etapa-tag";
        el("badgeEtapaForm").innerHTML = erro
            ? "<strong>Atividade 3</strong> · Corrigir dados"
            : "<strong>Atividade 2</strong> · Informar dados";
        el("boxErroAtividade3").classList.toggle("hidden", !erro);
        el("lblOperacaoAtual").textContent = rotuloOperacao[estado.operacao] || estado.operacao;
        const ajuste = estado.operacao === "Ajuste";
        const ehCompra = estado.operacao === "Compra";
        const titulos = {
            Compra: "Produtos recebidos",
            Venda: "Produtos da venda",
            Ajuste: "Produtos para ajuste"
        };
        const dicas = {
            Compra: "Informe o fornecedor, a quantidade e o custo unitário de cada produto recebido.",
            Venda: "Os valores usam o preço de venda cadastrado em cada produto.",
            Ajuste: "Informe o saldo final contado para cada produto. Pode ser zero."
        };
        const textosBotao = {
            Compra: "Registrar entrada / compra",
            Venda: "Registrar venda",
            Ajuste: "Registrar ajuste"
        };
        el("tituloItensMovimentacao").textContent = titulos[estado.operacao];
        el("dicaItensMovimentacao").textContent = dicas[estado.operacao];
        el("btnEnviarMovimentacao").textContent = erro ? "Reenviar corrigidos" : textosBotao[estado.operacao];
        el("painelItensMovimentacao").classList.remove("hidden");
        el("boxFornecedorCompra").classList.toggle("hidden", !ehCompra);
        el("boxObservacaoMovimentacao").classList.toggle("hidden", ehCompra);
        el("avisoSemFornecedor").classList.toggle("hidden", !ehCompra || estado.fornecedores.length > 0);
        el("selFornecedorCompra").value = estado.fornecedorId;
        el("boxMotivoAjuste").classList.toggle("hidden", !ajuste);
        el("lblMotivo").textContent = ajuste
            ? el("selMotivoAjuste").value === "Outro" ? "Detalhe do ajuste *" : "Detalhe adicional (opcional)"
            : "Motivo / Observação (Opcional)";
        el("inpMotivo").required = ajuste && el("selMotivoAjuste").value === "Outro";
        el("inpMotivo").placeholder = ajuste
            ? "Ex: quantidade perdida ou furtada"
            : "Ex: venda balcão ou pedido...";
        el("dicaDetalheAjuste").classList.toggle("hidden", !(ajuste && el("selMotivoAjuste").value === "Outro"));
        el("descRegraOperacao").textContent = {
            Compra: "A entrada é registrada como compra; o banco soma o estoque uma única vez.",
            Venda: "Adicione os produtos vendidos; o estoque será atualizado ao registrar a venda.",
            Ajuste: "Informe o saldo final após a contagem ou correção do estoque."
        }[estado.operacao];

        if (!estado.itensMovimentacao.length && estado.produtos.length) adicionarItemMovimentacao();
        renderizarItensMovimentacao();
    }

    function criarElemento(tag, classe, texto) {
        const elemento = document.createElement(tag);
        if (classe) elemento.className = classe;
        if (texto !== undefined) elemento.textContent = texto;
        return elemento;
    }

    function renderSaldos() {
        el("statTotalProdutos").textContent = estado.produtos.length;
        const alertas = contarAlertas();
        el("statAlertasMinimo").textContent = alertas;
        el("statAlertasMinimo").className = alertas ? "err" : "suc";

        const lista = el("listaProdutos");
        lista.replaceChildren();
        const busca = el("buscaProduto").value.trim().toLocaleLowerCase("pt-BR");
        const categoriaSelecionada = el("filtroCategoria").value;
        const produtosFiltrados = estado.produtos.filter((produto) => (
            (!busca || produto.nome.toLocaleLowerCase("pt-BR").includes(busca))
            && (!categoriaSelecionada || produto.categoriaId === categoriaSelecionada)
        ));
        produtosFiltrados.forEach((produto) => {
            const alerta = produto.saldo <= produto.minimo;
            const cartao = criarElemento("article", "item-card");
            const topo = criarElemento("div", "item-topo");
            const info = criarElemento("div");
            info.append(
                criarElemento("div", "item-titulo", produto.nome),
                criarElemento("div", "item-meta", `${produto.categoriaNome} · Mínimo: ${produto.minimo} ${produto.unidade}`)
            );
            topo.append(info, criarElemento("span", `badge ${alerta ? "baixo" : "ok"}`, alerta ? "Repor" : "OK"));

            const rodape = criarElemento("div", "item-rodape");
            rodape.append(criarElemento("strong", alerta ? "err" : "suc", `${produto.saldo} ${produto.unidade}`));
            const botao = criarElemento("button", "mini-btn", "Registrar entrada / compra");
            botao.type = "button";
            botao.addEventListener("click", () => {
                estado.operacao = "Compra";
                estado.etapaBpmn = 2;
                estado.abaAtiva = "movimentar";
                estado.fornecedorId = "";
                estado.itensMovimentacao = [];
                estado.produtoSelecionadoId = produto.id;
                render();
            });
            rodape.append(botao);
            cartao.append(topo, rodape);
            lista.append(cartao);
        });

        if (!estado.produtos.length) {
            lista.append(criarElemento("p", "item-meta", "Nenhum produto ativo no estoque."));
        } else if (!produtosFiltrados.length) {
            lista.append(criarElemento("p", "item-meta", "Nenhum produto corresponde aos filtros atuais."));
        }
    }

    function renderHistorico() {
        queryAll(".filtro-hist").forEach((botao) => {
            botao.setAttribute("aria-pressed", String(botao.dataset.filtro === estado.filtroHist));
        });

        const movimentacoes = estado.historico.filter((item) => {
            if (estado.filtroHist === "Todos") return true;
            if (estado.filtroHist === "Entrada / Compra") return Boolean(item.compra) || item.tipo === "entrada";
            return !item.compra && tipoTela[item.tipo] === estado.filtroHist;
        });
        const lista = el("listaHistorico");
        lista.replaceChildren();

        if (!movimentacoes.length) {
            lista.append(criarElemento("p", "item-meta", "Nenhum registro."));
            return;
        }

        movimentacoes.forEach((item) => {
            const cartao = criarElemento("article", "item-card");
            const topo = criarElemento("div", "item-topo");
            const info = criarElemento("div");
            const dataHora = item.data_movimentacao
                ? new Date(item.data_movimentacao).toLocaleString("pt-BR")
                : "Data não informada";
            const detalhesCompra = item.compra
                ? [
                    `Compra de ${item.compra.fornecedorNome}`,
                    item.compraItem
                        ? `${item.compraItem.quantidade} × ${formatarMoeda(Number(item.compraItem.custo_unitario || 0))} · Total do item ${formatarMoeda(Number(item.compraItem.subtotal || 0))}`
                        : "",
                    `Total da compra ${formatarMoeda(Number(item.compra.valor_total || 0))}`
                ].filter(Boolean).join(" · ")
                : item.observacao || "Sem observação";
            info.append(
                criarElemento("div", "item-titulo", item.produtoNome),
                criarElemento("div", "item-meta", `${dataHora} · ${detalhesCompra}`)
            );
            const tipo = item.compra || item.tipo === "entrada"
                ? "Entrada / Compra"
                : tipoTela[item.tipo] || item.tipo;
            const resumo = item.tipo === "ajuste"
                ? `Ajuste (${item.saldo_anterior} → ${item.saldo_novo} un)`
                : `${tipo} (${item.quantidade} un)`;
            topo.append(info, criarElemento("span", "badge info", resumo));
            cartao.append(topo);
            lista.append(cartao);
        });
    }

    async function recarregarEstoque() {
        await atualizarDados();
        el("msgSaldos").textContent = "";
        el("msgHistorico").textContent = "";
        render();
    }

    function configurarEventos() {
        queryAll(".nav button").forEach((botao) => {
            botao.addEventListener("click", async () => {
                estado.abaAtiva = botao.dataset.nav;
                render();
                if (estado.abaAtiva === "saldos" || estado.abaAtiva === "historico") {
                    try {
                        await recarregarEstoque();
                    } catch (error) {
                        const destino = estado.abaAtiva === "saldos" ? "msgSaldos" : "msgHistorico";
                        el(destino).textContent = `Não foi possível atualizar os dados: ${mensagemErro(error)}`;
                    }
                }
            });
        });

        queryAll(".aba[data-op]").forEach((botao) => {
            botao.addEventListener("click", () => {
                if (estado.operacao !== botao.dataset.op) {
                    estado.itensMovimentacao = [];
                    estado.produtoSelecionadoId = "";
                    estado.fornecedorId = "";
                }
                estado.operacao = botao.dataset.op;
                render();
            });
        });

        el("btnProsseguir").addEventListener("click", () => {
            if (!estado.operacao) {
                el("msgEtapa1").textContent = "Selecione uma operação.";
                return;
            }
            estado.etapaBpmn = 2;
            render();
        });

        el("btnTrocarOp").addEventListener("click", () => {
            estado.etapaBpmn = 1;
            render();
        });

        el("btnVoltar").addEventListener("click", () => {
            if (estado.abaAtiva !== "movimentar" || estado.etapaBpmn > 1) {
                estado.abaAtiva = "movimentar";
                estado.etapaBpmn = 1;
                render();
            } else {
                window.location.href = "../painel/index.html";
            }
        });

        el("selMotivoAjuste").addEventListener("change", () => {
            renderMovimentacao();
        });
        el("selFornecedorCompra").addEventListener("change", () => {
            estado.fornecedorId = el("selFornecedorCompra").value;
        });
        el("buscaProduto").addEventListener("input", renderSaldos);
        el("filtroCategoria").addEventListener("change", renderSaldos);
        el("limparFiltrosEstoque").addEventListener("click", () => {
            el("buscaProduto").value = "";
            el("filtroCategoria").value = "";
            renderSaldos();
        });
        el("btnAdicionarItemMovimentacao").addEventListener("click", adicionarItemMovimentacao);

        el("formMovimentacao").addEventListener("submit", enviarMovimentacao);
        queryAll(".filtro-hist").forEach((botao) => {
            botao.addEventListener("click", () => {
                estado.filtroHist = botao.dataset.filtro;
                renderHistorico();
            });
        });
    }

    function adicionarItemMovimentacao() {
        if (!estado.produtos.length || estado.itensMovimentacao.length >= estado.produtos.length) return;
        const produtoId = estado.produtoSelecionadoId || "";
        const produto = estado.produtos.find((registro) => registro.id === produtoId);
        estado.itensMovimentacao.push({
            id: estado.proximoItemMovimentacaoId++,
            produtoId,
            quantidade: "",
            precoUnitario: estado.operacao === "Compra" && produto ? produto.precoCusto.toFixed(2) : ""
        });
        estado.produtoSelecionadoId = "";
        renderizarItensMovimentacao();
    }

    function renderizarItensMovimentacao() {
        const lista = el("listaItensMovimentacao");
        lista.replaceChildren();
        const produtosPorId = new Map(estado.produtos.map((produto) => [produto.id, produto]));

        if (!estado.produtos.length) {
            lista.append(criarElemento("p", "item-meta", "Nenhum produto ativo disponível para movimentação."));
            el("btnAdicionarItemMovimentacao").disabled = true;
            atualizarResumoMovimentacao();
            return;
        }

        if (!estado.itensMovimentacao.length) {
            lista.append(criarElemento("p", "item-meta", "Adicione ao menos um produto para continuar."));
        }

        estado.itensMovimentacao.forEach((item, indice) => {
            const linha = criarElemento("article", "movement-item-row");
            linha.dataset.movementItemId = String(item.id);

            const campoProduto = criarElemento("div", "cam");
            const idProduto = `produto-movimentacao-${item.id}`;
            const rotuloProduto = criarElemento("label", "", `Produto ${indice + 1} *`);
            rotuloProduto.htmlFor = idProduto;
            const seletorProduto = document.createElement("select");
            seletorProduto.id = idProduto;
            seletorProduto.required = true;
            seletorProduto.add(new Option("Selecione um produto...", ""));
            estado.produtos.forEach((produto) => {
                seletorProduto.add(new Option(
                    `${produto.nome} (Saldo: ${produto.saldo} un)`,
                    produto.id
                ));
            });
            seletorProduto.value = item.produtoId;
            campoProduto.append(rotuloProduto, seletorProduto);

            const campoQuantidade = criarElemento("div", "cam");
            const idQuantidade = `quantidade-movimentacao-${item.id}`;
            const rotuloQuantidade = criarElemento("label", "", `${rotuloQuantidadeMovimentacao()} *`);
            rotuloQuantidade.htmlFor = idQuantidade;
            const inputQuantidade = document.createElement("input");
            inputQuantidade.id = idQuantidade;
            inputQuantidade.type = "number";
            inputQuantidade.inputMode = "numeric";
            inputQuantidade.min = estado.operacao === "Ajuste" ? "0" : "1";
            inputQuantidade.step = "1";
            inputQuantidade.value = item.quantidade;
            inputQuantidade.placeholder = estado.operacao === "Ajuste" ? "Ex: saldo final" : "Ex: 2";
            inputQuantidade.required = true;
            campoQuantidade.append(rotuloQuantidade, inputQuantidade);

            let inputCusto = null;
            let campoCusto = null;
            if (estado.operacao === "Compra") {
                campoCusto = criarElemento("div", "cam");
                const idCusto = `custo-movimentacao-${item.id}`;
                const rotuloCusto = criarElemento("label", "", `Custo unitário ${indice + 1} *`);
                rotuloCusto.htmlFor = idCusto;
                inputCusto = document.createElement("input");
                inputCusto.id = idCusto;
                inputCusto.type = "number";
                inputCusto.inputMode = "decimal";
                inputCusto.min = "0";
                inputCusto.step = "0.01";
                inputCusto.value = item.precoUnitario;
                inputCusto.placeholder = "Ex: 12,50";
                inputCusto.required = true;
                campoCusto.append(rotuloCusto, inputCusto);
            }

            const detalhes = criarElemento("div", "movement-item-details");
            const criarDetalhe = (rotulo, identificador, classe = "") => {
                const campo = criarElemento("span", classe);
                campo.append(document.createTextNode(`${rotulo}: `));
                const valor = criarElemento("strong", "", "—");
                valor.dataset.movementDetail = identificador;
                campo.append(valor);
                return campo;
            };
            const saldoAtual = criarDetalhe("Saldo atual", "stock");
            const variacao = criarDetalhe("Variação", "delta");
            const novoSaldo = criarDetalhe("Novo saldo", "new-stock");
            const precoUnitario = criarDetalhe("Preço unitário", "price", "movement-sale-detail");
            const subtotal = criarDetalhe("Subtotal", "subtotal", "movement-sale-detail");
            const custoCompra = criarDetalhe("Custo unitário", "purchase-price", "movement-purchase-detail");
            const subtotalCompra = criarDetalhe("Subtotal", "purchase-subtotal", "movement-purchase-detail");

            const remover = criarElemento("button", "mini-btn movement-item-remove", "Remover");
            remover.type = "button";
            remover.setAttribute("aria-label", `Remover produto ${indice + 1} da movimentação`);
            remover.addEventListener("click", () => {
                estado.itensMovimentacao = estado.itensMovimentacao.filter((outro) => outro.id !== item.id);
                renderizarItensMovimentacao();
            });

            detalhes.append(
                saldoAtual,
                variacao,
                novoSaldo,
                precoUnitario,
                subtotal,
                custoCompra,
                subtotalCompra,
                remover
            );
            const erro = criarElemento("p", "movement-item-error err");
            erro.dataset.movementDetail = "error";
            erro.setAttribute("aria-live", "polite");
            linha.append(campoProduto, campoQuantidade);
            if (campoCusto) linha.append(campoCusto);
            linha.append(detalhes, erro);
            lista.append(linha);

            seletorProduto.addEventListener("change", () => {
                item.produtoId = seletorProduto.value;
                const produto = produtosPorId.get(item.produtoId);
                if (estado.operacao === "Compra") {
                    item.precoUnitario = produto ? produto.precoCusto.toFixed(2) : "";
                }
                el("msg").textContent = "";
                el("msg").className = "";
                sincronizarOpcoesProdutosMovimentacao();
                if (inputCusto) inputCusto.value = item.precoUnitario;
                atualizarResumoMovimentacao();
            });
            inputQuantidade.addEventListener("input", () => {
                item.quantidade = inputQuantidade.value;
                el("msg").textContent = "";
                el("msg").className = "";
                atualizarResumoMovimentacao();
            });
            if (inputCusto) {
                inputCusto.addEventListener("input", () => {
                    item.precoUnitario = inputCusto.value;
                    el("msg").textContent = "";
                    el("msg").className = "";
                    atualizarResumoMovimentacao();
                });
            }
        });

        el("btnAdicionarItemMovimentacao").disabled =
            estado.itensMovimentacao.length >= estado.produtos.length;
        sincronizarOpcoesProdutosMovimentacao();
        atualizarResumoMovimentacao();
    }

    function rotuloQuantidadeMovimentacao() {
        return {
            Compra: "Quantidade recebida",
            Venda: "Quantidade vendida",
            Ajuste: "Saldo final após ajuste"
        }[estado.operacao];
    }

    function sincronizarOpcoesProdutosMovimentacao() {
        const itemIdsPorProdutoId = new Map();
        estado.itensMovimentacao.forEach((item) => {
            if (!item.produtoId) return;
            if (!itemIdsPorProdutoId.has(item.produtoId)) itemIdsPorProdutoId.set(item.produtoId, []);
            itemIdsPorProdutoId.get(item.produtoId).push(item.id);
        });

        queryAll("#listaItensMovimentacao select").forEach((seletor) => {
            const itemId = Number(seletor.closest(".movement-item-row").dataset.movementItemId);
            Array.from(seletor.options).forEach((opcao) => {
                if (!opcao.value) return;
                opcao.disabled = (itemIdsPorProdutoId.get(opcao.value) || [])
                    .some((outroItemId) => outroItemId !== itemId);
            });
        });
    }

    function atualizarResumoMovimentacao() {
        const venda = estado.operacao === "Venda";
        const compra = estado.operacao === "Compra";
        el("linhaTotalVenda").classList.toggle("hidden", !venda);
        el("linhaTotalCompra").classList.toggle("hidden", !compra);
        el("linhaTotalReposicao").classList.toggle("hidden", !compra);
        el("linhaTotalAjustes").classList.toggle("hidden", estado.operacao !== "Ajuste");

        let totalCentavos = 0;
        let totalCompraCentavos = 0;
        let totalReposicao = 0;
        let totalAjustes = 0;
        const linhasPorId = new Map(Array.from(queryAll(".movement-item-row"), (linha) => [
            Number(linha.dataset.movementItemId),
            linha
        ]));
        const produtosPorId = new Map(estado.produtos.map((produto) => [produto.id, produto]));
        estado.itensMovimentacao.forEach((item) => {
            const linha = linhasPorId.get(item.id);
            if (!linha) return;

            const produto = produtosPorId.get(item.produtoId);
            const quantidade = item.quantidade === "" ? NaN : Number(item.quantidade);
            const quantidadeValida = Number.isInteger(quantidade)
                && quantidade >= (estado.operacao === "Ajuste" ? 0 : 1);
            const saldoAtual = linha.querySelector('[data-movement-detail="stock"]');
            const variacao = linha.querySelector('[data-movement-detail="delta"]');
            const novoSaldo = linha.querySelector('[data-movement-detail="new-stock"]');
            const precoUnitario = linha.querySelector('[data-movement-detail="price"]');
            const subtotal = linha.querySelector('[data-movement-detail="subtotal"]');
            const custoCompra = linha.querySelector('[data-movement-detail="purchase-price"]');
            const subtotalCompra = linha.querySelector('[data-movement-detail="purchase-subtotal"]');
            const erro = linha.querySelector('[data-movement-detail="error"]');
            const detalhesVenda = linha.querySelectorAll(".movement-sale-detail");
            const detalhesCompra = linha.querySelectorAll(".movement-purchase-detail");

            saldoAtual.textContent = produto ? `${produto.saldo} un` : "—";
            detalhesVenda.forEach((detalhe) => detalhe.classList.toggle("hidden", !venda));
            detalhesCompra.forEach((detalhe) => detalhe.classList.toggle("hidden", !compra));
            if (!produto || !quantidadeValida) {
                variacao.textContent = "—";
                novoSaldo.textContent = "—";
                precoUnitario.textContent = "—";
                subtotal.textContent = "—";
                custoCompra.textContent = "—";
                subtotalCompra.textContent = "—";
                erro.textContent = "";
                return;
            }

            const saldoPrevisto = calcularNovoSaldo(estado.operacao, produto.saldo, quantidade);
            const delta = saldoPrevisto - produto.saldo;
            variacao.textContent = `${delta > 0 ? "+" : ""}${delta} un`;
            novoSaldo.textContent = `${saldoPrevisto} un`;
            novoSaldo.className = saldoPrevisto <= produto.minimo ? "err" : "suc";
            erro.textContent = estado.operacao === "Venda" && quantidade > produto.saldo
                ? `Estoque insuficiente. Disponível: ${produto.saldo} un.`
                : saldoPrevisto <= produto.minimo
                    ? `Atenção: saldo no mínimo ou abaixo dele (${produto.minimo} un).`
                    : "";

            if (venda) {
                const subtotalCentavos = Math.round(quantidade * produto.precoVenda * 100);
                totalCentavos += subtotalCentavos;
                precoUnitario.textContent = formatarMoeda(produto.precoVenda);
                subtotal.textContent = formatarMoeda(subtotalCentavos / 100);
            } else if (compra) {
                totalReposicao += quantidade;
                const preco = item.precoUnitario === "" ? NaN : Number(item.precoUnitario);
                const precoValido = Number.isFinite(preco) && preco >= 0;
                custoCompra.textContent = precoValido ? formatarMoeda(preco) : "—";
                const subtotalCompraCentavos = precoValido
                    ? Math.round(quantidade * Math.round(preco * 100))
                    : 0;
                subtotalCompra.textContent = precoValido ? formatarMoeda(subtotalCompraCentavos / 100) : "—";
                totalCompraCentavos += subtotalCompraCentavos;
            } else {
                totalAjustes += 1;
            }
        });
        el("totalVenda").textContent = formatarMoeda(totalCentavos / 100);
        el("totalCompra").textContent = formatarMoeda(totalCompraCentavos / 100);
        el("totalReposicao").textContent = `${totalReposicao} un`;
        el("totalAjustes").textContent = String(totalAjustes);
    }

    function formatarMoeda(valor) {
        return valor.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
    }

    async function enviarOperacaoMultipla() {
        const mensagem = el("msg");
        mensagem.className = "";
        mensagem.textContent = "";

        if (!estado.itensMovimentacao.length) {
            mensagem.className = "err";
            mensagem.textContent = "Adicione ao menos um produto à movimentação.";
            return;
        }

        const itens = [];
        const produtosEscolhidos = new Set();
        const produtosPorId = new Map(estado.produtos.map((produto) => [produto.id, produto]));
        for (const [indice, item] of estado.itensMovimentacao.entries()) {
            const produto = produtosPorId.get(item.produtoId);
            const quantidade = item.quantidade === "" ? NaN : Number(item.quantidade);
            const quantidadeMinima = estado.operacao === "Ajuste" ? 0 : 1;
            if (!produto) {
                mensagem.className = "err";
                mensagem.textContent = `Selecione o produto da linha ${indice + 1}.`;
                return;
            }
            if (!Number.isInteger(quantidade) || quantidade < quantidadeMinima) {
                mensagem.className = "err";
                mensagem.textContent = estado.operacao === "Ajuste"
                    ? `Informe o saldo final como um número inteiro igual ou maior que zero na linha ${indice + 1}.`
                    : `Informe uma quantidade inteira maior que zero na linha ${indice + 1}.`;
                return;
            }
            if (produtosEscolhidos.has(produto.id)) {
                mensagem.className = "err";
                mensagem.textContent = `${produto.nome} aparece mais de uma vez. Corrija a movimentação para manter uma linha por produto.`;
                return;
            }
            if (estado.operacao === "Venda" && quantidade > produto.saldo) {
                mensagem.className = "err";
                mensagem.textContent = `Estoque insuficiente para ${produto.nome}. Disponível: ${produto.saldo} un.`;
                return;
            }
            const precoUnitario = item.precoUnitario === "" ? NaN : Number(item.precoUnitario);
            if (estado.operacao === "Compra" && (!Number.isFinite(precoUnitario) || precoUnitario < 0)) {
                mensagem.className = "err";
                mensagem.textContent = `Informe um custo unitário válido na linha ${indice + 1}.`;
                return;
            }
            produtosEscolhidos.add(produto.id);
            itens.push({ produto, quantidade, precoUnitario });
        }

        if (estado.operacao === "Ajuste" && !el("selMotivoAjuste").value) {
            mensagem.className = "err";
            mensagem.textContent = "Selecione o motivo do ajuste.";
            return;
        }
        const detalheAjuste = el("inpMotivo").value.trim();
        if (estado.operacao === "Ajuste" && el("selMotivoAjuste").value === "Outro" && !detalheAjuste) {
            mensagem.className = "err";
            mensagem.textContent = "Descreva o motivo do ajuste.";
            return;
        }

        const botao = el("btnEnviarMovimentacao");
        botao.disabled = true;
        botao.textContent = "Registrando...";

        try {
            if (estado.operacao === "Compra") {
                await GestaoService.registrarCompra(
                    supabaseClient,
                    estado.empreendedorId,
                    estado.fornecedorId,
                    itens.map(({ produto, quantidade, precoUnitario }) => ({
                        produtoId: produto.id,
                        quantidade,
                        precoUnitario
                    }))
                );
            } else {
                await GestaoService.registrarMovimentacao(
                    supabaseClient,
                    estado.empreendedorId,
                    estado.operacao,
                    itens.map(({ produto, quantidade }) => ({ produtoId: produto.id, quantidade })),
                    {
                        observacao: estado.operacao === "Ajuste" ? "" : el("inpMotivo").value.trim(),
                        motivoAjuste: estado.operacao === "Ajuste" ? el("selMotivoAjuste").value : "",
                        detalheAjuste: estado.operacao === "Ajuste" ? detalheAjuste : ""
                    }
                );
            }

            const operacaoConcluida = estado.operacao;
            estado.etapaBpmn = 1;
            estado.operacao = "";
            estado.fornecedorId = "";
            estado.produtoSelecionadoId = "";
            estado.itensMovimentacao = [];
            el("formMovimentacao").reset();
            render();

            try {
                await recarregarEstoque();
                el("msgEtapa1").textContent = {
                    Compra: "Entrada / compra registrada; o banco atualizou o estoque e guardou os custos nos itens da compra.",
                    Venda: "Venda registrada com sucesso.",
                    Ajuste: "Ajuste registrado com sucesso."
                }[operacaoConcluida];
                el("msgEtapa1").className = "suc";
            } catch (errorAtualizacao) {
                el("msgEtapa1").textContent = `Movimentação registrada, mas não foi possível atualizar a tela: ${mensagemErro(errorAtualizacao)}`;
                el("msgEtapa1").className = "err";
            }
        } catch (error) {
            mensagem.className = "err";
            mensagem.textContent = `Não foi possível registrar a movimentação: ${mensagemErro(error)}`;
        } finally {
            botao.disabled = false;
            botao.textContent = {
                Compra: "Registrar entrada / compra",
                Venda: "Registrar venda",
                Ajuste: "Registrar ajuste"
            }[estado.operacao] || "Enviar movimentação";
        }
    }

    async function enviarMovimentacao(evento) {
        evento.preventDefault();
        await enviarOperacaoMultipla();
    }

    async function inicializar() {
        configurarEventos();
        if (!(await carregarEmpreendedor())) return;
        await atualizarDados();
        render();
    }

    document.addEventListener("DOMContentLoaded", () => {
        inicializar().catch((error) => {
            const mensagem = `Não foi possível carregar o estoque: ${mensagemErro(error)}`;
            el("msgEtapa1").textContent = mensagem;
            el("msgSaldos").textContent = mensagem;
            el("msgHistorico").textContent = mensagem;
            render();
        });
    });
})();
