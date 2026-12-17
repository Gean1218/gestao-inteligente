package com.exemplo.bot.service;

import com.exemplo.bot.repository.GestaoRepository;
import com.exemplo.bot.repository.GestaoRepository.Categoria;
import com.exemplo.bot.repository.GestaoRepository.ItemVenda;
import com.exemplo.bot.repository.GestaoRepository.ProdutoEstoque;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.text.Normalizer;
import java.text.NumberFormat;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.stream.Collectors;
import java.util.stream.IntStream;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.core.NestedExceptionUtils;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

@Service
public class ConversaService {

    private static final Logger log = LoggerFactory.getLogger(ConversaService.class);
    private static final Duration VALIDADE = Duration.ofMinutes(10);
    private static final int LIMITE_LISTA = 30;
    private static final BigDecimal LIMITE_VALOR = new BigDecimal("9999999");
    private static final Set<String> SIM = Set.of("sim", "s", "confirmar", "confirmo", "ok");
    private static final Set<String> NAO = Set.of("nao", "não", "n");

    private static final String MENU_TIPO = """
            *Registrar*
            1 - Venda
            2 - Entrada de estoque
            3 - Ajuste de estoque

            Responda com o número (ou envie *cancelar*).""";

    private enum Etapa {
        TIPO,
        VENDA_PRODUTO, VENDA_QTD, VENDA_PRECO, VENDA_MAIS, VENDA_CONFIRMA,
        MOV_PRODUTO, MOV_QTD, MOV_CONFIRMA,
        CAD_NOME, CAD_CATEGORIA, CAD_CUSTO, CAD_VENDA, CAD_INICIAL, CAD_MINIMO, CAD_CONFIRMA
    }

    private static class Conversa {
        final String telefone;
        final String dono;
        Etapa etapa;
        Instant expira = Instant.now().plus(VALIDADE);

        List<ProdutoEstoque> todos = List.of();
        List<ProdutoEstoque> opcoes = List.of();

        final List<ItemVenda> itens = new ArrayList<>();
        ProdutoEstoque produto;
        int quantidade;

        String tipo;

        String nome;
        List<Categoria> categorias = List.of();
        String categoriaId;
        String categoriaNome;
        BigDecimal custo;
        BigDecimal venda;
        int inicial;
        int minimo;

        Conversa(String telefone, String dono, Etapa etapa) {
            this.telefone = telefone;
            this.dono = dono;
            this.etapa = etapa;
        }
    }

    private record Escolha(ProdutoEstoque produto, String mensagem) {}

    private final GestaoRepository repo;
    private final Map<String, Conversa> conversas = new ConcurrentHashMap<>();
    private final Map<String, Object> travas = new ConcurrentHashMap<>();

    public ConversaService(GestaoRepository repo) {
        this.repo = repo;
    }

    public boolean emAndamento(String telefone) {
        Conversa c = conversas.get(telefone);
        if (c == null) {
            return false;
        }
        if (c.expira.isBefore(Instant.now())) {
            conversas.remove(telefone, c);
            return false;
        }
        return true;
    }

    public void cancelar(String telefone) {
        conversas.remove(telefone);
    }

    public String iniciarMovimento(String telefone, String dono) {
        conversas.put(telefone, new Conversa(telefone, dono, Etapa.TIPO));
        return MENU_TIPO;
    }

    public String iniciarCadastro(String telefone, String dono) {
        conversas.put(telefone, new Conversa(telefone, dono, Etapa.CAD_NOME));
        return "*Cadastrar produto*\nQual o nome do produto?\n(a qualquer momento, envie *cancelar*)";
    }

    public Optional<String> continuar(String telefone, String dono, String texto) {
        synchronized (travas.computeIfAbsent(telefone, k -> new Object())) {
            Conversa c = conversas.get(telefone);
            if (c == null || !c.dono.equals(dono) || c.expira.isBefore(Instant.now())) {
                conversas.remove(telefone);
                return Optional.empty();
            }
            c.expira = Instant.now().plus(VALIDADE);
            return Optional.of(avancar(c, texto.trim()));
        }
    }

    @Scheduled(fixedDelay = 600_000)
    void limparExpiradas() {
        Instant agora = Instant.now();
        conversas.values().removeIf(c -> c.expira.isBefore(agora));
    }

