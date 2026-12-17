package com.exemplo.bot.repository;

import java.math.BigDecimal;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

@Repository
public class GestaoRepository {

    public record Produto(String nome, int quantidade, int minimo) {}
    public record Movimentacao(String produto, String tipo, int quantidade, OffsetDateTime data) {}
    public record Venda(OffsetDateTime data, BigDecimal valor) {}
    public record Dono(String id, String whatsapp) {}
    public record ProdutoEstoque(String id, String nome, int quantidade, int minimo,
                                 BigDecimal precoCusto, BigDecimal precoVenda) {}
    public record Categoria(String id, String nome) {}
    public record ItemVenda(ProdutoEstoque produto, int quantidade, BigDecimal precoUnitario) {}
    public record Saldo(int quantidade, int minimo) {}

    private final JdbcClient jdbcClient;

    public GestaoRepository(JdbcClient jdbcClient) {
        this.jdbcClient = jdbcClient;
    }

    public Optional<String> donoPorTelefone(String telefone) {
        return jdbcClient.sql("""
                SELECT cast(id AS text) FROM empreendedor
                WHERE chave_telefone(whatsapp) = chave_telefone(?)
                """)
                .param(telefone)
                .query(String.class)
                .optional();
    }

    public List<Dono> donosComWhatsapp() {
        return jdbcClient.sql("""
                SELECT cast(id AS text), whatsapp FROM empreendedor
                WHERE whatsapp IS NOT NULL AND trim(whatsapp) <> ''
                """)
                .query((rs, i) -> new Dono(rs.getString(1), rs.getString(2)))
                .list();
    }

    public List<Produto> estoque(String empreendedorId) {
        return jdbcClient.sql("""
                SELECT nome, quantidade, estoque_minimo FROM estoque_atual
                WHERE cast(empreendedor_id AS text) = ? ORDER BY nome
                """)
                .param(empreendedorId)
                .query((rs, i) -> new Produto(rs.getString(1), rs.getInt(2), rs.getInt(3)))
                .list();
    }

    public List<Movimentacao> historico(String empreendedorId, int limite) {
        return jdbcClient.sql("""
                SELECT coalesce(p.nome, 'Produto removido'), m.tipo, m.quantidade, m.data_movimentacao
                FROM movimentacao_estoque m
                LEFT JOIN produto p ON p.id = m.produto_id AND p.empreendedor_id = m.empreendedor_id
                WHERE cast(m.empreendedor_id AS text) = ?
                ORDER BY m.data_movimentacao DESC LIMIT ?
                """)
                .param(empreendedorId).param(limite)
                .query((rs, i) -> new Movimentacao(rs.getString(1), rs.getString(2), rs.getInt(3),
                        rs.getObject(4, OffsetDateTime.class)))
                .list();
    }

    public List<Venda> vendas(String empreendedorId, OffsetDateTime inicio, OffsetDateTime fim) {
        return jdbcClient.sql("""
                SELECT data_venda, valor_total FROM venda
                WHERE cast(empreendedor_id AS text) = ? AND data_venda >= ? AND data_venda < ?
                ORDER BY data_venda
                """)
                .param(empreendedorId).param(inicio).param(fim)
                .query((rs, i) -> new Venda(rs.getObject(1, OffsetDateTime.class), rs.getBigDecimal(2)))
                .list();
    }

    public BigDecimal custoVendido(String empreendedorId, OffsetDateTime inicio, OffsetDateTime fim) {
        return jdbcClient.sql("""
                SELECT coalesce(sum(i.quantidade * coalesce(p.preco_custo, 0)), 0)
                FROM venda v
                JOIN venda_item i ON i.venda_id = v.id AND i.empreendedor_id = v.empreendedor_id
                JOIN produto p ON p.id = i.produto_id AND p.empreendedor_id = v.empreendedor_id
                WHERE cast(v.empreendedor_id AS text) = ? AND v.data_venda >= ? AND v.data_venda < ?
                """)
                .param(empreendedorId).param(inicio).param(fim)
                .query(BigDecimal.class)
                .single();
    }

    public List<ProdutoEstoque> produtosAtivos(String empreendedorId) {
        return jdbcClient.sql("""
                SELECT cast(id AS text), nome, quantidade, estoque_minimo, preco_custo, preco_venda
                FROM produto
                WHERE cast(empreendedor_id AS text) = ? AND ativo = true
                ORDER BY nome
                """)
                .param(empreendedorId)
                .query((rs, i) -> new ProdutoEstoque(rs.getString(1), rs.getString(2), rs.getInt(3),
                        rs.getInt(4), rs.getBigDecimal(5), rs.getBigDecimal(6)))
                .list();
    }

