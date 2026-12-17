package com.exemplo.bot.service;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Service;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientResponseException;

@Service
public class WhatsAppService {

    private static final Logger log = LoggerFactory.getLogger(WhatsAppService.class);

    private final RestClient clienteWhatsApp;

    public WhatsAppService(@Value("${whatsapp.token}") String tokenAcesso,
                           @Value("${whatsapp.phone-number-id}") String idNumeroTelefone) {
        this.clienteWhatsApp = RestClient.builder()
                .baseUrl("https://graph.facebook.com/v25.0/" + idNumeroTelefone)
                .defaultHeader("Authorization", "Bearer " + tokenAcesso)
                .build();
    }

    public void enviarModelo(String telefone) {
        enviarTemplate(telefone, "hello_world", "en_US", List.of());
    }

    public void enviarTemplate(String telefone, String nome, String idioma, List<String> parametros) {
        var componentes = new ArrayList<Map<String, Object>>();
        if (!parametros.isEmpty()) {
            componentes.add(Map.of(
                    "type", "body",
                    "parameters", parametros.stream()
                            .map(parametro -> Map.of("type", "text", "text", limparParametroTemplate(parametro)))
                            .toList()));
        }
        enviarRequisicao(Map.of(
                "messaging_product", "whatsapp",
                "to", normalizarTelefone(telefone),
                "type", "template",
                "template", Map.of(
                        "name", nome,
                        "language", Map.of("code", idioma),
                        "components", componentes)));
    }

    public void enviarTexto(String telefone, String texto) {
        enviarRequisicao(Map.of(
                "messaging_product", "whatsapp",
                "to", normalizarTelefone(telefone),
                "type", "text",
                "text", Map.of("body", texto)));
    }

    public void enviarDocumento(String telefone, String nome, byte[] conteudo, String legenda) {
        var partes = new LinkedMultiValueMap<String, Object>();
        partes.add("messaging_product", "whatsapp");
        partes.add("type", "application/pdf");
        var cabecalho = new org.springframework.http.HttpHeaders();
        cabecalho.setContentType(MediaType.APPLICATION_PDF);
        partes.add("file", new org.springframework.http.HttpEntity<>(new ByteArrayResource(conteudo) {
            @Override
            public String getFilename() {
                return nome;
            }
        }, cabecalho));

        Map<?, ?> resposta;
        try {
            resposta = clienteWhatsApp.post()
                    .uri("/media")
                    .contentType(MediaType.MULTIPART_FORM_DATA)
                    .body(partes)
                    .retrieve()
                    .body(Map.class);
        } catch (RestClientResponseException e) {
            log.error("Meta recusou o upload do arquivo: {} {}", e.getStatusCode(), e.getResponseBodyAsString());
            throw e;
        }
        if (resposta == null || resposta.get("id") == null) {
            throw new IllegalStateException("A Meta não devolveu o id do arquivo enviado");
        }

        enviarRequisicao(Map.of(
                "messaging_product", "whatsapp",
                "to", normalizarTelefone(telefone),
                "type", "document",
                "document", Map.of("id", resposta.get("id"), "filename", nome, "caption", legenda)));
    }

    private void enviarRequisicao(Map<String, Object> corpo) {
        try {
            clienteWhatsApp.post()
                    .uri("/messages")
                    .contentType(MediaType.APPLICATION_JSON)
                    .body(corpo)
                    .retrieve()
                    .toBodilessEntity();
        } catch (RestClientResponseException e) {
            log.error("Meta recusou a mensagem: {} {}", e.getStatusCode(), e.getResponseBodyAsString());
            throw e;
        }
    }

    private String limparParametroTemplate(String texto) {
        return texto.replaceAll("[\\r\\n\\t]+", " | ").replaceAll(" {5,}", "    ").trim();
    }

    private String normalizarTelefone(String telefone) {
        String d = telefone.replaceAll("\\D", "");
        if (d.length() <= 11) {
            d = "55" + d;
        }
        if (d.length() == 12 && d.startsWith("55") && "6789".indexOf(d.charAt(4)) >= 0) {
            d = d.substring(0, 4) + "9" + d.substring(4);
        }
        return d;
    }
}
