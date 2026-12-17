package com.exemplo.bot.service;

import com.exemplo.bot.repository.GestaoRepository;
import com.lowagie.text.Document;
import com.lowagie.text.FontFactory;
import com.lowagie.text.Paragraph;
import com.lowagie.text.Phrase;
import com.lowagie.text.pdf.PdfPTable;
import com.lowagie.text.pdf.PdfWriter;
import java.io.ByteArrayOutputStream;
import java.math.BigDecimal;
import java.text.NumberFormat;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.Locale;
import java.util.stream.Collectors;
import org.springframework.stereotype.Service;

@Service
public class BotMenuService {

    public record Resposta(String texto, String nomeArquivo, byte[] arquivo) {
        static Resposta de(String texto) {
            return new Resposta(texto, null, null);
        }
    }

    private static final ZoneId FUSO = ZoneId.of("America/Sao_Paulo");
    private static final DateTimeFormatter DATA_HORA = DateTimeFormatter.ofPattern("dd/MM HH:mm");
    private static final DateTimeFormatter DATA = DateTimeFormatter.ofPattern("dd/MM/yyyy");
    private static final String TEXTO_MENU = """
            *Gerenciamento Bot*
            1 - Resumo do painel
            2 - Estoque e alertas
            3 - Histórico
            4 - Registrar venda, entrada ou ajuste
            5 - Cadastrar produto
            6 - Relatório do estoque
            """;

    private final GestaoRepository repository;
    private final ConversaService conversaService;

    public BotMenuService(GestaoRepository repository, ConversaService conversaService) {
        this.repository = repository;
        this.conversaService = conversaService;
    }

    public Resposta responder(String telefone, String texto) {
        String empreendedorId = repository.donoPorTelefone(telefone).orElse(null);
        if (empreendedorId == null) {
            return Resposta.de("Este número não tem acesso ao sistema.");
        }
        String comando = texto.trim().toLowerCase(Locale.ROOT).replaceAll("\\s+", " ");

        if (conversaService.emAndamento(telefone)) {
            if (Set.of("cancelar", "menu", "sair").contains(comando)) {
                conversaService.cancelar(telefone);
                return Resposta.de("Operação cancelada.\n\n" + TEXTO_MENU);
            }
            var respostaConversa = conversaService.continuar(telefone, empreendedorId, texto);
            if (respostaConversa.isPresent()) {
                return Resposta.de(respostaConversa.get());
            }
        }

        return switch (comando) {
            case "1" -> Resposta.de(resumo(empreendedorId));
            case "2" -> Resposta.de(estoque(empreendedorId));
            case "3" -> Resposta.de(historico(empreendedorId));
            case "4" -> Resposta.de(conversaService.iniciarMovimento(telefone, empreendedorId));
            case "5" -> Resposta.de(conversaService.iniciarCadastro(telefone, empreendedorId));
            case "6" -> pdfEstoque(empreendedorId);
            case "6 vendas" -> pdfVendas(empreendedorId);
            case "6 financeiro" -> pdfFinanceiro(empreendedorId);
            default -> Resposta.de(TEXTO_MENU);
        };
    }

    private OffsetDateTime inicioDoMes() {
        return LocalDate.now(FUSO).withDayOfMonth(1).atStartOfDay(FUSO).toOffsetDateTime();
    }

    private String resumo(String empreendedorId) {
        var inicio = inicioDoMes();
        var fim = inicio.plusMonths(1);
        BigDecimal faturamento = faturamento(empreendedorId, inicio, fim);
        BigDecimal saldo = faturamento.subtract(repository.custoVendido(empreendedorId, inicio, fim));
        int unidades = repository.estoque(empreendedorId).stream()
                .mapToInt(GestaoRepository.Produto::quantidade)
                .sum();
        return "*Resumo do mês*\nFaturamento: " + reais(faturamento)
                + "\nSaldo financeiro: " + reais(saldo)
                + "\nEm estoque: " + unidades + " un.";
    }