    private String avancar(Conversa c, String t) {
        try {
            return switch (c.etapa) {
                case TIPO -> escolherTipo(c, t);
                case VENDA_PRODUTO -> vendaProduto(c, t);
                case VENDA_QTD -> vendaQuantidade(c, t);
                case VENDA_PRECO -> vendaPreco(c, t);
                case VENDA_MAIS -> vendaMais(c, t);
                case VENDA_CONFIRMA -> vendaConfirma(c, t);
                case MOV_PRODUTO -> movProduto(c, t);
                case MOV_QTD -> movQuantidade(c, t);
                case MOV_CONFIRMA -> movConfirma(c, t);
                case CAD_NOME -> cadNome(c, t);
                case CAD_CATEGORIA -> cadCategoria(c, t);
                case CAD_CUSTO -> cadCusto(c, t);
                case CAD_VENDA -> cadVenda(c, t);
                case CAD_INICIAL -> cadInicial(c, t);
                case CAD_MINIMO -> cadMinimo(c, t);
                case CAD_CONFIRMA -> cadConfirma(c, t);
            };
        } catch (RuntimeException e) {
            log.error("Erro na conversa de {} (etapa {})", c.telefone, c.etapa, e);
            fim(c);
            return "Não consegui concluir: " + motivo(e)
                    + "\nNada foi gravado. Envie 4 ou 5 para tentar de novo.";
        }
    }

    private String escolherTipo(Conversa c, String t) {
        return switch (t) {
            case "1" -> iniciarVenda(c);
            case "2" -> iniciarMov(c, "entrada");
            case "3" -> iniciarMov(c, "ajuste");
            default -> "Não entendi. Responda 1, 2 ou 3 (ou *cancelar*).\n\n" + MENU_TIPO;
        };
    }

    private String iniciarVenda(Conversa c) {
        c.todos = repo.produtosAtivos(c.dono).stream().filter(p -> p.quantidade() > 0).toList();
        if (c.todos.isEmpty()) {
            fim(c);
            return "Nenhum produto com estoque para vender. Envie 5 para cadastrar um produto.";
        }
        c.itens.clear();
        c.etapa = Etapa.VENDA_PRODUTO;
        return pedirProduto(c, "Qual produto foi vendido?");
    }

    private String vendaProduto(Conversa c, String t) {
        Escolha e = escolher(c, t);
        if (e.produto() == null) {
            return e.mensagem();
        }
        int disponivel = disponivel(c, e.produto());
        if (disponivel <= 0) {
            return "Todo o estoque de *" + e.produto().nome() + "* já está nesta venda. Escolha outro produto.";
        }
        c.produto = e.produto();
        c.etapa = Etapa.VENDA_QTD;
        return "Quantas unidades de *" + c.produto.nome() + "*? (disponível: " + disponivel + ")";
    }

    private String vendaQuantidade(Conversa c, String t) {
        Integer q = inteiro(t);
        if (q == null || q <= 0) {
            return "Envie um número inteiro maior que zero.";
        }
        int disponivel = disponivel(c, c.produto);
        if (q > disponivel) {
            return "Só tem " + disponivel + " un. disponível. Envie uma quantidade menor.";
        }
        c.quantidade = q;
        c.etapa = Etapa.VENDA_PRECO;
        return "Preço de cada unidade: " + reais(c.produto.precoVenda())
                + "\nEnvie outro valor ou *ok* para manter.";
    }

    private String vendaPreco(Conversa c, String t) {
        BigDecimal preco;
        if (SIM.contains(t.toLowerCase(Locale.ROOT))) {
            preco = c.produto.precoVenda();
        } else {
            preco = dinheiro(t);
            if (preco == null) {
                return "Não entendi o valor. Exemplo: 25,90 (ou *ok* para manter " + reais(c.produto.precoVenda()) + ").";
            }
        }
        c.itens.add(new ItemVenda(c.produto, c.quantidade, preco));
        c.etapa = Etapa.VENDA_MAIS;
        return resumoItens(c.itens) + "\n\n1 - Adicionar outro produto\n2 - Finalizar venda";
    }

    private String vendaMais(Conversa c, String t) {
        if (t.equals("1")) {
            c.etapa = Etapa.VENDA_PRODUTO;
            return pedirProduto(c, "Qual o próximo produto?");
        }
        if (t.equals("2")) {
            c.etapa = Etapa.VENDA_CONFIRMA;
            return "*Confirme a venda*\n" + resumoItens(c.itens)
                    + "\nLucro estimado: " + reais(lucro(c.itens))
                    + "\n\nResponda *sim* para registrar ou *cancelar*.";
        }
        return "Responda 1 para adicionar outro produto ou 2 para finalizar.";
    }

