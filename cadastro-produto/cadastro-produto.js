(function () {
    "use strict";

    const supabaseClient = window.supabaseClient;
    if (!supabaseClient) {
        throw new Error("Cliente Supabase indisponível. Verifique o carregamento de ../supabase-config.js.");
    }

    const getElement = (id) => document.getElementById(id);
    let empreendedorId = null;

    function mensagemErro(error) {
        return error && error.message ? error.message : String(error);
    }

    function mostrarMensagem(texto, tipo) {
        const mensagem = getElement("msgCadastroProduto");
        mensagem.className = tipo || "";
        mensagem.textContent = texto;
    }

    function encontrarOpcaoPorNome(seletor, nome) {
        const nomeNormalizado = nome.toLocaleLowerCase("pt-BR");
        return Array.from(seletor.options).find((opcao) =>
            opcao.value && opcao.textContent.trim().toLocaleLowerCase("pt-BR") === nomeNormalizado
        );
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

        empreendedorId = empreendedor.id;
        return true;
    }

    async function carregarOpcoes() {
        const [categoriasResult, fornecedoresResult] = await Promise.allSettled([
            GestaoService.listarCategorias(supabaseClient, empreendedorId),
            GestaoService.listarFornecedores(supabaseClient, empreendedorId)
        ]);

        const seletorCategoria = getElement("selCategoriaProduto");
        seletorCategoria.replaceChildren(new Option("Selecione uma categoria", "", true, true));
        seletorCategoria.options[0].disabled = true;
        getElement("selFornecedorProduto").replaceChildren(new Option("Sem fornecedor", ""));

        if (categoriasResult.status === "fulfilled") {
            categoriasResult.value.forEach((categoria) => {
                seletorCategoria.add(new Option(categoria.nome, categoria.id));
            });
        }
        if (fornecedoresResult.status === "fulfilled") {
            fornecedoresResult.value.forEach((fornecedor) => {
                getElement("selFornecedorProduto").add(new Option(fornecedor.nome, fornecedor.id));
            });
        }

        const avisos = [];
        if (categoriasResult.status === "rejected") {
            avisos.push(`Categorias: ${mensagemErro(categoriasResult.reason)}. O cadastro exige uma categoria.`);
        }
        if (fornecedoresResult.status === "rejected") {
            avisos.push(`Fornecedores: ${mensagemErro(fornecedoresResult.reason)}. O cadastro continua disponível sem fornecedor.`);
        }
        if (avisos.length) {
            mostrarMensagem(avisos.join(" · "), "err");
        }
    }

    async function salvarFornecedor() {
        const nome = getElement("inpNomeFornecedor").value.trim();
        if (!nome) {
            getElement("inpNomeFornecedor").focus();
            getElement("msgFornecedor").className = "err";
            getElement("msgFornecedor").textContent = "Informe o nome do fornecedor.";
            return;
        }

        const seletor = getElement("selFornecedorProduto");
        const existente = encontrarOpcaoPorNome(seletor, nome);
        if (existente) {
            seletor.value = existente.value;
            getElement("formNovoFornecedor").classList.add("hidden");
            getElement("btnAbrirFornecedor").setAttribute("aria-expanded", "false");
            getElement("msgFornecedor").className = "suc";
            getElement("msgFornecedor").textContent = "Esse fornecedor já existe e foi selecionado.";
            return;
        }

        const botao = getElement("btnSalvarFornecedor");
        botao.disabled = true;
        botao.textContent = "Salvando...";
        getElement("msgFornecedor").className = "";
        getElement("msgFornecedor").textContent = "";
        let fornecedorCriado = false;

        try {
            await GestaoService.criarFornecedor(supabaseClient, empreendedorId, nome);
            fornecedorCriado = true;

            const fornecedores = await GestaoService.listarFornecedores(supabaseClient, empreendedorId);
            const criado = fornecedores.find((fornecedor) =>
                fornecedor.nome.trim().toLocaleLowerCase("pt-BR") === nome.toLocaleLowerCase("pt-BR")
            );
            if (!criado) {
                getElement("msgFornecedor").className = "err";
                getElement("msgFornecedor").textContent = "Fornecedor cadastrado, mas não aparece na lista. Verifique a política SELECT da tabela fornecedor.";
                return;
            }

            seletor.replaceChildren(new Option("Sem fornecedor", ""));
            fornecedores.forEach((fornecedor) => seletor.add(new Option(fornecedor.nome, fornecedor.id)));
            seletor.value = criado.id;
            getElement("inpNomeFornecedor").value = "";
            getElement("formNovoFornecedor").classList.add("hidden");
            getElement("btnAbrirFornecedor").setAttribute("aria-expanded", "false");
            getElement("msgFornecedor").className = "suc";
            getElement("msgFornecedor").textContent = "Fornecedor cadastrado e selecionado.";
        } catch (error) {
            getElement("msgFornecedor").className = "err";
            getElement("msgFornecedor").textContent = fornecedorCriado
                ? `Fornecedor cadastrado, mas ocorreu um erro ao atualizar a lista: ${mensagemErro(error)}`
                : `Não foi possível cadastrar o fornecedor: ${mensagemErro(error)}`;
        } finally {
            botao.disabled = false;
            botao.textContent = "Salvar fornecedor";
        }
    }

    async function salvarCategoria() {
        const nome = getElement("inpNomeCategoria").value.trim();
        if (!nome) {
            getElement("inpNomeCategoria").focus();
            getElement("msgCategoria").className = "err";
            getElement("msgCategoria").textContent = "Informe o nome da categoria.";
            return;
        }

        const seletor = getElement("selCategoriaProduto");
        const existente = encontrarOpcaoPorNome(seletor, nome);
        if (existente) {
            seletor.value = existente.value;
            getElement("formNovaCategoria").classList.add("hidden");
            getElement("btnAbrirCategoria").setAttribute("aria-expanded", "false");
            getElement("msgCategoria").className = "suc";
            getElement("msgCategoria").textContent = "Essa categoria já existe e foi selecionada.";
            return;
        }

        const botao = getElement("btnSalvarCategoria");
        botao.disabled = true;
        botao.textContent = "Salvando...";
        getElement("msgCategoria").className = "";
        getElement("msgCategoria").textContent = "";
        let categoriaCriada = false;

        try {
            await GestaoService.criarCategoria(supabaseClient, empreendedorId, nome);
            categoriaCriada = true;

            const { data: categorias, error: erroConsulta } = await supabaseClient
                .from("categoria_produto")
                .select("id, nome")
                .eq("empreendedor_id", empreendedorId)
                .order("nome");
            if (erroConsulta) {
                getElement("msgCategoria").className = "err";
                getElement("msgCategoria").textContent = `Categoria cadastrada, mas não foi possível atualizar a lista: ${mensagemErro(erroConsulta)}`;
                return;
            }

            seletor.replaceChildren(new Option("Sem categoria", ""));
            (categorias || []).forEach((categoria) => {
                seletor.add(new Option(categoria.nome, categoria.id));
            });
            const criada = (categorias || []).find((categoria) =>
                categoria.nome.trim().toLocaleLowerCase("pt-BR") === nome.toLocaleLowerCase("pt-BR")
            );

            if (!criada) {
                getElement("msgCategoria").className = "err";
                getElement("msgCategoria").textContent = "Categoria cadastrada, mas não aparece na lista. Verifique a política SELECT da tabela categoria_produto.";
                return;
            }

            seletor.value = criada.id;
            getElement("inpNomeCategoria").value = "";
            getElement("formNovaCategoria").classList.add("hidden");
            getElement("btnAbrirCategoria").setAttribute("aria-expanded", "false");
            getElement("msgCategoria").className = "suc";
            getElement("msgCategoria").textContent = "Categoria cadastrada e selecionada.";
        } catch (error) {
            getElement("msgCategoria").className = "err";
            getElement("msgCategoria").textContent = categoriaCriada
                ? `Categoria cadastrada, mas ocorreu um erro ao atualizar a lista: ${mensagemErro(error)}`
                : `Não foi possível cadastrar a categoria: ${mensagemErro(error)}`;
        } finally {
            botao.disabled = false;
            botao.textContent = "Salvar categoria";
        }
    }

    async function salvarProduto(evento) {
        evento.preventDefault();
        const formulario = getElement("formCadastroProduto");
        const nome = getElement("inpNomeProduto").value.trim();
        if (!nome) {
            getElement("inpNomeProduto").focus();
            mostrarMensagem("Informe o nome do produto.", "err");
            return;
        }
        if (!formulario.checkValidity()) {
            formulario.reportValidity();
            return;
        }

        const produto = {
            empreendedor_id: empreendedorId,
            nome,
            preco_custo: Number(getElement("inpPrecoCusto").value),
            preco_venda: Number(getElement("inpPrecoVenda").value),
            quantidade: Number(getElement("inpQuantidadeInicial").value),
            estoque_minimo: Number(getElement("inpEstoqueMinimo").value),
            categoria_id: getElement("selCategoriaProduto").value,
            fornecedor_id: getElement("selFornecedorProduto").value || null,
            ativo: true
        };
        if (
            !Number.isFinite(produto.preco_custo) ||
            !Number.isFinite(produto.preco_venda) ||
            produto.preco_custo < 0 ||
            produto.preco_venda < 0 ||
            !Number.isInteger(produto.quantidade) ||
            !Number.isInteger(produto.estoque_minimo) ||
            produto.quantidade < 0 ||
            produto.estoque_minimo < 0
        ) {
            mostrarMensagem("Os preços não podem ser negativos e as quantidades devem ser inteiras e maiores ou iguais a zero.", "err");
            return;
        }

        const botao = getElement("btnSalvarProduto");
        botao.disabled = true;
        botao.textContent = "Salvando...";
        mostrarMensagem("", "");

        try {
            await GestaoService.criarProduto(supabaseClient, empreendedorId, produto);

            formulario.reset();
            mostrarMensagem("Produto cadastrado com sucesso.", "suc");
        } catch (error) {
            mostrarMensagem(`Não foi possível cadastrar o produto: ${mensagemErro(error)}`, "err");
        } finally {
            botao.disabled = false;
            botao.textContent = "Salvar produto";
        }
    }

    document.addEventListener("DOMContentLoaded", async () => {
        getElement("formCadastroProduto").addEventListener("submit", salvarProduto);
        getElement("btnAbrirCategoria").addEventListener("click", () => {
            const painel = getElement("formNovaCategoria");
            const abrir = painel.classList.contains("hidden");
            painel.classList.toggle("hidden", !abrir);
            getElement("btnAbrirCategoria").setAttribute("aria-expanded", String(abrir));
            getElement("msgCategoria").textContent = "";
            if (abrir) getElement("inpNomeCategoria").focus();
        });
        getElement("btnCancelarCategoria").addEventListener("click", () => {
            getElement("formNovaCategoria").classList.add("hidden");
            getElement("btnAbrirCategoria").setAttribute("aria-expanded", "false");
            getElement("inpNomeCategoria").value = "";
            getElement("msgCategoria").textContent = "";
        });
        getElement("btnSalvarCategoria").addEventListener("click", salvarCategoria);
        getElement("btnAbrirFornecedor").addEventListener("click", () => {
            const painel = getElement("formNovoFornecedor");
            const abrir = painel.classList.contains("hidden");
            painel.classList.toggle("hidden", !abrir);
            getElement("btnAbrirFornecedor").setAttribute("aria-expanded", String(abrir));
            getElement("msgFornecedor").textContent = "";
            if (abrir) getElement("inpNomeFornecedor").focus();
        });
        getElement("btnCancelarFornecedor").addEventListener("click", () => {
            getElement("formNovoFornecedor").classList.add("hidden");
            getElement("btnAbrirFornecedor").setAttribute("aria-expanded", "false");
            getElement("inpNomeFornecedor").value = "";
            getElement("msgFornecedor").textContent = "";
        });
        getElement("btnSalvarFornecedor").addEventListener("click", salvarFornecedor);
        getElement("inpNomeFornecedor").addEventListener("keydown", (evento) => {
            if (evento.key === "Enter") {
                evento.preventDefault();
                salvarFornecedor();
            }
        });
        getElement("inpNomeCategoria").addEventListener("keydown", (evento) => {
            if (evento.key === "Enter") {
                evento.preventDefault();
                salvarCategoria();
            }
        });
        try {
            if (!(await carregarEmpreendedor())) return;
            await carregarOpcoes();
        } catch (error) {
            mostrarMensagem(`Não foi possível preparar o cadastro: ${mensagemErro(error)}`, "err");
        }
    });
})();