    private BigDecimal faturamento(String empreendedorId, OffsetDateTime inicio, OffsetDateTime fim) {
        return repository.vendas(empreendedorId, inicio, fim).stream()
                .map(v -> v.valor() == null ? BigDecimal.ZERO : v.valor())
                .reduce(BigDecimal.ZERO, BigDecimal::add);
    }

    private String estoque(String empreendedorId) {
        var produtos = repository.estoque(empreendedorId);
        if (produtos.isEmpty()) {
            return "Nenhum produto no estoque.";
        }
        String linhas = produtos.stream().limit(30)
                .map(p -> (p.quantidade() <= p.minimo() ? "⚠️ " : "✅ ")
                        + p.nome() + ": " + p.quantidade() + " un. (mín. " + p.minimo() + ")")
                .collect(Collectors.joining("\n"));
        long alertas = produtos.stream().filter(p -> p.quantidade() <= p.minimo()).count();
        String resto = produtos.size() > 30 ? "\nLista completa: envie 6." : "";
        return "*Estoque* (" + alertas + " alerta(s))\n" + linhas + resto;
    }

    private String historico(String empreendedorId) {
        var itens = repository.historico(empreendedorId, 10);
        if (itens.isEmpty()) {
            return "Nenhuma movimentação registrada.";
        }
        return "*Últimas movimentações*\n" + itens.stream()
                .map(m -> m.data().atZoneSameInstant(FUSO).format(DATA_HORA) + " - " + m.produto()
                        + " - " + m.tipo() + " (" + m.quantidade() + ")")
                .collect(Collectors.joining("\n"));
    }

    private Resposta pdfEstoque(String empreendedorId) {
        var linhas = new ArrayList<String[]>();
        linhas.add(new String[] {"Item", "Quantidade", "Mínimo"});
        repository.estoque(empreendedorId).forEach(p -> linhas.add(new String[] {
                p.nome(), String.valueOf(p.quantidade()), String.valueOf(p.minimo())}));
        return documento("relatorio_estoque", "Relatório de estoque", linhas);
    }

    private Resposta pdfVendas(String empreendedorId) {
        var inicio = inicioDoMes();
        var linhas = new ArrayList<String[]>();
        linhas.add(new String[] {"Data", "Valor"});
        repository.vendas(empreendedorId, inicio, inicio.plusMonths(1)).forEach(v -> linhas.add(new String[] {
                v.data().atZoneSameInstant(FUSO).format(DATA),
                reais(v.valor() == null ? BigDecimal.ZERO : v.valor())}));
        return documento("relatorio_vendas", "Vendas do mês", linhas);
    }

    private Resposta pdfFinanceiro(String empreendedorId) {
        var inicio = inicioDoMes();
        var fim = inicio.plusMonths(1);
        var linhas = new ArrayList<String[]>();
        linhas.add(new String[] {"Tipo", "Valor"});
        linhas.add(new String[] {"Receita", reais(faturamento(empreendedorId, inicio, fim))});
        linhas.add(new String[] {"Custo dos produtos vendidos", reais(repository.custoVendido(empreendedorId, inicio, fim))});
        return documento("relatorio_financeiro", "Financeiro do mês", linhas);
    }

    private Resposta documento(String nome, String titulo, List<String[]> linhas) {
        var saida = new ByteArrayOutputStream();
        var pdf = new Document();
        PdfWriter.getInstance(pdf, saida);
        pdf.open();
        pdf.add(new Paragraph(titulo, FontFactory.getFont(FontFactory.HELVETICA_BOLD, 16)));
        var tabela = new PdfPTable(linhas.get(0).length);
        tabela.setWidthPercentage(100);
        tabela.setSpacingBefore(12);
        tabela.setHeaderRows(1);
        for (String[] linha : linhas) {
            for (String valor : linha) {
                tabela.addCell(new Phrase(valor == null ? "" : valor));
            }
        }
        pdf.add(tabela);
        pdf.close();
        return new Resposta(titulo, nome + ".pdf", saida.toByteArray());
    }

    private String reais(BigDecimal valor) {
        return NumberFormat.getCurrencyInstance(Locale.forLanguageTag("pt-BR")).format(valor);
    }
}