    private String vendaConfirma(Conversa c, String t) {
        String r = t.toLowerCase(Locale.ROOT);
        if (NAO.contains(r)) {
            fim(c);
            return "Venda cancelada.";
        }
        if (!SIM.contains(r)) {
            return "Responda *sim* para registrar ou *cancelar*.";
        }
        repo.registrarVenda(c.dono, c.itens);
        fim(c);

        StringBuilder sb = new StringBuilder("✅ Venda registrada!\nTotal: " + reais(total(c.itens))
                + "\nLucro estimado: " + reais(lucro(c.itens)));
        try {
            Set<String> vistos = new LinkedHashSet<>();
            for (ItemVenda item : c.itens) {
                if (vistos.add(item.produto().id())) {
                    sb.append(alertaSaldo(c.dono, item.produto()));
                }
            }
        } catch (RuntimeException e) {
            log.warn("Venda gravada, mas não consegui checar o estoque mínimo", e);
        }
        return sb.toString();
    }

    private int disponivel(Conversa c, ProdutoEstoque p) {
        int usado = c.itens.stream()
                .filter(i -> i.produto().id().equals(p.id()))
                .mapToInt(ItemVenda::quantidade)
                .sum();
        return p.quantidade() - usado;
    }

    private String iniciarMov(Conversa c, String tipo) {
        c.todos = repo.produtosAtivos(c.dono);
        if (c.todos.isEmpty()) {
            fim(c);
            return "Você ainda não tem produtos. Envie 5 para cadastrar o primeiro.";
        }
        c.tipo = tipo;
        c.etapa = Etapa.MOV_PRODUTO;
        return pedirProduto(c, tipo.equals("entrada") ? "Entrada de qual produto?" : "Ajustar o estoque de qual produto?");
    }

    private String movProduto(Conversa c, String t) {
        Escolha e = escolher(c, t);
        if (e.produto() == null) {
            return e.mensagem();
        }
        c.produto = e.produto();
        c.etapa = Etapa.MOV_QTD;
        if (c.tipo.equals("entrada")) {
            return "Quantas unidades de *" + c.produto.nome() + "* entraram? (hoje: " + c.produto.quantidade() + ")";
        }
        return "Qual é a quantidade *real* de *" + c.produto.nome() + "* agora? (no sistema: " + c.produto.quantidade() + ")";
    }

    private String movQuantidade(Conversa c, String t) {
        Integer q = inteiro(t);
        boolean entrada = c.tipo.equals("entrada");
        if (q == null || (entrada && q <= 0)) {
            return entrada ? "Envie um número inteiro maior que zero." : "Envie um número inteiro (0 ou mais).";
        }
        int atual = c.produto.quantidade();
        if (!entrada && q == atual) {
            fim(c);
            return "O estoque de *" + c.produto.nome() + "* já está em " + atual + " un. Nada a ajustar.";
        }
        c.quantidade = q;
        c.etapa = Etapa.MOV_CONFIRMA;
        String resumo = entrada
                ? "Entrada de " + q + " un. de *" + c.produto.nome() + "*\nEstoque: " + atual + " → " + (atual + q)
                : "Ajuste de *" + c.produto.nome() + "*\nEstoque: " + atual + " → " + q;
        return "*Confirme*\n" + resumo + "\n\nResponda *sim* para registrar ou *cancelar*.";
    }

    private String movConfirma(Conversa c, String t) {
        String r = t.toLowerCase(Locale.ROOT);
        if (NAO.contains(r)) {
            fim(c);
            return "Cancelado.";
        }
        if (!SIM.contains(r)) {
            return "Responda *sim* para registrar ou *cancelar*.";
        }
        repo.movimentar(c.dono, c.produto.id(), c.tipo, c.quantidade, "Registrado pelo WhatsApp");
        fim(c);

        String titulo = c.tipo.equals("entrada") ? "✅ Entrada registrada!" : "✅ Ajuste registrado!";
        try {
            var saldo = repo.saldo(c.dono, c.produto.id());
            return titulo + "\n*" + c.produto.nome() + "*: " + saldo.quantidade() + " un."
                    + (saldo.quantidade() <= saldo.minimo() ? " ⚠️ (mín. " + saldo.minimo() + ")" : "");
        } catch (RuntimeException e) {
            log.warn("Movimentação gravada, mas não consegui ler o novo saldo", e);
            return titulo;
        }
    }