    public List<Categoria> categorias(String empreendedorId) {
        return jdbcClient.sql("""
                SELECT cast(id AS text), nome FROM categoria_produto
                WHERE cast(empreendedor_id AS text) = ? ORDER BY nome
                """)
                .param(empreendedorId)
                .query((rs, i) -> new Categoria(rs.getString(1), rs.getString(2)))
                .list();
    }

    public boolean produtoExiste(String empreendedorId, String nome) {
        Long total = jdbcClient.sql("""
                SELECT count(*) FROM produto
                WHERE cast(empreendedor_id AS text) = ? AND ativo = true
                  AND lower(btrim(nome)) = lower(btrim(?))
                """)
                .param(empreendedorId).param(nome)
                .query(Long.class)
                .single();
        return total != null && total > 0;
    }

    public Saldo saldo(String empreendedorId, String produtoId) {
        return jdbcClient.sql("""
                SELECT quantidade, estoque_minimo FROM produto
                WHERE cast(empreendedor_id AS text) = ? AND cast(id AS text) = ?
                """)
                .param(empreendedorId).param(produtoId)
                .query((rs, i) -> new Saldo(rs.getInt(1), rs.getInt(2)))
                .single();
    }

    @Transactional
    public void registrarVenda(String empreendedorId, List<ItemVenda> itens) {
        String vendaId = UUID.randomUUID().toString();
        BigDecimal total = itens.stream()
                .map(i -> i.precoUnitario().multiply(BigDecimal.valueOf(i.quantidade())))
                .reduce(BigDecimal.ZERO, BigDecimal::add);

        jdbcClient.sql("INSERT INTO venda (id, empreendedor_id, valor_total) "
                        + "VALUES (cast(? AS uuid), cast(? AS uuid), ?)")
                .param(vendaId).param(empreendedorId).param(total)
                .update();

        for (ItemVenda item : itens) {
            jdbcClient.sql("INSERT INTO venda_item (empreendedor_id, venda_id, produto_id, quantidade, preco_unitario) "
                            + "VALUES (cast(? AS uuid), cast(? AS uuid), cast(? AS uuid), ?, ?)")
                    .param(empreendedorId).param(vendaId).param(item.produto().id())
                    .param(item.quantidade()).param(item.precoUnitario())
                    .update();
        }
        for (ItemVenda item : itens) {
            movimentar(empreendedorId, item.produto().id(), "saida", item.quantidade(), "Venda registrada pelo WhatsApp");
        }
    }

    @Transactional
    public void movimentar(String empreendedorId, String produtoId, String tipo, int quantidade, String observacao) {
        jdbcClient.sql("INSERT INTO movimentacao_estoque (empreendedor_id, produto_id, tipo, quantidade, observacao) "
                        + "VALUES (cast(? AS uuid), cast(? AS uuid), ?, ?, ?)")
                .param(empreendedorId).param(produtoId).param(tipo).param(quantidade).param(observacao)
                .update();
    }

    @Transactional
    public void cadastrarProduto(String empreendedorId, String nome, String categoriaId,
                                 BigDecimal custo, BigDecimal venda, int minimo, int inicial) {
        String id = UUID.randomUUID().toString();
        if (categoriaId == null) {
            jdbcClient.sql("INSERT INTO produto (id, empreendedor_id, nome, preco_custo, preco_venda, estoque_minimo) "
                            + "VALUES (cast(? AS uuid), cast(? AS uuid), ?, ?, ?, ?)")
                    .param(id).param(empreendedorId).param(nome).param(custo).param(venda).param(minimo)
                    .update();
        } else {
            jdbcClient.sql("INSERT INTO produto (id, empreendedor_id, categoria_id, nome, preco_custo, preco_venda, estoque_minimo) "
                            + "VALUES (cast(? AS uuid), cast(? AS uuid), cast(? AS uuid), ?, ?, ?, ?)")
                    .param(id).param(empreendedorId).param(categoriaId).param(nome).param(custo).param(venda).param(minimo)
                    .update();
        }
        if (inicial > 0) {
            movimentar(empreendedorId, id, "entrada", inicial, "Estoque inicial (cadastro pelo WhatsApp)");
        }
    }
}