    private String cadNome(Conversa c, String t) {
        if (t.isBlank() || t.length() > 120) {
            return "Envie um nome com até 120 caracteres.";
        }
        if (repo.produtoExiste(c.dono, t)) {
            return "Já existe um produto com esse nome. Envie outro nome (ou *cancelar*).";
        }
        c.nome = t.strip();
        try {
            c.categorias = repo.categorias(c.dono);
        } catch (RuntimeException e) {
            log.warn("Não consegui listar as categorias; seguindo sem categoria", e);
            c.categorias = List.of();
        }
        if (c.categorias.isEmpty()) {
            c.etapa = Etapa.CAD_CUSTO;
            return "Qual o preço de *custo*? (ex.: 12,50)";
        }
        c.etapa = Etapa.CAD_CATEGORIA;
        String lista = IntStream.range(0, c.categorias.size())
                .mapToObj(i -> (i + 1) + " - " + c.categorias.get(i).nome())
                .collect(Collectors.joining("\n"));
        return "Qual a categoria?\n0 - Sem categoria\n" + lista + "\n\nEnvie o número.";
    }

    private String cadCategoria(Conversa c, String t) {
        Integer n = inteiro(t);
        if (n == null || n > c.categorias.size()) {
            return "Envie um número de 0 a " + c.categorias.size() + ".";
        }
        if (n == 0) {
            c.categoriaId = null;
            c.categoriaNome = null;
        } else {
            c.categoriaId = c.categorias.get(n - 1).id();
            c.categoriaNome = c.categorias.get(n - 1).nome();
        }
        c.etapa = Etapa.CAD_CUSTO;
        return "Qual o preço de *custo*? (ex.: 12,50)";
    }

    private String cadCusto(Conversa c, String t) {
        BigDecimal v = dinheiro(t);
        if (v == null) {
            return "Não entendi o valor. Exemplo: 12,50";
        }
        c.custo = v;
        c.etapa = Etapa.CAD_VENDA;
        return "Qual o preço de *venda*? (ex.: 25,90)";
    }

    private String cadVenda(Conversa c, String t) {
        BigDecimal v = dinheiro(t);
        if (v == null) {
            return "Não entendi o valor. Exemplo: 25,90";
        }
        c.venda = v;
        c.etapa = Etapa.CAD_INICIAL;
        return "Quantas unidades você tem em estoque agora? (0 se ainda não tem)";
    }

    private String cadInicial(Conversa c, String t) {
        Integer n = inteiro(t);
        if (n == null) {
            return "Envie um número inteiro (0 ou mais).";
        }
        c.inicial = n;
        c.etapa = Etapa.CAD_MINIMO;
        return "Qual o estoque *mínimo*? Quando chegar nesse valor, eu te aviso. (0 = avisar só quando acabar)";
    }

    private String cadMinimo(Conversa c, String t) {
        Integer n = inteiro(t);
        if (n == null) {
            return "Envie um número inteiro (0 ou mais).";
        }
        c.minimo = n;
        c.etapa = Etapa.CAD_CONFIRMA;
        return "*Confirme o cadastro*\n"
                + "Nome: " + c.nome + "\n"
                + "Categoria: " + (c.categoriaNome == null ? "—" : c.categoriaNome) + "\n"
                + "Custo: " + reais(c.custo) + "\n"
                + "Venda: " + reais(c.venda) + "\n"
                + "Estoque inicial: " + c.inicial + " un.\n"
                + "Mínimo: " + c.minimo + " un."
                + (c.venda.compareTo(c.custo) < 0 ? "\n⚠️ O preço de venda está menor que o de custo." : "")
                + "\n\nResponda *sim* para cadastrar ou *cancelar*.";
    }

    private String cadConfirma(Conversa c, String t) {
        String r = t.toLowerCase(Locale.ROOT);
        if (NAO.contains(r)) {
            fim(c);
            return "Cadastro cancelado.";
        }
        if (!SIM.contains(r)) {
            return "Responda *sim* para cadastrar ou *cancelar*.";
        }
        repo.cadastrarProduto(c.dono, c.nome, c.categoriaId, c.custo, c.venda, c.minimo, c.inicial);
        fim(c);
        return "✅ Produto cadastrado: *" + c.nome + "*\nEstoque: " + c.inicial + " un. (mín. " + c.minimo + ")";
    }

    private void fim(Conversa c) {
        conversas.remove(c.telefone, c);
    }

    private String pedirProduto(Conversa c, String titulo) {
        c.opcoes = c.todos.stream().limit(LIMITE_LISTA).toList();
        String resto = c.todos.size() > LIMITE_LISTA
                ? "\n…e mais " + (c.todos.size() - LIMITE_LISTA) + " (envie parte do nome para buscar)"
                : "";
        return titulo + "\n" + lista(c.opcoes) + resto + "\n\nEnvie o *número* ou parte do *nome*.";
    }

    private String lista(List<ProdutoEstoque> produtos) {
        return IntStream.range(0, produtos.size())
                .mapToObj(i -> (i + 1) + " - " + produtos.get(i).nome() + " (" + produtos.get(i).quantidade() + " un.)")
                .collect(Collectors.joining("\n"));
    }

    private Escolha escolher(Conversa c, String entrada) {
        if (entrada.matches("\\d{1,3}")) {
            int n = Integer.parseInt(entrada);
            if (n >= 1 && n <= c.opcoes.size()) {
                return new Escolha(c.opcoes.get(n - 1), null);
            }
            return new Escolha(null, "Número fora da lista. Envie de 1 a " + c.opcoes.size() + " ou parte do nome.");
        }
        String busca = semAcento(entrada);
        List<ProdutoEstoque> achados = c.todos.stream()
                .filter(p -> semAcento(p.nome()).contains(busca))
                .toList();
        if (achados.size() == 1) {
            return new Escolha(achados.get(0), null);
        }
        if (achados.isEmpty()) {
            return new Escolha(null, "Não encontrei esse produto. Envie o número ou parte do nome.");
        }
        c.opcoes = achados.stream().limit(LIMITE_LISTA).toList();
        return new Escolha(null, "Achei mais de um:\n" + lista(c.opcoes) + "\n\nEnvie o número do que você quer.");
    }

    private String alertaSaldo(String dono, ProdutoEstoque p) {
        var saldo = repo.saldo(dono, p.id());
        if (saldo.quantidade() <= saldo.minimo()) {
            return "\n⚠️ " + p.nome() + ": " + saldo.quantidade() + " un. (mín. " + saldo.minimo() + ")";
        }
        return "";
    }

    private String resumoItens(List<ItemVenda> itens) {
        String linhas = itens.stream()
                .map(i -> "• " + i.quantidade() + "x " + i.produto().nome() + " — "
                        + reais(i.precoUnitario().multiply(BigDecimal.valueOf(i.quantidade()))))
                .collect(Collectors.joining("\n"));
        return linhas + "\nTotal: " + reais(total(itens));
    }

    private static BigDecimal total(List<ItemVenda> itens) {
        return itens.stream()
                .map(i -> i.precoUnitario().multiply(BigDecimal.valueOf(i.quantidade())))
                .reduce(BigDecimal.ZERO, BigDecimal::add);
    }

    private static BigDecimal lucro(List<ItemVenda> itens) {
        return itens.stream()
                .map(i -> i.precoUnitario().subtract(i.produto().precoCusto())
                        .multiply(BigDecimal.valueOf(i.quantidade())))
                .reduce(BigDecimal.ZERO, BigDecimal::add);
    }

    private static Integer inteiro(String t) {
        return t.matches("\\d{1,6}") ? Integer.valueOf(t) : null;
    }

    private static BigDecimal dinheiro(String t) {
        String s = t.toLowerCase(Locale.ROOT).replace("r$", "").replace(" ", "");
        if (s.matches("\\d{1,3}(\\.\\d{3})+(,\\d{1,2})?")) {
            s = s.replace(".", "").replace(',', '.');
        } else if (s.matches("\\d+([.,]\\d{1,2})?")) {
            s = s.replace(',', '.');
        } else {
            return null;
        }
        BigDecimal valor = new BigDecimal(s).setScale(2, RoundingMode.HALF_UP);
        return valor.compareTo(LIMITE_VALOR) > 0 ? null : valor;
    }

    private static String semAcento(String s) {
        return Normalizer.normalize(s, Normalizer.Form.NFD)
                .replaceAll("\\p{M}", "")
                .toLowerCase(Locale.ROOT)
                .trim();
    }

    private static String reais(BigDecimal valor) {
        return NumberFormat.getCurrencyInstance(Locale.forLanguageTag("pt-BR")).format(valor)
                .replace('\u00A0', ' ');
    }

    private static String motivo(RuntimeException e) {
        String m = NestedExceptionUtils.getMostSpecificCause(e).getMessage();
        if (m == null || m.isBlank()) {
            return "erro inesperado";
        }
        String linha = m.lines().findFirst().orElse(m).replaceFirst("^ERROR:\\s*", "");
        return linha.length() > 160 ? linha.substring(0, 160) + "…" : linha;
    }
}